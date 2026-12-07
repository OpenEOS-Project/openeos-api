import { createHash, randomBytes } from 'crypto';
import { writeFile } from 'fs/promises';

import { TseProvider } from './tse-provider';
import {
  TseProviderAuthError,
  TseProviderError,
  TseProviderNotFoundError,
  TseProviderRequestError,
  TseProviderUnavailableError,
  type TseProviderErrorInit,
} from './tse-provider.errors';
import type {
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

interface FakeTse {
  serialNumber: string;
  accessToken: string;
  productType: string;
  createdAt: number;
  deactivatedAt: number | null;
  clients: Set<string>;
  signatureCounter: number;
  transactionNumber: number;
  started: Map<number, string>;
  last: Map<string, TransactionResponse>;
  exports: Map<string, ExportStatus & { content: Buffer }>;
  metadata: string;
}

interface FakeCreation {
  tse: FakeTse;
  /** Wie bei echten Anbietern: der Zugang kommt genau einmal. */
  delivered: boolean;
  pendingPolls: number;
}

export interface FakeTseProviderOptions {
  name?: string;
  productType?: string;
  /** So viele Abfragen bleibt eine Anlage `pending` (Standard 0). */
  pendingPolls?: number;
  /** Kuenstliche Antwortzeit je Aufruf in ms (Standard 0). */
  latencyMs?: number;
  capabilities?: string[];
}

/**
 * Simulierte Cloud-TSE im Speicher fuer Tests, e2e und Entwicklung
 * (`TSE_PROVIDER=fake`, nie in Produktion). Verhaelt sich wie ein echter
 * Anbieter, soweit der Kern es braucht: Anlage mit einmaliger Ausgabe des
 * Zugangs, Clients, fortlaufende Signaturzaehler, offene Transaktionen,
 * Exporte (kleine TAR-Datei), Deaktivierung, Fehlercodes.
 *
 * Signaturen sind Zufallswerte — nichts davon ist fiskalisch gueltig.
 *
 * Mit `fail(operation, error)` laesst sich der naechste Aufruf einer
 * Operation scheitern (Ausfall-, Zeit- und Fehlerfaelle in Tests).
 */
export class FakeTseProvider extends TseProvider {
  readonly configured = true;
  readonly name: string;
  private readonly productType: string;
  private readonly pendingPolls: number;
  private readonly latencyMs: number;
  private readonly capabilityList: string[];
  private readonly tses = new Map<string, FakeTse>();
  private readonly creations = new Map<string, FakeCreation>();
  private readonly idempotency = new Map<string, string>();
  private readonly failures = new Map<string, TseProviderError[]>();
  private requestCounter = 0;
  private now: () => number = () => Math.floor(Date.now() / 1000);

  constructor(options: FakeTseProviderOptions = {}) {
    super();
    this.name = options.name ?? 'fake';
    this.productType = options.productType ?? 'fake-unlimited';
    this.pendingPolls = options.pendingPolls ?? 0;
    this.latencyMs = options.latencyMs ?? 0;
    this.capabilityList = options.capabilities ?? [
      'usage_report',
      'deactivated_info',
      'credit_info',
    ];
  }

  // -------------------------------------------------------- Test-Hilfen

  /** Der naechste Aufruf von `operation` wirft `error`. */
  fail(operation: string, error: TseProviderError): void {
    const list = this.failures.get(operation) ?? [];
    list.push(error);
    this.failures.set(operation, list);
  }

  /** Fehler wie vom Anbieter, z. B. `fake.error('unavailable', 'E_MAINTENANCE_IN_PROGRESS')`. */
  static error(
    kind: 'unavailable' | 'request' | 'auth' | 'not_found',
    errorCode: string,
    operation = 'fake',
  ): TseProviderError {
    const init: TseProviderErrorInit = {
      operation,
      status:
        kind === 'unavailable'
          ? 503
          : kind === 'auth'
            ? 401
            : kind === 'not_found'
              ? 404
              : 400,
      errorCode,
      message: 'simulated',
      requestId: 'fake',
    };
    if (kind === 'unavailable') return new TseProviderUnavailableError(init);
    if (kind === 'auth') return new TseProviderAuthError(init);
    if (kind === 'not_found') return new TseProviderNotFoundError(init);
    return new TseProviderRequestError(init);
  }

  /** Feste Uhr fuer Tests (Unix-Sekunden). */
  setClock(now: () => number): void {
    this.now = now;
  }

  /** Alle simulierten TSEs (nur lesen). */
  get units(): ReadonlyMap<string, Readonly<FakeTse>> {
    return this.tses;
  }

  // ------------------------------------------------------------- intern

  private async op<T>(operation: string, fn: () => T): Promise<Timed<T>> {
    const started = Date.now();
    if (this.latencyMs > 0) {
      await new Promise((r) => setTimeout(r, this.latencyMs));
    }
    const queued = this.failures.get(operation);
    if (queued?.length) throw queued.shift()!;
    const value = fn();
    this.requestCounter += 1;
    return {
      value,
      requestId: `fake-${this.requestCounter}`,
      durationMs: Date.now() - started,
    };
  }

  private err(
    Cls: new (init: TseProviderErrorInit) => TseProviderError,
    operation: string,
    status: number,
    errorCode: string,
    message: string,
  ): TseProviderError {
    return new Cls({
      operation,
      status,
      errorCode,
      message,
      requestId: 'fake',
    });
  }

  private tse(
    creds: TseCredentials,
    operation: string,
    allowDisabled = false,
  ): FakeTse {
    const tse = this.tses.get(creds.serialNumber);
    if (!tse || tse.accessToken !== creds.accessToken) {
      throw this.err(
        TseProviderAuthError,
        operation,
        401,
        'E_AUTH_FAILED',
        'unknown TSE or wrong token',
      );
    }
    if (tse.deactivatedAt !== null && !allowDisabled) {
      throw this.err(
        TseProviderRequestError,
        operation,
        400,
        'E_TSE_DISABLED',
        'TSE is disabled',
      );
    }
    return tse;
  }

  private sign(
    tse: FakeTse,
    transactionNumber: number,
    clientId: string,
  ): TransactionResponse {
    tse.signatureCounter += 1;
    const response: TransactionResponse = {
      transactionNumber,
      signatureCreationTime: this.now(),
      signatureCounter: tse.signatureCounter,
      signatureValue: randomBytes(64).toString('base64'),
    };
    tse.last.set(clientId, response);
    return response;
  }

  // ------------------------------------------------------------- Health

  health(): Promise<TseProviderHealth> {
    return Promise.resolve({
      name: this.name,
      version: '0.0.0-fake',
      protocol: 1,
      capabilities: [...this.capabilityList],
      ready: true,
    });
  }

  // ------------------------------------------------------------- Anlage

  createTse(
    req: CreateTseRequest,
    options: { idempotencyKey: string },
  ): Promise<Timed<CreatedTse>> {
    return this.op('createTse', () => {
      const known = this.idempotency.get(options.idempotencyKey);
      if (known) return { creationId: known, productType: this.productType };
      const serialNumber = createHash('sha256')
        .update(randomBytes(32))
        .digest('hex');
      const tse: FakeTse = {
        serialNumber,
        accessToken: randomBytes(24).toString('base64url'),
        productType: this.productType,
        createdAt: this.now(),
        deactivatedAt: null,
        clients: new Set(),
        signatureCounter: 0,
        transactionNumber: 0,
        started: new Map(),
        last: new Map(),
        exports: new Map(),
        metadata: req.metadata,
      };
      const creationId = `fake-creation-${randomBytes(6).toString('hex')}`;
      this.creations.set(creationId, {
        tse,
        delivered: false,
        pendingPolls: this.pendingPolls,
      });
      this.idempotency.set(options.idempotencyKey, creationId);
      return { creationId, productType: this.productType };
    });
  }

  creationStatus(creationId: string): Promise<Timed<TseCreationStatus>> {
    return this.op('creationStatus', () => {
      const creation = this.creations.get(creationId);
      if (!creation || creation.delivered) {
        throw this.err(
          TseProviderNotFoundError,
          'creationStatus',
          404,
          'E_JOB_NOT_FOUND',
          'unknown creation',
        );
      }
      if (creation.pendingPolls > 0) {
        creation.pendingPolls -= 1;
        return {
          status: 'pending',
          serialNumber: null,
          accessToken: null,
          errorCode: null,
          errorMessage: null,
        };
      }
      creation.delivered = true;
      this.tses.set(creation.tse.serialNumber, creation.tse);
      return {
        status: 'success',
        serialNumber: creation.tse.serialNumber,
        accessToken: creation.tse.accessToken,
        errorCode: null,
        errorMessage: null,
      };
    });
  }

  // ---------------------------------------------------------------- TSE

  info(
    creds: TseCredentials,
    options: { deactivated?: boolean } = {},
  ): Promise<Timed<TseInfo>> {
    return this.op('info', () => {
      const tse = options.deactivated
        ? this.tses.get(creds.serialNumber)
        : this.tse(creds, 'info', true);
      if (!tse) {
        throw this.err(
          TseProviderNotFoundError,
          'info',
          404,
          'E_TSE_NOT_FOUND',
          'unknown TSE',
        );
      }
      return {
        serialNumber: tse.serialNumber,
        productType: tse.productType,
        creditClientId: null,
        createdAt: tse.createdAt,
        deactivatedAt: tse.deactivatedAt,
        certificationId: 'BSI-K-TR-0000-FAKE',
        publicKey: Buffer.from(`fake-public-key-${tse.serialNumber}`).toString(
          'base64',
        ),
        healthState: 'started',
        initializationState: tse.deactivatedAt ? 'disabled' : 'initialized',
        storageCapacity: 1_000_000,
        storageUsed: tse.signatureCounter,
        numStartedTransactions: tse.started.size,
        maxStartedTransactions: 1000,
        createdSignatures: tse.signatureCounter,
        numRegisteredClients: tse.clients.size,
        maxRegisteredClients: 100,
        certificateExpirationDate: tse.createdAt + 5 * 365 * 86_400,
        maxUpdateDelay: 45,
        softwareVersion: 'fake',
        logTimeFormat: 'unixTime',
        signatureAlgorithm: 'ecdsa-plain-SHA256',
        transactionSignaturesPerMonth: {},
        productTypeUsage: null,
        metadata: tse.metadata,
        certificate: Buffer.from(
          `fake-certificate-${tse.serialNumber}`,
        ).toString('base64'),
      };
    });
  }

  disable(creds: TseCredentials): Promise<Timed<null>> {
    return this.op('disable', () => {
      const tse = this.tse(creds, 'disable');
      tse.deactivatedAt = this.now();
      return null;
    });
  }

  registerClient(
    creds: TseCredentials,
    clientId: string,
  ): Promise<Timed<null>> {
    return this.op('registerClient', () => {
      const tse = this.tse(creds, 'registerClient');
      if (tse.clients.has(clientId)) {
        throw this.err(
          TseProviderRequestError,
          'registerClient',
          409,
          'E_CLIENT_ALREADY_REGISTERED',
          'client already registered',
        );
      }
      tse.clients.add(clientId);
      return null;
    });
  }

  deregisterClient(
    creds: TseCredentials,
    clientId: string,
  ): Promise<Timed<null>> {
    return this.op('deregisterClient', () => {
      const tse = this.tse(creds, 'deregisterClient');
      tse.clients.delete(clientId);
      return null;
    });
  }

  listClients(creds: TseCredentials): Promise<Timed<string[]>> {
    return this.op('listClients', () => [
      ...this.tse(creds, 'listClients', true).clients,
    ]);
  }

  // ------------------------------------------------------- Transaktionen

  private assertClient(tse: FakeTse, clientId: string, operation: string) {
    if (!tse.clients.has(clientId)) {
      throw this.err(
        TseProviderRequestError,
        operation,
        400,
        'E_CLIENT_NOT_REGISTERED',
        'client not registered',
      );
    }
  }

  startTransaction(
    creds: TseCredentials,
    req: TransactionRequest,
  ): Promise<Timed<TransactionResponse>> {
    return this.op('startTransaction', () => {
      const tse = this.tse(creds, 'startTransaction');
      this.assertClient(tse, req.clientId, 'startTransaction');
      tse.transactionNumber += 1;
      tse.started.set(tse.transactionNumber, req.clientId);
      return this.sign(tse, tse.transactionNumber, req.clientId);
    });
  }

  updateTransaction(
    creds: TseCredentials,
    transactionNumber: number,
    req: TransactionRequest,
  ): Promise<Timed<TransactionResponse>> {
    return this.op('updateTransaction', () => {
      const tse = this.tse(creds, 'updateTransaction');
      if (!tse.started.has(transactionNumber)) {
        throw this.err(
          TseProviderRequestError,
          'updateTransaction',
          400,
          'E_TX_NOT_STARTED',
          'transaction not started',
        );
      }
      return this.sign(tse, transactionNumber, req.clientId);
    });
  }

  finishTransaction(
    creds: TseCredentials,
    transactionNumber: number,
    req: TransactionRequest,
  ): Promise<Timed<TransactionResponse>> {
    return this.op('finishTransaction', () => {
      const tse = this.tse(creds, 'finishTransaction');
      if (!tse.started.has(transactionNumber)) {
        throw this.err(
          TseProviderRequestError,
          'finishTransaction',
          400,
          'E_TX_NOT_STARTED',
          'transaction not started',
        );
      }
      tse.started.delete(transactionNumber);
      return this.sign(tse, transactionNumber, req.clientId);
    });
  }

  getLastTransactionResponse(
    creds: TseCredentials,
    clientId: string,
  ): Promise<Timed<TransactionResponse>> {
    return this.op('getLastTransactionResponse', () => {
      const last = this.tse(creds, 'getLastTransactionResponse').last.get(
        clientId,
      );
      if (!last) {
        throw this.err(
          TseProviderRequestError,
          'getLastTransactionResponse',
          400,
          'E_NO_LAST_TRANSACTION_RESPONSE',
          'no transaction',
        );
      }
      return last;
    });
  }

  listStartedTransactions(creds: TseCredentials): Promise<Timed<number[]>> {
    return this.op('listStartedTransactions', () => [
      ...this.tse(creds, 'listStartedTransactions').started.keys(),
    ]);
  }

  // ------------------------------------------------------------ Exporte

  private view(e: ExportStatus & { content: Buffer }): ExportStatus {
    const { content: _content, ...status } = e;
    return { ...status };
  }

  listExports(creds: TseCredentials): Promise<Timed<ExportStatus[]>> {
    return this.op('listExports', () =>
      [...this.tse(creds, 'listExports', true).exports.values()].map((e) =>
        this.view(e),
      ),
    );
  }

  startExport(creds: TseCredentials): Promise<Timed<{ id: string }>> {
    return this.op('startExport', () => {
      const tse = this.tse(creds, 'startExport');
      for (const e of tse.exports.values()) {
        if (e.status === 'success') {
          throw this.err(
            TseProviderRequestError,
            'startExport',
            409,
            'E_EXPORT_RESULT_PENDING',
            'delete finished exports first',
          );
        }
      }
      const id = `fake-export-${randomBytes(6).toString('hex')}`;
      tse.exports.set(id, {
        id,
        createdAt: this.now(),
        status: 'success',
        downloadable: true,
        filename: `export_${tse.serialNumber.slice(0, 8)}_${id}.tar`,
        errorCode: null,
        errorMessage: null,
        content: fakeTar(
          `${tse.serialNumber}/${id}.txt`,
          `fake export ${id}\n`,
        ),
      });
      return { id };
    });
  }

  exportStatus(
    creds: TseCredentials,
    exportId: string,
  ): Promise<Timed<ExportStatus>> {
    return this.op('exportStatus', () => {
      const e = this.tse(creds, 'exportStatus', true).exports.get(exportId);
      if (!e) {
        throw this.err(
          TseProviderNotFoundError,
          'exportStatus',
          404,
          'E_JOB_NOT_FOUND',
          'unknown export',
        );
      }
      return this.view(e);
    });
  }

  async downloadExport(
    creds: TseCredentials,
    exportId: string,
    targetPath: string,
  ): Promise<DownloadResult> {
    const started = Date.now();
    const e = this.tse(creds, 'downloadExport', true).exports.get(exportId);
    if (!e || !e.downloadable) throw new Error('download failed with HTTP 404');
    await writeFile(targetPath, e.content, { mode: 0o600 });
    return {
      path: targetPath,
      sha256: createHash('sha256').update(e.content).digest('hex'),
      sizeBytes: e.content.length,
      durationMs: Date.now() - started,
    };
  }

  deleteExport(creds: TseCredentials, exportId: string): Promise<Timed<null>> {
    return this.op('deleteExport', () => {
      const tse = this.tse(creds, 'deleteExport', true);
      if (!tse.exports.delete(exportId)) {
        throw this.err(
          TseProviderNotFoundError,
          'deleteExport',
          404,
          'E_JOB_NOT_FOUND',
          'unknown export',
        );
      }
      return null;
    });
  }

  // ---------------------------------------------------------- Plattform

  usageReport(): Promise<Timed<UsageReport>> {
    return this.op('usageReport', () => {
      const all = [...this.tses.values()];
      const item = (t: FakeTse) => ({
        tseSerialNumber: t.serialNumber,
        productType: t.productType,
      });
      return {
        createdTses: all.map(item),
        activeTses: all
          .filter((t) => t.deactivatedAt === null)
          .map((t) => ({ ...item(t), autoTopUps: 0 })),
        deactivatedTses: all.filter((t) => t.deactivatedAt !== null).map(item),
      };
    });
  }

  creditInfo(): Promise<Timed<CreditInfo>> {
    return this.op('creditInfo', () => ({
      state: 'active',
      remainingTses: -1,
      validProductTypes: [this.productType],
    }));
  }
}

/** Kleinste gueltige TAR-Datei mit einer Textdatei (POSIX ustar). */
export function fakeTar(name: string, text: string): Buffer {
  const content = Buffer.from(text, 'utf8');
  const header = Buffer.alloc(512, 0);
  header.write(name.slice(0, 99), 0, 'utf8');
  header.write('0000600\0', 100, 'ascii');
  header.write('0000000\0', 108, 'ascii');
  header.write('0000000\0', 116, 'ascii');
  header.write(
    content.length.toString(8).padStart(11, '0') + '\0',
    124,
    'ascii',
  );
  header.write(
    Math.floor(Date.now() / 1000)
      .toString(8)
      .padStart(11, '0') + '\0',
    136,
    'ascii',
  );
  header.write('        ', 148, 'ascii');
  header.write('0', 156, 'ascii');
  header.write('ustar\0', 257, 'ascii');
  header.write('00', 263, 'ascii');
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
  const padding = Buffer.alloc((512 - (content.length % 512)) % 512, 0);
  return Buffer.concat([header, content, padding, Buffer.alloc(1024, 0)]);
}
