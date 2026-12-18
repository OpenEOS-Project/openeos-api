import { createHash, createHmac } from 'crypto';

/**
 * Minimal S3 client (AWS Signature Version 4) for the long-term archive.
 *
 * Only what the archive needs: PUT (with Object Lock headers), HEAD, GET and
 * the bucket's Object Lock configuration. Node built-ins and `fetch` only,
 * no vendor SDK: works against any S3-compatible store (IONOS, AWS, MinIO,
 * Ceph RGW, Hetzner, …).
 */

export interface S3ClientOptions {
  /** e.g. `https://s3.eu-central-1.ionoscloud.com` */
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** `https://host/bucket/key` instead of `https://bucket.host/key`. */
  forcePathStyle: boolean;
  timeoutMs?: number;
  /** For tests. */
  fetch?: typeof fetch;
  /** For tests (fixed signing time). */
  now?: () => Date;
}

export type ObjectLockMode = 'COMPLIANCE' | 'GOVERNANCE';

export interface PutObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
  /** Lower-case keys without `x-amz-meta-`, ASCII values. */
  metadata?: Record<string, string>;
  lock?: { mode: ObjectLockMode; retainUntil: Date };
}

export interface HeadObjectResult {
  size: number;
  etag: string | null;
  versionId: string | null;
  metadata: Record<string, string>;
  lockMode: string | null;
  retainUntil: Date | null;
}

export class S3Error extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message);
    this.name = 'S3Error';
  }
}

