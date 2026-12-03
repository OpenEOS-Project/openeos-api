import { ZammadClient, ZammadError } from './zammad.client';
import type { ZammadConfig } from './zammad.config';

const config: ZammadConfig = {
  enabled: true,
  baseUrl: 'https://z.example/api/v1',
  token: 'tok',
  group: 'OpenEOS',
  appTag: 'openeos-chat',
  formTag: 'openeos-formular',
  agentUrl: '',
  timeoutMs: 1000,
};

describe('ZammadClient', () => {
  it('sends the token header and JSON', async () => {
    const fetchImpl = jest.fn((_url: string, _init?: RequestInit) =>
      Promise.resolve(
        new Response(JSON.stringify({ id: 1, number: '1' }), { status: 201 }),
      ),
    );
    await new ZammadClient(config, fetchImpl).setState(5, 'open');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://z.example/api/v1/tickets/5');
    expect(init?.method).toBe('PUT');
    expect(init?.body).toBe('{"state":"open"}');
    expect(init?.headers).toMatchObject({
      Authorization: 'Token token=tok',
      'Content-Type': 'application/json',
    });
  });

  it.each([
    [503, 'POST', true, true],
    [500, 'GET', true, false],
    [429, 'POST', true, false],
    [401, 'POST', true, false],
    [422, 'POST', false, false],
    [404, 'GET', false, false],
  ])(
    'HTTP %s on %s: retryable=%s uncertain=%s',
    async (status, method, retryable, uncertain) => {
      const client = new ZammadClient(config, () =>
        Promise.resolve(new Response('{}', { status })),
      );
      const call =
        method === 'GET'
          ? client.getTicket(1)
          : client.addArticle({ ticketId: 1, body: 'x' });
      const error = (await call.catch((e: unknown) => e)) as ZammadError;
      expect(error).toBeInstanceOf(ZammadError);
      expect([error.retryable, error.uncertain]).toEqual([
        retryable,
        uncertain,
      ]);
    },
  );

  it('treats a network error on a write as uncertain', async () => {
    const client = new ZammadClient(config, () =>
      Promise.reject(new TypeError('fetch failed')),
    );
    const error = (await client
      .createTicket({} as never)
      .catch((e: unknown) => e)) as ZammadError;
    expect(error).toMatchObject({
      status: 0,
      retryable: true,
      uncertain: true,
    });
    expect(error.message).not.toContain('tok');
  });

  it('refuses to call anything when disabled', async () => {
    const fetchImpl = jest.fn();
    const client = new ZammadClient({ ...config, enabled: false }, fetchImpl);
    await expect(client.getTicket(1)).rejects.toBeInstanceOf(ZammadError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
