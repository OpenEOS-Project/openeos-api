import { createHash, randomUUID } from 'crypto';
import { createWriteStream } from 'fs';
import { rename, unlink } from 'fs/promises';
import * as http from 'http';
import * as https from 'https';
import { URL } from 'url';

import { TseProvider } from './tse-provider';
import {
  TseProviderError,
  TseProviderTimeoutError,
  TseProviderUnavailableError,
  kindOfStatus,
  tseProviderErrorOfKind,
} from './tse-provider.errors';
import type {
  CallOptions,
  CreateTseRequest,
  CreatedTse,
  CreditInfo,
  DownloadResult,
  ExportStatus,
  Timed,
  TransactionRequest,
  TransactionResponse,
  TseCreationStatus,
  TseCredentials,
  TseInfo,
  TseProviderHealth,
  UsageReport,
} from './tse-provider.types';

export interface HttpTseProviderTimeouts {
  transactionMs: number;
  adminMs: number;
  downloadMs: number;
}

export interface HttpTseProviderOptions {
  baseUrl: string;
  secret: string;
  timeouts?: Partial<HttpTseProviderTimeouts>;
  maxSockets?: number;
  /** Protokoll-Hook fuer Fehler; nie Zugangsdaten. */
  onError?: (error: TseProviderError) => void;
  /** Fuer Tests: eigener Agent. */
  agent?: http.Agent;
}

export const DEFAULT_HTTP_TSE_TIMEOUTS: HttpTseProviderTimeouts = {
  transactionMs: 5_000,
  adminMs: 15_000,
  downloadMs: 10 * 60_000,
};

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

interface CallInit {
  method: Method;
  path: string;
  tse?: TseCredentials;
  body?: unknown;
  query?: Record<string, string | number | boolean>;
  timeoutMs?: number;
  idempotencyKey?: string;
}

interface RawResponse {
  status: number;
  body: unknown;
  requestId: string;
  durationMs: number;
}

class ParseError extends Error {}

type Json = Record<string, unknown>;

