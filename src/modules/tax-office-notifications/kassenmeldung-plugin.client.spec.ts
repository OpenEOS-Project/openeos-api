import {
  KassenmeldungPluginClient,
  KassenmeldungPluginError,
} from './kassenmeldung-plugin.client';

type Call = { url: string; init: RequestInit };

function fakeFetch(responses: (Response | Error)[]) {
  const calls: Call[] = [];
  const impl = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(next as Response);
  }) as unknown as typeof fetch;
  return { calls, impl };
}

const json = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const payload = { systems: [] } as never;

describe('KassenmeldungPluginClient', () => {
  it('sends secret, request id, deadline and idempotency key', async () => {
    const { calls, impl } = fakeFetch([
      json(201, { submissionId: 'x', providerReference: 'tt' }),
    ]);
    const client = new KassenmeldungPluginClient(
      'http://plugin:8080/',
      'secret',
      impl,
    );
    const result = await client.submit(payload, 'key-1');
    expect(result.providerReference).toBe('tt');
    const { url, init } = calls[0];
    expect(url).toBe('http://plugin:8080/v1/submissions');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer secret');
    expect(headers['Idempotency-Key']).toBe('key-1');
    expect(headers['X-Request-Id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(headers['X-Timeout-Ms']).toBe('90000');
    expect(JSON.parse(init.body as string)).toEqual({ notification: payload });
  });

  it('maps the protocol error body', async () => {
    const { impl } = fakeFetch([
      json(409, {
        error: {
          code: 'E_SUBMISSION_REJECTED',
          kind: 'request',
          message: 'rejected',
          retryable: false,
          server: { code: '610101210' },
        },
      }),
    ]);
    const client = new KassenmeldungPluginClient('http://p', 's', impl);
    await expect(client.submit(payload, 'k')).rejects.toMatchObject({
      code: 'E_SUBMISSION_REJECTED',
      kind: 'request',
      retryable: false,
      status: 409,
      details: { server: { code: '610101210' } },
    });
  });

  it('treats an unreachable plugin as retryable', async () => {
    const { impl } = fakeFetch([new TypeError('fetch failed')]);
    const client = new KassenmeldungPluginClient('http://p', 's', impl);
    const error = (await client
      .health()
      .catch((e: unknown) => e)) as KassenmeldungPluginError;
    expect(error).toBeInstanceOf(KassenmeldungPluginError);
    expect(error.code).toBe('E_NETWORK');
    expect(error.retryable).toBe(true);
  });

  it('derives the kind from the status when the body is not JSON', async () => {
    const { impl } = fakeFetch([new Response('down', { status: 503 })]);
    const client = new KassenmeldungPluginClient('http://p', 's', impl);
    await expect(client.notices('de')).rejects.toMatchObject({
      kind: 'unavailable',
      retryable: true,
    });
  });

  it('downloads receipts as binary with checksum header', async () => {
    const { impl } = fakeFetch([
      new Response(Buffer.from('%PDF'), {
        status: 200,
        headers: {
          'content-type': 'application/pdf',
          'x-content-sha256': 'abc',
        },
      }),
    ]);
    const client = new KassenmeldungPluginClient('http://p', 's', impl);
    const r = await client.receipt('id-1');
    expect(r.data.toString()).toBe('%PDF');
    expect(r.sha256).toBe('abc');
  });
});