const EMPTY_SHA256 = createHash('sha256').update('').digest('hex');

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** RFC 3986 encoding as S3 expects it (encodeURIComponent leaves !'()*). */
export function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function amzDate(date: Date): { stamp: string; day: string } {
  const stamp = date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  return { stamp, day: stamp.slice(0, 8) };
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

export interface SignInput {
  method: string;
  host: string;
  /** Already URI-encoded path, e.g. `/bucket/a%20b.txt`. */
  path: string;
  /** Raw (unencoded) query parameters. */
  query?: Record<string, string>;
  /** Header names lower-case. `host`, `x-amz-date` and `x-amz-content-sha256` are added. */
  headers: Record<string, string>;
  payloadSha256: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  date: Date;
}

/** SigV4 for service `s3`. Returns all headers to send (incl. Authorization). */
export function signRequest(input: SignInput): Record<string, string> {
  const { stamp, day } = amzDate(input.date);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(input.headers)) {
    headers[name.toLowerCase()] = String(value).trim().replace(/\s+/g, ' ');
  }
  headers.host = input.host;
  headers['x-amz-date'] = stamp;
  headers['x-amz-content-sha256'] = input.payloadSha256;

  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((n) => `${n}:${headers[n]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalQuery = Object.entries(input.query ?? {})
    .map(([k, v]) => [uriEncode(k), uriEncode(v)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const canonicalRequest = [
    input.method,
    input.path,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    input.payloadSha256,
  ].join('\n');
  const scope = `${day}/${input.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    stamp,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const kDate = hmac(`AWS4${input.secretAccessKey}`, day);
  const kRegion = hmac(kDate, input.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning)
    .update(stringToSign, 'utf8')
    .digest('hex');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope},SignedHeaders=${signedHeaders},Signature=${signature}`;
  return headers;
}

function xmlValue(xml: string, tag: string): string | null {
  const match = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml);
  return match ? match[1] : null;
}

export class S3Client {
  private readonly base: URL;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly timeoutMs: number;

  constructor(private readonly options: S3ClientOptions) {
    this.base = new URL(options.endpoint);
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  /** Host and encoded path for a key (empty key = bucket). */
  location(key: string): { url: string; host: string; path: string } {
    const encodedKey = key.split('/').map(uriEncode).join('/');
    const basePath = this.base.pathname.replace(/\/+$/, '');
    if (this.options.forcePathStyle) {
      const path = `${basePath}/${uriEncode(this.options.bucket)}${key ? `/${encodedKey}` : '/'}`;
      return {
        url: `${this.base.protocol}//${this.base.host}${path}`,
        host: this.base.host,
        path,
      };
    }
    const host = `${this.options.bucket}.${this.base.host}`;
    const path = `${basePath}/${encodedKey}`;
    return { url: `${this.base.protocol}//${host}${path}`, host, path };
  }

  private async send(
    method: string,
    key: string,
    options: {
      query?: Record<string, string>;
      headers?: Record<string, string>;
      body?: Buffer;
      payloadSha256?: string;
    } = {},
  ): Promise<Response> {
    const { url, host, path } = this.location(key);
    const headers = signRequest({
      method,
      host,
      path,
      query: options.query,
      headers: options.headers ?? {},
      payloadSha256: options.payloadSha256 ?? EMPTY_SHA256,
      region: this.options.region,
      accessKeyId: this.options.accessKeyId,
      secretAccessKey: this.options.secretAccessKey,
      date: this.now(),
    });
    // `host` is set by fetch itself from the URL (same value).
    delete headers.host;
    const query = Object.entries(options.query ?? {})
      .map(([k, v]) =>
        v === '' ? uriEncode(k) : `${uriEncode(k)}=${uriEncode(v)}`,
      )
      .join('&');
    return this.fetchImpl(query ? `${url}?${query}` : url, {
      method,
      headers,
      body: options.body ? new Uint8Array(options.body) : undefined,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  private async fail(res: Response, operation: string): Promise<never> {
    const text =
      res.status === 404 || res.bodyUsed
        ? ''
        : await res.text().catch(() => '');
    const code = xmlValue(text, 'Code');
    const message = xmlValue(text, 'Message');
    throw new S3Error(
      `S3 ${operation} failed: HTTP ${res.status}${code ? ` ${code}` : ''}${message ? ` – ${message}` : ''}`,
      res.status,
      code,
    );
  }

  async putObject(
    input: PutObjectInput,
  ): Promise<{ etag: string | null; versionId: string | null }> {
    const headers: Record<string, string> = {
      'content-type': input.contentType,
      'content-md5': createHash('md5').update(input.body).digest('base64'),
    };
    for (const [name, value] of Object.entries(input.metadata ?? {})) {
      headers[`x-amz-meta-${name.toLowerCase()}`] = value;
    }
    if (input.lock) {
      headers['x-amz-object-lock-mode'] = input.lock.mode;
      headers['x-amz-object-lock-retain-until-date'] = input.lock.retainUntil
        .toISOString()
        .replace(/\.\d{3}Z$/, 'Z');
    }
    const res = await this.send('PUT', input.key, {
      headers,
      body: input.body,
      payloadSha256: sha256Hex(input.body),
    });
    if (!res.ok) return this.fail(res, 'PutObject');
    await res.arrayBuffer().catch(() => undefined);
    return {
      etag: res.headers.get('etag'),
      versionId: res.headers.get('x-amz-version-id'),
    };
  }

  /** `null` if the object does not exist. */
  async headObject(key: string): Promise<HeadObjectResult | null> {
    const res = await this.send('HEAD', key);
    if (res.status === 404) return null;
    if (!res.ok) return this.fail(res, 'HeadObject');
    const metadata: Record<string, string> = {};
    res.headers.forEach((value, name) => {
      if (name.startsWith('x-amz-meta-')) {
        metadata[name.slice('x-amz-meta-'.length)] = value;
      }
    });
    const retain = res.headers.get('x-amz-object-lock-retain-until-date');
    return {
      size: Number(res.headers.get('content-length') ?? '0'),
      etag: res.headers.get('etag'),
      versionId: res.headers.get('x-amz-version-id'),
      metadata,
      lockMode: res.headers.get('x-amz-object-lock-mode'),
      retainUntil: retain ? new Date(retain) : null,
    };
  }

  async getObject(key: string): Promise<Buffer> {
    const res = await this.send('GET', key);
    if (!res.ok) return this.fail(res, 'GetObject');
    return Buffer.from(await res.arrayBuffer());
  }

  /**
   * Object Lock of the bucket: `enabled` plus the default retention, if
   * any. `enabled: false` when the bucket was created without Object Lock.
   */
  async getObjectLockConfiguration(): Promise<{
    enabled: boolean;
    defaultMode: string | null;
  }> {
    const res = await this.send('GET', '', { query: { 'object-lock': '' } });
    if (res.status === 404) {
      const text = await res.text().catch(() => '');
      if (xmlValue(text, 'Code') === 'ObjectLockConfigurationNotFoundError') {
        return { enabled: false, defaultMode: null };
      }
      throw new S3Error(
        `S3 GetObjectLockConfiguration failed: HTTP 404 ${xmlValue(text, 'Code') ?? ''}`.trim(),
        404,
        xmlValue(text, 'Code'),
      );
    }
    if (!res.ok) return this.fail(res, 'GetObjectLockConfiguration');
    const xml = await res.text();
    return {
      enabled: xmlValue(xml, 'ObjectLockEnabled') === 'Enabled',
      defaultMode: xmlValue(xml, 'Mode'),
    };
  }
}
