import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import type { RegisterDto } from './dto';

jest.mock('uuid', () => ({
  v4: () => jest.requireActual<typeof import('crypto')>('crypto').randomUUID(),
}));

/*
 * Automatische Registrierungen: Lockfeld (gleiche Antwort, nichts passiert),
 * zu schnelles Absenden und Domains ohne Mailempfang (sichtbare Ablehnung).
 * Alles vor dem Blick in die Konten.
 */
const input = {
  email: 'helga@verein.example',
  firstName: 'Helga',
  lastName: 'Beispiel',
  organizationName: 'Musikverein Beispiel',
  country: 'DE',
  acceptTerms: true,
  confirmBusiness: true,
};

function setup(o: { domainRefused?: boolean; selfHosted?: boolean } = {}) {
  const findOne = jest.fn(() => Promise.resolve({ id: 'u1', isActive: false }));
  const createQueryRunner = jest.fn();
  const refuses = jest.fn(() => Promise.resolve(o.domainRefused ?? false));
  const none = undefined as never;
  const service = new AuthService(
    { findOne } as never,
    none,
    none,
    none,
    none,
    none,
    none,
    new ConfigService({}),
    { createQueryRunner } as never,
    none,
    none,
    none,
    none,
    { isSelfHosted: o.selfHosted ?? false } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    { refuses } as never,
  );
  const controller = new AuthController(service, none, none, none, none, none);
  const register = (extra: Partial<RegisterDto> = {}) =>
    controller.register(
      { ...input, ...extra } as RegisterDto,
      { headers: {}, ip: '203.0.113.9', get: () => undefined } as never,
    );
  return { register, findOne, createQueryRunner, refuses };
}

describe('Registration protection', () => {
  let log: jest.SpyInstance;
  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });
  afterEach(() => log.mockRestore());

  it.each([undefined, 'Sicher123'])(
    'answers a filled hidden field like a real registration (password: %s)',
    async (password) => {
      const real = setup();
      const bot = setup();
      const started = Date.now();
      const [expected, actual] = await Promise.all([
        real.register({ password, remark: '  ', formFillMs: 24000 }),
        bot.register({ password, remark: 'https://spam.example' }),
      ]);
      expect(actual).toEqual(expected);
      expect(Date.now() - started).toBeGreaterThanOrEqual(995);
      expect(real.findOne).toHaveBeenCalled();
      for (const mock of [bot.findOne, bot.createQueryRunner, bot.refuses]) {
        expect(mock).not.toHaveBeenCalled();
      }
    },
  );

  it('logs a hit without personal data', async () => {
    await setup().register({ remark: 'https://spam.example' });
    const lines = JSON.stringify(log.mock.calls);
    expect(lines).toContain('hidden field');
    expect(lines).not.toMatch(/helga|verein|Beispiel|spam|203\.0/i);
  });

  it('refuses a form sent within two seconds so a person can retry', async () => {
    const s = setup();
    await expect(s.register({ formFillMs: 1999 })).rejects.toMatchObject({
      status: 400,
      response: { reason: 'REGISTRATION_TOO_FAST' },
    });
    expect(s.findOne).not.toHaveBeenCalled();
    await expect(s.register({ formFillMs: 2000 })).resolves.toBeDefined();
    // Aeltere Oberflaechen schicken die Zeit nicht mit.
    await expect(s.register()).resolves.toBeDefined();
  });

  it('refuses a domain without mail before looking for an account', async () => {
    const s = setup({ domainRefused: true });
    await expect(s.register()).rejects.toMatchObject({
      status: 400,
      response: {
        reason: 'EMAIL_DOMAIN_WITHOUT_MAIL',
        details: [expect.objectContaining({ field: 'email' })],
      },
    });
    expect(s.refuses).toHaveBeenCalledWith(input.email);
    expect(s.findOne).not.toHaveBeenCalled();
    expect(s.createQueryRunner).not.toHaveBeenCalled();
  });
});