function asRecord(value: unknown, what: string): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ParseError(`${what}: expected an object`);
  }
  return value as Json;
}
function str(r: Json, key: string): string | null {
  const v = r[key];
  return typeof v === 'string' ? v : null;
}
function num(r: Json, key: string): number | null {
  const v = r[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return null;
}
function reqStr(r: Json, key: string, what: string): string {
  const v = str(r, key);
  if (v === null) throw new ParseError(`${what}: missing ${key}`);
  return v;
}
function reqNum(r: Json, key: string, what: string): number {
  const v = num(r, key);
  if (v === null) throw new ParseError(`${what}: missing ${key}`);
  return v;
}
function items(body: unknown, what: string): unknown[] {
  const r = asRecord(body, what);
  if (!Array.isArray(r.items)) throw new ParseError(`${what}: missing items`);
  return r.items;
}

export function parseTransaction(body: unknown): TransactionResponse {
  const r = asRecord(body, 'transaction');
  return {
    transactionNumber: reqNum(r, 'transactionNumber', 'transaction'),
    signatureCreationTime: reqNum(r, 'signatureCreationTime', 'transaction'),
    signatureCounter: reqNum(r, 'signatureCounter', 'transaction'),
    signatureValue: reqStr(r, 'signatureValue', 'transaction'),
  };
}

export function parseExport(body: unknown): ExportStatus {
  const r = asRecord(body, 'export');
  return {
    id: reqStr(r, 'id', 'export'),
    createdAt: num(r, 'createdAt'),
    status: reqStr(r, 'status', 'export'),
    downloadable: r.downloadable === true,
    filename: str(r, 'filename') || null,
    errorCode: str(r, 'errorCode') || null,
    errorMessage: str(r, 'errorMessage') || null,
  };
}

export function parseInfo(body: unknown): TseInfo {
  const r = asRecord(body, 'tseInfo');
  const perMonth: Record<string, number> = {};
  const raw = r.transactionSignaturesPerMonth;
  if (raw && typeof raw === 'object') {
    for (const [month, count] of Object.entries(raw as Json)) {
      if (typeof count === 'number') perMonth[month] = count;
    }
  }
  const usage =
    r.productTypeUsage && typeof r.productTypeUsage === 'object'
      ? (r.productTypeUsage as TseInfo['productTypeUsage'])
      : null;
  return {
    serialNumber: reqStr(r, 'serialNumber', 'tseInfo'),
    productType: str(r, 'productType'),
    creditClientId: str(r, 'creditClientId'),
    createdAt: num(r, 'createdAt'),
    deactivatedAt: num(r, 'deactivatedAt'),
    certificationId: str(r, 'certificationId'),
    publicKey: str(r, 'publicKey'),
    healthState: str(r, 'healthState'),
    initializationState: str(r, 'initializationState'),
    storageCapacity: num(r, 'storageCapacity'),
    storageUsed: num(r, 'storageUsed'),
    numStartedTransactions: num(r, 'numStartedTransactions'),
    maxStartedTransactions: num(r, 'maxStartedTransactions'),
    createdSignatures: num(r, 'createdSignatures'),
    numRegisteredClients: num(r, 'numRegisteredClients'),
    maxRegisteredClients: num(r, 'maxRegisteredClients'),
    certificateExpirationDate: num(r, 'certificateExpirationDate'),
    maxUpdateDelay: num(r, 'maxUpdateDelay'),
    softwareVersion: str(r, 'softwareVersion'),
    logTimeFormat: str(r, 'logTimeFormat'),
    signatureAlgorithm: str(r, 'signatureAlgorithm'),
    transactionSignaturesPerMonth: perMonth,
    productTypeUsage: usage,
    metadata: str(r, 'metadata'),
    certificate: str(r, 'certificate'),
  };
}

function parseUsage(body: unknown): UsageReport {
  const r = asRecord(body, 'usage');
  const list = (key: string) =>
    (Array.isArray(r[key]) ? (r[key] as unknown[]) : []).map((v) => {
      const e = (v ?? {}) as Json;
      return {
        tseSerialNumber: str(e, 'tseSerialNumber') ?? '',
        productType: str(e, 'productType') ?? '',
        autoTopUps: num(e, 'autoTopUps'),
      };
    });
  return {
    createdTses: list('createdTses').map(({ autoTopUps: _, ...e }) => e),
    activeTses: list('activeTses'),
    deactivatedTses: list('deactivatedTses').map(
      ({ autoTopUps: _, ...e }) => e,
    ),
  };
}

/**
 * `TseProvider` ueber das Plugin-Protokoll v1 (docs/plugins.md): HTTP/JSON
 * an `TSE_PLUGIN_URL`, Bearer-Secret, `X-Request-Id`, `X-Timeout-Ms`,
 * Zugang der einzelnen TSE in `X-Tse-Serial`/`X-Tse-Token`.
 *
 * Keep-Alive-Verbindungen (ein Agent je Basis-URL); keine automatischen
 * Wiederholungen — die entscheidet der Kern (Budget, Ausfall).
 */
export class HttpTseProvider extends TseProvider {
  readonly configured = true;
  private providerName = 'plugin';
  readonly timeouts: HttpTseProviderTimeouts;
  private readonly baseUrl: URL;
  private readonly agent: http.Agent;
  private readonly secret: string;
  private readonly onError?: (error: TseProviderError) => void;

  constructor(options: HttpTseProviderOptions) {
    super();
    this.baseUrl = new URL(options.baseUrl.replace(/\/+$/, '') + '/');
    this.secret = options.secret;
    this.timeouts = { ...DEFAULT_HTTP_TSE_TIMEOUTS, ...options.timeouts };
    this.onError = options.onError;
    const agentOptions: https.AgentOptions = {
      keepAlive: true,
      keepAliveMsecs: 15_000,
      maxSockets: options.maxSockets ?? 32,
      maxFreeSockets: Math.min(options.maxSockets ?? 32, 16),
      timeout: 60_000,
      scheduling: 'lifo',
    };
    this.agent =
      options.agent ??
      (this.baseUrl.protocol === 'https:'
        ? new https.Agent(agentOptions)
        : new http.Agent(agentOptions));
  }

  get name(): string {
    return this.providerName;
  }

  destroy(): void {
    this.agent.destroy();
  }

  // ------------------------------------------------------------- HTTP

  private url(path: string, query?: CallInit['query']): URL {
    const url = new URL(path.replace(/^\/+/, ''), this.baseUrl);
    for (const [key, value] of Object.entries(query ?? {})) {
      url.searchParams.set(key, String(value));
    }
    return url;
  }

  private headers(
    init: CallInit,
    requestId: string,
    timeoutMs: number,
  ): http.OutgoingHttpHeaders {
    const headers: http.OutgoingHttpHeaders = {
      Accept: 'application/json',
      Authorization: `Bearer ${this.secret}`,
      'X-Request-Id': requestId,
      'X-Timeout-Ms': String(timeoutMs),
    };
    if (init.tse) {
      headers['X-Tse-Serial'] = init.tse.serialNumber;
      headers['X-Tse-Token'] = init.tse.accessToken;
    }
    if (init.idempotencyKey) headers['Idempotency-Key'] = init.idempotencyKey;
    return headers;
  }

  private errorFrom(
    operation: string,
    status: number,
    body: unknown,
    requestId: string,
    durationMs: number,
  ): TseProviderError {
    const error =
      body && typeof body === 'object' && !Array.isArray(body)
        ? ((body as Json).error as Json | undefined)
        : undefined;
    const e = error && typeof error === 'object' ? error : {};
    const kind = str(e, 'kind') ?? kindOfStatus(status);
    return tseProviderErrorOfKind(kind, {
      operation,
      status: num(e, 'upstreamStatus') ?? status,
      errorCode: str(e, 'code') ?? `E_HTTP_${status}`,
      message: str(e, 'message') ?? '',
      requestId: str(e, 'upstreamRequestId') ?? requestId,
      durationMs,
    });
  }

  private async request(
    operation: string,
    init: CallInit,
  ): Promise<RawResponse> {
    const requestId = randomUUID();
    const started = Date.now();
    try {
      return await this.send(operation, init, requestId, started);
    } catch (error) {
      const wrapped =
        error instanceof TseProviderError
          ? error
          : new TseProviderUnavailableError({
              operation,
              status: null,
              errorCode: 'E_NETWORK',
              message: error instanceof Error ? error.message : String(error),
              requestId,
              durationMs: Date.now() - started,
            });
      this.onError?.(wrapped);
      throw wrapped;
    }
  }

  private send(
    operation: string,
    init: CallInit,
    requestId: string,
    started: number,
  ): Promise<RawResponse> {
    const timeoutMs = init.timeoutMs ?? this.timeouts.adminMs;
    const url = this.url(init.path, init.query);
    const payload =
      init.body === undefined
        ? undefined
        : Buffer.from(JSON.stringify(init.body));
    const headers = this.headers(init, requestId, timeoutMs);
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    const transport = url.protocol === 'https:' ? https : http;

    return new Promise<RawResponse>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const req = transport.request(
        url,
        { method: init.method, headers, agent: this.agent },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('error', (error) => finish(() => reject(error)));
          res.on('end', () =>
            finish(() => {
              const durationMs = Date.now() - started;
              const status = res.statusCode ?? 0;
              const upstreamId = res.headers['x-upstream-request-id'];
              const effectiveId =
                typeof upstreamId === 'string' && upstreamId
                  ? upstreamId
                  : requestId;
              const text = Buffer.concat(chunks).toString('utf8');
              let body: unknown = null;
              let parseFailed = false;
              if (text.trim()) {
                try {
                  body = JSON.parse(text);
                } catch {
                  parseFailed = true;
                }
              }
              if (status >= 200 && status < 300) {
                if (parseFailed) {
                  reject(
                    new TseProviderError({
                      operation,
                      status,
                      errorCode: 'E_UNEXPECTED_RESPONSE',
                      message: 'response is not valid JSON',
                      requestId: effectiveId,
                      durationMs,
                    }),
                  );
                  return;
                }
                resolve({ status, body, requestId: effectiveId, durationMs });
                return;
              }
              reject(
                this.errorFrom(
                  operation,
                  status,
                  body,
                  effectiveId,
                  durationMs,
                ),
              );
            }),
          );
        },
      );
      const timer = setTimeout(() => {
        finish(() => {
          req.destroy();
          reject(
            new TseProviderTimeoutError({
              operation,
              status: null,
              errorCode: 'E_TIMEOUT',
              message: `no response within ${timeoutMs} ms`,
              requestId,
              durationMs: Date.now() - started,
            }),
          );
        });
      }, timeoutMs);
      req.on('error', (error) => finish(() => reject(error)));
      if (payload) req.write(payload);
      req.end();
    });
  }

  private async call<T>(
    operation: string,
    parse: (body: unknown) => T,
    init: CallInit,
  ): Promise<Timed<T>> {
    const res = await this.request(operation, init);
    try {
      return {
        value: parse(res.body),
        requestId: res.requestId,
        durationMs: res.durationMs,
      };
    } catch (error) {
      if (error instanceof ParseError) {
        const wrapped = new TseProviderError({
          operation,
          status: res.status,
          errorCode: 'E_UNEXPECTED_RESPONSE',
          message: error.message,
          requestId: res.requestId,
          durationMs: res.durationMs,
        });
        this.onError?.(wrapped);
        throw wrapped;
      }
      throw error;
    }
  }

  // ----------------------------------------------------------- Health

  async health(): Promise<TseProviderHealth> {
    const res = await this.call(
      'health',
      (body) => {
        const r = asRecord(body, 'health');
        return {
          name: reqStr(r, 'name', 'health'),
          version: str(r, 'version') ?? '',
          protocol: num(r, 'protocol') ?? 1,
          capabilities: Array.isArray(r.capabilities)
            ? r.capabilities.filter((c): c is string => typeof c === 'string')
            : [],
          ready: r.ready !== false,
        };
      },
      { method: 'GET', path: '/v1/health' },
    );
    this.providerName = res.value.name.slice(0, 20);
    return res.value;
  }

  // ------------------------------------------------------------ Anlage

  createTse(
    req: CreateTseRequest,
    options: { idempotencyKey: string },
  ): Promise<Timed<CreatedTse>> {
    return this.call(
      'createTse',
      (body) => {
        const r = asRecord(body, 'createTse');
        return {
          creationId: reqStr(r, 'creationId', 'createTse'),
          productType: str(r, 'productType'),
        };
      },
      {
        method: 'POST',
        path: '/v1/tses',
        body: req,
        idempotencyKey: options.idempotencyKey,
      },
    );
  }

  creationStatus(creationId: string): Promise<Timed<TseCreationStatus>> {
    return this.call(
      'creationStatus',
      (body) => {
        const r = asRecord(body, 'creationStatus');
        return {
          status: reqStr(r, 'status', 'creationStatus'),
          serialNumber: str(r, 'serialNumber'),
          accessToken: str(r, 'accessToken'),
          errorCode: str(r, 'errorCode') || null,
          errorMessage: str(r, 'errorMessage') || null,
        };
      },
      {
        method: 'GET',
        path: `/v1/tses/creations/${encodeURIComponent(creationId)}`,
      },
    );
  }

  // --------------------------------------------------------------- TSE

  info(
    tse: TseCredentials,
    options: { deactivated?: boolean } = {},
  ): Promise<Timed<TseInfo>> {
    return this.call('info', parseInfo, {
      method: 'GET',
      path: '/v1/tse',
      tse,
      query: options.deactivated ? { deactivated: true } : undefined,
    });
  }

  disable(tse: TseCredentials): Promise<Timed<null>> {
    return this.call('disable', () => null, {
      method: 'POST',
      path: '/v1/tse/disable',
      tse,
    });
  }

  registerClient(tse: TseCredentials, clientId: string): Promise<Timed<null>> {
    return this.call('registerClient', () => null, {
      method: 'POST',
      path: '/v1/tse/clients',
      tse,
      body: { clientId },
    });
  }

  deregisterClient(
    tse: TseCredentials,
    clientId: string,
  ): Promise<Timed<null>> {
    return this.call('deregisterClient', () => null, {
      method: 'DELETE',
      path: `/v1/tse/clients/${encodeURIComponent(clientId)}`,
      tse,
    });
  }

  listClients(tse: TseCredentials): Promise<Timed<string[]>> {
    return this.call(
      'listClients',
      (body) =>
        items(body, 'listClients').filter(
          (v): v is string => typeof v === 'string',
        ),
      { method: 'GET', path: '/v1/tse/clients', tse },
    );
  }

  // ------------------------------------------------------- Transaktionen

  startTransaction(
    tse: TseCredentials,
    req: TransactionRequest,
    timeoutMs = this.timeouts.transactionMs,
  ): Promise<Timed<TransactionResponse>> {
    return this.call('startTransaction', parseTransaction, {
      method: 'POST',
      path: '/v1/tse/transactions',
      tse,
      body: req,
      timeoutMs,
    });
  }

  updateTransaction(
    tse: TseCredentials,
    transactionNumber: number,
    req: TransactionRequest,
    timeoutMs = this.timeouts.transactionMs,
  ): Promise<Timed<TransactionResponse>> {
    return this.call('updateTransaction', parseTransaction, {
      method: 'POST',
      path: `/v1/tse/transactions/${transactionNumber}/update`,
      tse,
      body: req,
      timeoutMs,
    });
  }

  finishTransaction(
    tse: TseCredentials,
    transactionNumber: number,
    req: TransactionRequest,
    timeoutMs = this.timeouts.transactionMs,
  ): Promise<Timed<TransactionResponse>> {
    return this.call('finishTransaction', parseTransaction, {
      method: 'POST',
      path: `/v1/tse/transactions/${transactionNumber}/finish`,
      tse,
      body: req,
      timeoutMs,
    });
  }

  getLastTransactionResponse(
    tse: TseCredentials,
    clientId: string,
  ): Promise<Timed<TransactionResponse>> {
    return this.call('getLastTransactionResponse', parseTransaction, {
      method: 'GET',
      path: `/v1/tse/clients/${encodeURIComponent(clientId)}/last-transaction`,
      tse,
    });
  }

  listStartedTransactions(tse: TseCredentials): Promise<Timed<number[]>> {
    return this.call(
      'listStartedTransactions',
      (body) =>
        items(body, 'listStartedTransactions')
          .map((v) => (typeof v === 'string' ? Number(v) : v))
          .filter(
            (v): v is number => typeof v === 'number' && Number.isFinite(v),
          ),
      { method: 'GET', path: '/v1/tse/transactions/started', tse },
    );
  }

  // ------------------------------------------------------------ Exporte

  listExports(tse: TseCredentials): Promise<Timed<ExportStatus[]>> {
    return this.call(
      'listExports',
      (body) => items(body, 'listExports').map(parseExport),
      { method: 'GET', path: '/v1/tse/exports', tse },
    );
  }

  startExport(tse: TseCredentials): Promise<Timed<{ id: string }>> {
    return this.call(
      'startExport',
      (body) => ({
        id: reqStr(asRecord(body, 'startExport'), 'id', 'startExport'),
      }),
      { method: 'POST', path: '/v1/tse/exports', tse },
    );
  }

  exportStatus(
    tse: TseCredentials,
    exportId: string,
  ): Promise<Timed<ExportStatus>> {
    return this.call('exportStatus', parseExport, {
      method: 'GET',
      path: `/v1/tse/exports/${encodeURIComponent(exportId)}`,
      tse,
    });
  }

  deleteExport(tse: TseCredentials, exportId: string): Promise<Timed<null>> {
    return this.call('deleteExport', () => null, {
      method: 'DELETE',
      path: `/v1/tse/exports/${encodeURIComponent(exportId)}`,
      tse,
    });
  }

  /**
   * Laedt den TAR-Export als Strom nach `targetPath` (erst `.part`, nach
   * vollstaendigem Download umbenannt) und berechnet SHA-256. Prueft
   * `Content-Length` und `X-Content-Sha256`, wenn das Plugin sie sendet.
   */
  async downloadExport(
    tse: TseCredentials,
    exportId: string,
    targetPath: string,
  ): Promise<DownloadResult> {
    const operation = 'downloadExport';
    const requestId = randomUUID();
    const started = Date.now();
    const timeoutMs = this.timeouts.downloadMs;
    const init: CallInit = {
      method: 'GET',
      path: `/v1/tse/exports/${encodeURIComponent(exportId)}/file`,
      tse,
    };
    const url = this.url(init.path);
    const headers = this.headers(init, requestId, timeoutMs);
    headers.Accept =
      'application/x-tar, application/octet-stream, application/json';
    const transport = url.protocol === 'https:' ? https : http;
    const partPath = `${targetPath}.part`;

    const result = await new Promise<{ sha256: string; sizeBytes: number }>(
      (resolve, reject) => {
        let settled = false;
        const fail = (error: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          req.destroy();
          reject(error);
        };
        const req = transport.get(
          url,
          { headers, agent: this.agent },
          (res) => {
            const status = res.statusCode ?? 0;
            if (status < 200 || status >= 300) {
              const chunks: Buffer[] = [];
              res.on('data', (c: Buffer) => chunks.push(c));
              res.on('end', () => {
                let body: unknown = null;
                try {
                  body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                } catch {
                  body = null;
                }
                fail(
                  this.errorFrom(
                    operation,
                    status,
                    body,
                    requestId,
                    Date.now() - started,
                  ),
                );
              });
              res.on('error', fail);
              return;
            }
            const expectedLength = Number(res.headers['content-length']);
            const expectedSha = res.headers['x-content-sha256'];
            const hash = createHash('sha256');
            let size = 0;
            const out = createWriteStream(partPath, { mode: 0o600 });
            res.on('data', (chunk: Buffer) => {
              hash.update(chunk);
              size += chunk.length;
            });
            res.on('aborted', () => fail(new Error('download aborted')));
            res.on('error', fail);
            out.on('error', fail);
            out.on('finish', () => {
              if (settled) return;
              const sha256 = hash.digest('hex');
              if (Number.isFinite(expectedLength) && expectedLength !== size) {
                fail(
                  new Error(
                    `download incomplete: ${size} of ${expectedLength} bytes`,
                  ),
                );
                return;
              }
              if (
                typeof expectedSha === 'string' &&
                expectedSha &&
                expectedSha.toLowerCase() !== sha256
              ) {
                fail(new Error('download checksum mismatch'));
                return;
              }
              settled = true;
              clearTimeout(timer);
              resolve({ sha256, sizeBytes: size });
            });
            res.pipe(out);
          },
        );
        req.on('error', fail);
        const timer = setTimeout(
          () => fail(new Error(`download timed out after ${timeoutMs} ms`)),
          timeoutMs,
        );
      },
    ).catch(async (error: unknown) => {
      await unlink(partPath).catch(() => undefined);
      if (error instanceof TseProviderError) this.onError?.(error);
      throw error;
    });

    await rename(partPath, targetPath);
    return { path: targetPath, ...result, durationMs: Date.now() - started };
  }

  // -------------------------------------------------------- Plattform

  usageReport(
    year: number,
    month: number,
    options: CallOptions = {},
  ): Promise<Timed<UsageReport>> {
    return this.call('usageReport', parseUsage, {
      method: 'GET',
      path: '/v1/usage',
      query: { year, month },
      timeoutMs: options.timeoutMs,
    });
  }

  creditInfo(): Promise<Timed<CreditInfo>> {
    return this.call(
      'creditInfo',
      (body) => {
        const r = asRecord(body, 'credit');
        return {
          state: str(r, 'state') ?? 'active',
          remainingTses: num(r, 'remainingTses'),
          validProductTypes: Array.isArray(r.validProductTypes)
            ? r.validProductTypes.filter(
                (t): t is string => typeof t === 'string',
              )
            : [],
        };
      },
      { method: 'GET', path: '/v1/credit' },
    );
  }
}
