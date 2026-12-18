import { createHash } from 'crypto';
import { mkdtempSync, existsSync, readFileSync } from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';

import { fakeTar } from './fake-tse-provider';
import { HttpTseProvider } from './http-tse-provider';
import {
  TseProviderAuthError,
  TseProviderError,
  TseProviderNotFoundError,
  TseProviderNotSupportedError,
  TseProviderRequestError,
  TseProviderTimeoutError,
  TseProviderUnavailableError,
} from './tse-provider.errors';

/**
 * Vertragstests fuer das Plugin-Protokoll v1 (docs/plugins.md): ein
 * Mock-Server prueft, was der Kern schickt (Pfad, Methode, Header, Body),
 * und antwortet wie ein Plugin.
 */

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: unknown;
}

type Handler = (req: Seen, res: http.ServerResponse) => void | Promise<void>;

const SECRET = 'test-secret-0123456789';
const TSE = { serialNumber: 'ab12', accessToken: 'tok-1' };

let server: http.Server;
let baseUrl: string;
let handler: Handler;
let seen: Seen[];

function json(
  res: http.ServerResponse,
  status: number,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  res.writeHead(status, {
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...headers,
  });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

function errorBody(
  code: string,
  kind: string,
  extra: Record<string, unknown> = {},
) {
  return {
    error: {
      code,
      kind,
      message: `${code} happened`,
      retryable: false,
      ...extra,
    },
  };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const entry: Seen = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: text ? (JSON.parse(text) as unknown) : undefined,
      };
      seen.push(entry);
      void handler(entry, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

let provider: HttpTseProvider;
const onError = jest.fn();

beforeEach(() => {
  seen = [];
  onError.mockReset();
  handler = (_req, res) => json(res, 500, {});
  provider = new HttpTseProvider({
    baseUrl,
    secret: SECRET,
    timeouts: { adminMs: 2000, transactionMs: 1000, downloadMs: 2000 },
    onError,
  });
});

afterEach(() => provider.destroy());

const tx = {
  transactionNumber: 7,
  signatureCreationTime: 1793716175,
  signatureCounter: 41,
  signatureValue: 'c2ln',
};

describe('HttpTseProvider — requests', () => {
  it('sends bearer secret, request id, deadline and TSE credentials; returns the upstream request id', async () => {
    handler = (_req, res) =>
      json(res, 200, tx, { 'X-Upstream-Request-Id': 'up-123' });
    const res = await provider.startTransaction(
      TSE,
      {
        clientId: 'OEOS-1',
        processType: 'Kassenbeleg-V1',
        processData: 'Beleg^1.00',
      },
      800,
    );
    expect(res.value).toEqual(tx);
    expect(res.requestId).toBe('up-123');
    const [req] = seen;
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/v1/tse/transactions');
    expect(req.headers.authorization).toBe(`Bearer ${SECRET}`);
    expect(req.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(req.headers['x-timeout-ms']).toBe('800');
    expect(req.headers['x-tse-serial']).toBe('ab12');
    expect(req.headers['x-tse-token']).toBe('tok-1');
    expect(req.body).toEqual({
      clientId: 'OEOS-1',
      processType: 'Kassenbeleg-V1',
      processData: 'Beleg^1.00',
    });
  });

  it('falls back to its own request id without an upstream id', async () => {
    handler = (_req, res) => json(res, 200, tx);
    const res = await provider.finishTransaction(TSE, 7, {
      clientId: 'c',
      processType: 'p',
      processData: 'd',
    });
    expect(seen[0].url).toBe('/v1/tse/transactions/7/finish');
    expect(res.requestId).toBe(seen[0].headers['x-request-id']);
    expect(seen[0].headers['x-timeout-ms']).toBe('1000');
  });

  it('maps every TseProvider method to the documented path', async () => {
    const routes: Record<string, unknown> = {
      'POST /v1/tses': { creationId: 'c1', productType: 'S' },
      'GET /v1/tses/creations/c%2F1': {
        status: 'success',
        serialNumber: 'ab12',
        accessToken: 'tok',
        errorCode: null,
        errorMessage: null,
      },
      'GET /v1/tse': {
        serialNumber: 'ab12',
        certificationId: 'BSI-K-TR-0000',
        publicKey: 'PK',
      },
      'GET /v1/tse?deactivated=true': { serialNumber: 'ab12' },
      'POST /v1/tse/disable': undefined,
      'GET /v1/tse/clients': { items: ['OEOS-1'] },
      'POST /v1/tse/clients': undefined,
      'DELETE /v1/tse/clients/OEOS-1': undefined,
      'POST /v1/tse/transactions/7/update': tx,
      'GET /v1/tse/transactions/started': { items: [3, '4'] },
      'GET /v1/tse/clients/OEOS-1/last-transaction': tx,
      'GET /v1/tse/exports': {
        items: [
          { id: 'e1', status: 'success', downloadable: true, createdAt: 1 },
        ],
      },
      'POST /v1/tse/exports': { id: 'e2' },
      'GET /v1/tse/exports/e1': { id: 'e1', status: 'pending' },
      'DELETE /v1/tse/exports/e1': undefined,
      'GET /v1/usage?year=2026&month=11': {
        createdTses: [{ tseSerialNumber: 'ab12', productType: 'S' }],
        activeTses: [],
        deactivatedTses: [],
      },
      'GET /v1/credit': {
        state: 'active',
        remainingTses: 2,
        validProductTypes: ['S'],
      },
      'GET /v1/health': {
        name: 'tse-mock',
        version: '1.0.0',
        protocol: 1,
        capabilities: ['usage_report'],
        ready: true,
      },
    };
    handler = (req, res) => {
      const key = `${req.method} ${req.url}`;
      if (!(key in routes))
        return json(res, 404, errorBody('E_ROUTE', 'not_found'));
      const body = routes[key];
      return body === undefined
        ? json(res, 204)
        : json(res, key === 'POST /v1/tses' ? 202 : 200, body);
    };

    const created = await provider.createTse(
      { metadata: '{"unitId":"u1"}' },
      { idempotencyKey: 'u1' },
    );
    expect(created.value).toEqual({ creationId: 'c1', productType: 'S' });
    expect(seen[0].headers['idempotency-key']).toBe('u1');
    expect(seen[0].headers['x-tse-token']).toBeUndefined();
    expect(seen[0].body).toEqual({ metadata: '{"unitId":"u1"}' });

    expect((await provider.creationStatus('c/1')).value).toMatchObject({
      status: 'success',
      serialNumber: 'ab12',
      accessToken: 'tok',
    });
    expect((await provider.info(TSE)).value).toMatchObject({
      serialNumber: 'ab12',
      certificationId: 'BSI-K-TR-0000',
      publicKey: 'PK',
      transactionSignaturesPerMonth: {},
    });
    expect(
      (await provider.info(TSE, { deactivated: true })).value.serialNumber,
    ).toBe('ab12');
    expect((await provider.disable(TSE)).value).toBeNull();
    expect((await provider.listClients(TSE)).value).toEqual(['OEOS-1']);
    await provider.registerClient(TSE, 'OEOS-1');
    expect(seen.at(-1)!.body).toEqual({ clientId: 'OEOS-1' });
    await provider.deregisterClient(TSE, 'OEOS-1');
    expect(
      (
        await provider.updateTransaction(TSE, 7, {
          clientId: 'c',
          processType: 'p',
          processData: '',
        })
      ).value,
    ).toEqual(tx);
    expect((await provider.listStartedTransactions(TSE)).value).toEqual([3, 4]);
    expect(
      (await provider.getLastTransactionResponse(TSE, 'OEOS-1')).value,
    ).toEqual(tx);
    expect((await provider.listExports(TSE)).value).toEqual([
      {
        id: 'e1',
        status: 'success',
        downloadable: true,
        createdAt: 1,
        filename: null,
        errorCode: null,
        errorMessage: null,
      },
    ]);
    expect((await provider.startExport(TSE)).value).toEqual({ id: 'e2' });
    expect((await provider.exportStatus(TSE, 'e1')).value).toMatchObject({
      id: 'e1',
      status: 'pending',
      downloadable: false,
    });
    await provider.deleteExport(TSE, 'e1');
    expect((await provider.usageReport(2026, 11)).value.createdTses).toEqual([
      { tseSerialNumber: 'ab12', productType: 'S' },
    ]);
    expect((await provider.creditInfo()).value).toEqual({
      state: 'active',
      remainingTses: 2,
      validProductTypes: ['S'],
    });

    expect(provider.name).toBe('plugin');
    const health = await provider.health();
    expect(health).toEqual({
      name: 'tse-mock',
      version: '1.0.0',
      protocol: 1,
      capabilities: ['usage_report'],
      ready: true,
    });
    expect(provider.name).toBe('tse-mock');
    expect(await provider.capabilities()).toEqual(new Set(['usage_report']));

    // Plattform-Aufrufe tragen keinen TSE-Zugang.
    for (const req of seen.filter((r) =>
      /^\/v1\/(usage|credit|health|tses)/.test(r.url),
    )) {
      expect(req.headers['x-tse-token']).toBeUndefined();
    }
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('HttpTseProvider — errors', () => {
  it.each([
    [401, 'auth', 'E_AUTH_FAILED', TseProviderAuthError],
    [404, 'not_found', 'E_JOB_NOT_FOUND', TseProviderNotFoundError],
    [400, 'request', 'E_TSE_DISABLED', TseProviderRequestError],
    [409, 'request', 'E_CLIENT_ALREADY_REGISTERED', TseProviderRequestError],
    [501, 'not_supported', 'E_NOT_SUPPORTED', TseProviderNotSupportedError],
    [
      503,
      'unavailable',
      'E_MAINTENANCE_IN_PROGRESS',
      TseProviderUnavailableError,
    ],
    [504, 'timeout', 'E_TIMEOUT', TseProviderTimeoutError],
  ])('%i %s → %s', async (status, kind, code, Cls) => {
    handler = (_req, res) =>
      json(
        res,
        status,
        errorBody(code, kind, {
          upstreamRequestId: 'up-9',
          upstreamStatus: status === 409 ? 400 : status,
        }),
      );
    const error = (await provider
      .info(TSE)
      .catch((e: unknown) => e)) as TseProviderError;
    expect(error).toBeInstanceOf(Cls);
    expect(error.errorCode).toBe(code);
    expect(error.requestId).toBe('up-9');
    expect(error.operation).toBe('info');
    expect(onError).toHaveBeenCalledWith(error);
  });

  it('unavailable is retryable except for a defective TSE; timeout is retryable', async () => {
    handler = (_req, res) =>
      json(res, 503, errorBody('E_TSE_DEFECT', 'unavailable'));
    const defect = (await provider
      .info(TSE)
      .catch((e: unknown) => e)) as TseProviderError;
    expect(defect).toBeInstanceOf(TseProviderUnavailableError);
    expect(defect.retryable).toBe(false);
    handler = (_req, res) =>
      json(res, 503, errorBody('E_TSE_TOO_MANY_REQUESTS', 'unavailable'));
    expect(
      ((await provider.info(TSE).catch((e: unknown) => e)) as TseProviderError)
        .retryable,
    ).toBe(true);
  });

  it('derives the kind from the status when the body is not the protocol format', async () => {
    handler = (_req, res) => {
      res.writeHead(502);
      res.end('Bad Gateway');
    };
    const error = (await provider
      .info(TSE)
      .catch((e: unknown) => e)) as TseProviderError;
    expect(error).toBeInstanceOf(TseProviderUnavailableError);
    expect(error.errorCode).toBe('E_HTTP_502');
  });

  it('wrong plugin secret is an auth error with E_PLUGIN_UNAUTHORIZED', async () => {
    handler = (req, res) =>
      req.headers.authorization === `Bearer ${SECRET}`
        ? json(res, 200, tx)
        : json(res, 401, errorBody('E_PLUGIN_UNAUTHORIZED', 'auth'));
    const other = new HttpTseProvider({ baseUrl, secret: 'wrong' });
    const error = (await other
      .info(TSE)
      .catch((e: unknown) => e)) as TseProviderError;
    other.destroy();
    expect(error).toBeInstanceOf(TseProviderAuthError);
    expect(error.errorCode).toBe('E_PLUGIN_UNAUTHORIZED');
  });

  it('no answer within the deadline → TseProviderTimeoutError E_TIMEOUT (never retried)', async () => {
    handler = () => undefined; // antwortet nie
    const started = Date.now();
    const error = (await provider
      .startTransaction(
        TSE,
        { clientId: 'c', processType: 'p', processData: '' },
        150,
      )
      .catch((e: unknown) => e)) as TseProviderError;
    expect(error).toBeInstanceOf(TseProviderTimeoutError);
    expect(error.errorCode).toBe('E_TIMEOUT');
    expect(Date.now() - started).toBeLessThan(1500);
    expect(seen).toHaveLength(1);
  });

  it('plugin not reachable → TseProviderUnavailableError E_NETWORK', async () => {
    const down = new HttpTseProvider({
      baseUrl: 'http://127.0.0.1:1/',
      secret: SECRET,
    });
    const error = (await down
      .info(TSE)
      .catch((e: unknown) => e)) as TseProviderError;
    down.destroy();
    expect(error).toBeInstanceOf(TseProviderUnavailableError);
    expect(error.errorCode).toBe('E_NETWORK');
    expect(error.retryable).toBe(true);
  });

  it('a response missing required fields is E_UNEXPECTED_RESPONSE', async () => {
    handler = (_req, res) => json(res, 200, { transactionNumber: 1 });
    const error = (await provider
      .startTransaction(TSE, {
        clientId: 'c',
        processType: 'p',
        processData: '',
      })
      .catch((e: unknown) => e)) as TseProviderError;
    expect(error.errorCode).toBe('E_UNEXPECTED_RESPONSE');
  });
});

describe('HttpTseProvider — export download (binary stream)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tse-http-'));
  const tar = fakeTar('ab12/export.txt', 'hello export\n');
  const sha = createHash('sha256').update(tar).digest('hex');

  it('streams the TAR to the target with SHA-256 and checks the announced checksum', async () => {
    handler = (req, res) => {
      expect(req.url).toBe('/v1/tse/exports/e1/file');
      expect(req.headers['x-tse-token']).toBe('tok-1');
      res.writeHead(200, {
        'Content-Type': 'application/x-tar',
        'Content-Length': String(tar.length),
        'X-Content-Sha256': sha,
      });
      res.end(tar);
    };
    const target = join(dir, 'ok.tar');
    const result = await provider.downloadExport(TSE, 'e1', target);
    expect(result).toMatchObject({
      path: target,
      sha256: sha,
      sizeBytes: tar.length,
    });
    expect(readFileSync(target).equals(tar)).toBe(true);
    expect(existsSync(`${target}.part`)).toBe(false);
  });

  it('rejects a checksum mismatch and leaves no file behind', async () => {
    handler = (_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'application/x-tar',
        'X-Content-Sha256': '00'.repeat(32),
      });
      res.end(tar);
    };
    const target = join(dir, 'bad.tar');
    await expect(provider.downloadExport(TSE, 'e1', target)).rejects.toThrow(
      'checksum mismatch',
    );
    expect(existsSync(target)).toBe(false);
    expect(existsSync(`${target}.part`)).toBe(false);
  });

  it('turns a JSON error before the first byte into a TseProviderError', async () => {
    handler = (_req, res) =>
      json(res, 404, errorBody('E_JOB_NOT_FOUND', 'not_found'));
    const target = join(dir, 'missing.tar');
    const error = (await provider
      .downloadExport(TSE, 'nope', target)
      .catch((e: unknown) => e)) as TseProviderError;
    expect(error).toBeInstanceOf(TseProviderNotFoundError);
    expect(existsSync(target)).toBe(false);
  });

  it('treats a truncated stream as a failed download', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Length': String(tar.length + 100) });
      res.write(tar);
      setTimeout(() => res.destroy(), 20);
    };
    const target = join(dir, 'short.tar');
    await expect(provider.downloadExport(TSE, 'e1', target)).rejects.toThrow();
    expect(existsSync(target)).toBe(false);
    expect(existsSync(`${target}.part`)).toBe(false);
  });
});
