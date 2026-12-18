import { createHash } from 'crypto';
import { createServer, type IncomingMessage, type Server } from 'http';
import type { AddressInfo } from 'net';

import { sha256Hex, signRequest } from '../s3-client';

export interface FakeObject {
  body: Buffer;
  headers: Record<string, string>;
  versionId: string;
}

/**
 * In-process S3 stand-in for tests (path-style only): PUT/HEAD/GET of
 * objects and `?object-lock`. Checks the SigV4 signature, the payload hash
 * and Content-MD5 like a real store. Objects under an unexpired lock can
 * not be overwritten (no versioning in the fake).
 */
export class FakeS3 {
  readonly objects = new Map<string, FakeObject>();
  readonly requests: { method: string; path: string }[] = [];
  objectLockEnabled = true;
  /** Fail the next N requests with HTTP 503. */
  failNext = 0;
  private server: Server | null = null;
  private versions = 0;

  constructor(
    readonly bucket: string,
    private readonly accessKeyId: string,
    private readonly secretAccessKey: string,
    private readonly region = 'eu-central-1',
  ) {}

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      void this.handle(req).then(
        ({ status, headers, body }) => {
          res.writeHead(status, headers);
          res.end(req.method === 'HEAD' ? undefined : body);
        },
        (error: Error) => {
          res.writeHead(500);
          res.end(error.message);
        },
      );
    });
    await new Promise<void>((resolve) =>
      this.server!.listen(0, '127.0.0.1', resolve),
    );
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  private error(status: number, code: string) {
    return {
      status,
      headers: { 'content-type': 'application/xml' },
      body: `<?xml version="1.0"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`,
    };
  }

  private async handle(req: IncomingMessage): Promise<{
    status: number;
    headers: Record<string, string>;
    body?: Buffer | string;
  }> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url ?? '/', 'http://x');
    this.requests.push({ method: req.method ?? '', path: url.pathname });
    if (this.failNext > 0) {
      this.failNext--;
      return this.error(503, 'SlowDown');
    }

    // Signature check: rebuild with the signed headers the client named.
    const auth = String(req.headers.authorization ?? '');
    const signed = /SignedHeaders=([^,]+)/.exec(auth)?.[1].split(';') ?? [];
    const headers: Record<string, string> = {};
    for (const name of signed) {
      if (
        name === 'host' ||
        name === 'x-amz-date' ||
        name === 'x-amz-content-sha256'
      )
        continue;
      headers[name] = String(req.headers[name] ?? '');
    }
    const amzDate = String(req.headers['x-amz-date'] ?? '');
    const date = new Date(
      `${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`,
    );
    const query: Record<string, string> = {};
    url.searchParams.forEach((v, k) => (query[k] = v));
    const payload = String(req.headers['x-amz-content-sha256'] ?? '');
    const expected = signRequest({
      method: req.method ?? '',
      host: String(req.headers.host),
      path: url.pathname,
      query,
      headers,
      payloadSha256: payload,
      region: this.region,
      accessKeyId: this.accessKeyId,
      secretAccessKey: this.secretAccessKey,
      date,
    }).authorization;
    if (expected !== auth) return this.error(403, 'SignatureDoesNotMatch');
    if (payload !== sha256Hex(body))
      return this.error(400, 'XAmzContentSHA256Mismatch');

    const prefix = `/${this.bucket}`;
    if (!url.pathname.startsWith(prefix))
      return this.error(404, 'NoSuchBucket');
    const key = decodeURIComponent(url.pathname.slice(prefix.length + 1));

    if (!key && 'object-lock' in query) {
      if (!this.objectLockEnabled) {
        return this.error(404, 'ObjectLockConfigurationNotFoundError');
      }
      return {
        status: 200,
        headers: { 'content-type': 'application/xml' },
        body: '<ObjectLockConfiguration><ObjectLockEnabled>Enabled</ObjectLockEnabled></ObjectLockConfiguration>',
      };
    }

    const existing = this.objects.get(key);
    if (req.method === 'PUT') {
      const md5 = createHash('md5').update(body).digest('base64');
      if (req.headers['content-md5'] !== md5)
        return this.error(400, 'BadDigest');
      const mode = req.headers['x-amz-object-lock-mode'];
      if (mode && !this.objectLockEnabled)
        return this.error(400, 'InvalidRequest');
      const until = existing?.headers['x-amz-object-lock-retain-until-date'];
      if (until && new Date(until) > new Date())
        return this.error(403, 'AccessDenied');
      const stored: Record<string, string> = {};
      for (const [name, value] of Object.entries(req.headers)) {
        if (
          name.startsWith('x-amz-meta-') ||
          name.startsWith('x-amz-object-lock-')
        ) {
          stored[name] = String(value);
        }
      }
      stored['content-type'] = String(req.headers['content-type'] ?? '');
      const versionId = `v${++this.versions}`;
      this.objects.set(key, { body, headers: stored, versionId });
      return {
        status: 200,
        headers: {
          etag: `"${createHash('md5').update(body).digest('hex')}"`,
          'x-amz-version-id': versionId,
        },
      };
    }
    if (req.method === 'HEAD' || req.method === 'GET') {
      if (!existing) return this.error(404, 'NoSuchKey');
      return {
        status: 200,
        headers: {
          ...existing.headers,
          'content-length': String(existing.body.length),
          etag: `"${createHash('md5').update(existing.body).digest('hex')}"`,
          'x-amz-version-id': existing.versionId,
        },
        body: existing.body,
      };
    }
    return this.error(405, 'MethodNotAllowed');
  }
}
