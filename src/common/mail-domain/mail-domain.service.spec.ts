import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  MailDomainService,
  type MailDomainResolver,
} from './mail-domain.service';

/** Antworten je Domain; ein Text ist ein Fehlercode. Kein echtes DNS. */
type Zone = {
  mx?: string[] | string;
  a?: string[] | string;
  aaaa?: string[] | string;
};

function setup(zones: Record<string, Zone>, config = {}) {
  const answer = (value: string[] | string | undefined) =>
    Array.isArray(value)
      ? Promise.resolve(value)
      : Promise.reject(
          Object.assign(new Error('dns'), { code: value ?? 'ENODATA' }),
        );
  const zone = (name: string) =>
    zones[name.replace(/\.$/, '')] ?? {
      mx: 'ENOTFOUND',
      a: 'ENOTFOUND',
      aaaa: 'ENOTFOUND',
    };
  const resolveMx = jest.fn(async (name: string) =>
    (await answer(zone(name).mx)).map((exchange) => ({
      exchange,
      priority: 0,
    })),
  );
  const resolver = {
    resolveMx,
    resolve4: (name: string) => answer(zone(name).a),
    resolve6: (name: string) => answer(zone(name).aaaa),
  } as unknown as MailDomainResolver;
  const service = new MailDomainService(
    new ConfigService({
      registration: { checkMailDomain: true, mailDomainExempt: [], ...config },
    }),
    resolver,
  );
  return { service, resolveMx };
}

describe('MailDomainService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each<[string, Zone | undefined, boolean]>([
    ['null MX (RFC 7505)', { mx: [''], a: ['192.0.2.1'] }, true],
    ['null MX as a dot', { mx: ['.'] }, true],
    ['MX localhost', { mx: ['localhost'], a: ['192.0.2.1'] }, true],
    ['MX localhost with a dot', { mx: ['localhost.'] }, true],
    ['no MX and no address', {}, true],
    ['unknown domain', undefined, true],
    ['regular MX', { mx: ['mail.example.'] }, false],
    ['one usable MX among others', { mx: ['localhost', 'mx.example'] }, false],
    ['no MX, but an IPv4 address', { a: ['192.0.2.1'] }, false],
    ['no MX, but an IPv6 address', { aaaa: ['2001:db8::1'] }, false],
    ['SERVFAIL for MX', { mx: 'ESERVFAIL' }, false],
    ['timeout for MX', { mx: 'ETIMEOUT' }, false],
    ['no DNS server', { mx: 'ECONNREFUSED' }, false],
    ['no MX, addresses unclear', { a: 'ESERVFAIL' }, false],
  ])('%s: refused = %p', async (_name, zone, refused) => {
    const { service } = setup(zone ? { 'verein.test': zone } : {});
    expect(await service.refuses('a@Verein.test')).toBe(refused);
  });

  it('accepts when the name server never answers', async () => {
    jest.useFakeTimers();
    const { service, resolveMx } = setup({});
    resolveMx.mockImplementation(() => new Promise(() => undefined));
    const result = service.refuses('a@verein.test');
    await jest.advanceTimersByTimeAsync(2500);
    expect(await result).toBe(false);
  });

  it('asks once per domain, but not after an unclear answer', async () => {
    const { service, resolveMx } = setup({
      'ok.test': { mx: ['mx.ok.test'] },
      'null.test': { mx: [''] },
      'broken.test': { mx: 'ESERVFAIL' },
    });
    for (const domain of ['ok.test', 'null.test', 'broken.test']) {
      await service.refuses(`a@${domain}`);
      await service.refuses(`b@${domain}`);
    }
    expect(resolveMx.mock.calls.map(([name]) => name)).toEqual([
      'ok.test.',
      'null.test.',
      'broken.test.',
      'broken.test.',
    ]);
  });

  it('checks nothing when switched off or exempt', async () => {
    const off = setup({}, { checkMailDomain: false });
    expect(await off.service.refuses('a@gone.test')).toBe(false);
    const exempt = setup({}, { mailDomainExempt: ['example.com'] });
    expect(await exempt.service.refuses('a@Example.com')).toBe(false);
    expect(await exempt.service.refuses('a@sub.example.com')).toBe(true);
    expect(off.resolveMx).not.toHaveBeenCalled();
  });

  it('looks up international domains by their ASCII name', async () => {
    const { service, resolveMx } = setup({});
    await service.refuses('a@müller.test');
    expect(resolveMx).toHaveBeenCalledWith('xn--mller-kva.test.');
  });
});
