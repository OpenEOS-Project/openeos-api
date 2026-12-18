import { randomUUID } from 'crypto';

import type { NotificationPayload } from './notification-planner';

/**
 * Client fuer ein Kassenmeldungs-Plugin (plugin-protocol v1, `kind:
 * "kassenmeldung"`): HTTP/JSON im internen Netz, Bearer-Secret, `/v1/…`,
 * einheitliches Fehlerformat, `Idempotency-Key` fuer Uebermittlungen,
 * PDFs als Datenstrom.
 */

export type PluginErrorKind =
  | 'auth'
  | 'not_found'
  | 'request'
  | 'validation'
  | 'unavailable'
  | 'timeout'
  | 'not_supported'
  | 'internal';

export class KassenmeldungPluginError extends Error {
  constructor(
    readonly code: string,
    readonly kind: PluginErrorKind,
    message: string,
    readonly retryable: boolean,
    readonly status: number | null,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export interface PluginHealth {
  name: string;
  kind: string;
  version: string;
  protocol: number;
  capabilities: string[];
  ready: boolean;
  checks: Record<string, string>;
  testMode?: boolean;
  details?: Record<string, unknown>;
}

export interface PluginIssue {
  severity: 'error' | 'hint';
  code: string;
  field: string;
  message: string;
}

export interface PluginNotice {
  id: string;
  version: string;
  title: string;
  format: 'markdown';
  body: string;
  bodySha256: string;
  requiresAcknowledgement: boolean;
  url: string | null;
}

export interface PluginTaxOffice {
  number: string;
  name: string | null;
  test: boolean;
}

export interface PluginValidation {
  valid: boolean;
  issues: PluginIssue[];
  derived: Record<string, unknown> & { taxOffice?: PluginTaxOffice | null };
  testMode: boolean;
}

export interface PluginSubmission {
  submissionId: string;
  status: 'accepted';
  providerReference: string;
  submittedAt: string;
  receivedAt: string | null;
  testMode: boolean;
  payloadSha256: string;
  taxOffice: PluginTaxOffice | null;
  server: Record<string, unknown>;
  issues: PluginIssue[];
  receipt: {
    contentType: string;
    size: number;
    sha256: string;
    filename: string;
  } | null;
}

export interface PluginTaxNumberCheck {
  valid: boolean;
  elster: string | null;
  state: string | null;
  stateName?: string;
  taxOffice: PluginTaxOffice | null;
  problem: { code: string; message: string } | null;
}

/** Was der Kern von einem Kassenmeldungs-Anbieter braucht. */
export interface KassenmeldungProvider {
  health(): Promise<PluginHealth>;
  notices(locale: string): Promise<PluginNotice[]>;
  checkTaxNumber(
    taxNumber: string,
    state: string | null,
  ): Promise<PluginTaxNumberCheck>;
  validate(notification: NotificationPayload): Promise<PluginValidation>;
  preview(notification: NotificationPayload): Promise<Buffer>;
  submit(
    notification: NotificationPayload,
    idempotencyKey: string,
  ): Promise<PluginSubmission>;
  receipt(
    submissionId: string,
  ): Promise<{ data: Buffer; sha256: string | null }>;
  deleteReceipt(submissionId: string): Promise<void>;
}

export const DEADLINES_MS = {
  health: 5_000,
  read: 15_000,
  validate: 30_000,
  submit: 90_000,
  download: 60_000,
} as const;

type FetchLike = typeof fetch;

export class KassenmeldungPluginClient implements KassenmeldungProvider {
  private readonly base: string;

  constructor(
    baseUrl: string,
    private readonly secret: string,
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    this.base = baseUrl.replace(/\/+$/, '');
  }

  private async request(
    method: string,
    path: string,
    options: {
      body?: unknown;
      deadlineMs: number;
      idempotencyKey?: string;
      binary?: boolean;
      auth?: boolean;
    },
  ): Promise<{
    status: number;
    json?: unknown;
    data?: Buffer;
    headers: Headers;
  }> {
    const headers: Record<string, string> = {
      'X-Request-Id': randomUUID(),
      'X-Timeout-Ms': String(options.deadlineMs),
      Accept: options.binary ? 'application/pdf' : 'application/json',
    };
    if (options.auth !== false) headers.Authorization = `Bearer ${this.secret}`;
    if (options.body !== undefined)
      headers['Content-Type'] = 'application/json; charset=utf-8';
    if (options.idempotencyKey)
      headers['Idempotency-Key'] = options.idempotencyKey;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.deadlineMs);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}${path}`, {
        method,
        headers,
        body:
          options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      if ((error as Error).name === 'AbortError') {
        throw new KassenmeldungPluginError(
          'E_TIMEOUT',
          'timeout',
          'plugin did not answer in time',
          true,
          null,
        );
      }
      throw new KassenmeldungPluginError(
        'E_NETWORK',
        'unavailable',
        'plugin not reachable',
        true,
        null,
      );
    }
    try {
      if (!res.ok) {
        let body: { error?: Record<string, unknown> } = {};
        try {
          body = (await res.json()) as typeof body;
        } catch {
          // kein JSON
        }
        const e = body.error ?? {};
        const { code, kind, message, retryable, ...details } = e;
        const resolvedKind = (
          typeof kind === 'string' ? kind : kindOfStatus(res.status)
        ) as PluginErrorKind;
        throw new KassenmeldungPluginError(
          typeof code === 'string' ? code : `E_HTTP_${res.status}`,
          resolvedKind,
          typeof message === 'string'
            ? message
            : `plugin answered ${res.status}`,
          typeof retryable === 'boolean'
            ? retryable
            : resolvedKind === 'unavailable' || resolvedKind === 'timeout',
          res.status,
          details,
        );
      }
      if (options.binary) {
        return {
          status: res.status,
          data: Buffer.from(await res.arrayBuffer()),
          headers: res.headers,
        };
      }
      if (res.status === 204)
        return { status: res.status, headers: res.headers };
      return {
        status: res.status,
        json: await res.json(),
        headers: res.headers,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async health(): Promise<PluginHealth> {
    const r = await this.request('GET', '/v1/health', {
      deadlineMs: DEADLINES_MS.health,
    });
    return r.json as PluginHealth;
  }

  async notices(locale: string): Promise<PluginNotice[]> {
    const r = await this.request(
      'GET',
      `/v1/notices?locale=${encodeURIComponent(locale)}`,
      {
        deadlineMs: DEADLINES_MS.read,
      },
    );
    return (r.json as { items: PluginNotice[] }).items ?? [];
  }

  async checkTaxNumber(
    taxNumber: string,
    state: string | null,
  ): Promise<PluginTaxNumberCheck> {
    const r = await this.request('POST', '/v1/tax-numbers/check', {
      body: { taxNumber, state },
      deadlineMs: DEADLINES_MS.read,
    });
    return r.json as PluginTaxNumberCheck;
  }

  async validate(notification: NotificationPayload): Promise<PluginValidation> {
    const r = await this.request('POST', '/v1/validate', {
      body: { notification },
      deadlineMs: DEADLINES_MS.validate,
    });
    return r.json as PluginValidation;
  }

  async preview(notification: NotificationPayload): Promise<Buffer> {
    const r = await this.request('POST', '/v1/preview', {
      body: { notification },
      deadlineMs: DEADLINES_MS.validate,
      binary: true,
    });
    return r.data as Buffer;
  }

  async submit(
    notification: NotificationPayload,
    idempotencyKey: string,
  ): Promise<PluginSubmission> {
    const r = await this.request('POST', '/v1/submissions', {
      body: { notification },
      deadlineMs: DEADLINES_MS.submit,
      idempotencyKey,
    });
    return r.json as PluginSubmission;
  }

  async receipt(
    submissionId: string,
  ): Promise<{ data: Buffer; sha256: string | null }> {
    const r = await this.request(
      'GET',
      `/v1/submissions/${encodeURIComponent(submissionId)}/receipt`,
      {
        deadlineMs: DEADLINES_MS.download,
        binary: true,
      },
    );
    return {
      data: r.data as Buffer,
      sha256: r.headers.get('x-content-sha256'),
    };
  }

  async deleteReceipt(submissionId: string): Promise<void> {
    await this.request(
      'DELETE',
      `/v1/submissions/${encodeURIComponent(submissionId)}/receipt`,
      {
        deadlineMs: DEADLINES_MS.read,
      },
    );
  }
}

function kindOfStatus(status: number): PluginErrorKind {
  if (status === 401) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 422) return 'validation';
  if (status === 501) return 'not_supported';
  if (status === 503) return 'unavailable';
  if (status === 504) return 'timeout';
  if (status >= 500) return 'internal';
  return 'request';
}
