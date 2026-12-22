import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { ThrottlerStorageService } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';

import { TargetLimitService } from '../../common/rate-limit/target-limit.service';
import { EmailService } from '../email/email.service';
import { AuthService } from './auth.service';
import {
  ATTEMPTS_PER_ROUND,
  LoginBackoffService,
} from './login-backoff.service';
import {
  LOGIN_FAILURE_MIN_DURATION_MS,
  LocalStrategy,
} from './strategies/local.strategy';

jest.mock('uuid', () => ({
  v4: () => jest.requireActual<typeof import('crypto')>('crypto').randomUUID(),
}));
jest.mock('bcrypt', () => {
  const actual = jest.requireActual<typeof import('bcrypt')>('bcrypt');
  return {
    ...actual,
    compare: jest.fn((data: string, hash: string) =>
      actual.compare(data, hash),
    ),
  };
});

/*
 * Jede fehlgeschlagene Anmeldung sieht gleich aus: gleiche Antwort, gleiche
 * Mindestdauer, genau ein Passwort-Vergleich.
 */
const PASSWORD = 'Richtig-geheim1';
const passwordHash = bcrypt.hashSync(PASSWORD, 4);
const compare = bcrypt.compare as unknown as jest.Mock;

const base = {
  id: 'u1',
  email: 'helga@example.org',
  firstName: 'Helga',
  isActive: true,
  passwordHash: passwordHash as string | null,
  emailVerifiedAt: new Date() as Date | null,
  failedLoginAttempts: 0,
  lockedUntil: null as Date | null,
};

function setup(user: typeof base | null) {
  const storage = new ThrottlerStorageService();
  const values = new Map<string, unknown>();
  const backoff = new LoginBackoffService({
    get: jest.fn((key: string) => Promise.resolve(values.get(key))),
    set: jest.fn((key: string, value: unknown) =>
      Promise.resolve(values.set(key, value)),
    ),
    del: jest.fn((key: string) => Promise.resolve(values.delete(key))),
  } as never);
  const email = new EmailService(new ConfigService({}));
  const sendEmail = jest.spyOn(email, 'sendEmail').mockResolvedValue(true);
  const none = undefined as never;
  const service = new AuthService(
    {
      findOne: jest.fn(() => Promise.resolve(user)),
      save: jest.fn((u: unknown) => Promise.resolve(u)),
      update: jest.fn(() => Promise.resolve({ affected: 1 })),
    } as never,
    none,
    none,
    none,
    none,
    none,
    none,
    new ConfigService({ APP_URL: 'https://app.example' }),
    none,
    email,
    none,
    none,
    none,
    { isSelfHosted: false } as never,
    undefined,
    new TargetLimitService(storage),
    backoff,
  );
  storage.onApplicationShutdown();
  return { strategy: new LocalStrategy(service), service, backoff, sendEmail };
}

const IP = '203.0.113.1';
type Setup = ReturnType<typeof setup>;
const soon = () => new Date(Date.now() + 60_000);
const cases: [
  string,
  Partial<typeof base> | null,
  string,
  ((s: Setup) => Promise<unknown>)?,
][] = [
  ['unknown address', null, PASSWORD],
  ['wrong password', {}, 'falsch'],
  ['account without password', { passwordHash: null }, PASSWORD],
  ['deactivated account', { isActive: false }, PASSWORD],
  ['deactivated account, wrong password', { isActive: false }, 'falsch'],
  ['unconfirmed account, wrong password', { emailVerifiedAt: null }, 'falsch'],
  ['unconfirmed account, right password', { emailVerifiedAt: null }, PASSWORD],
  ['locked account, wrong password', { lockedUntil: soon() }, 'falsch'],
  ['locked account, right password', { lockedUntil: soon() }, PASSWORD],
  [
    'address in backoff, right password',
    {},
    PASSWORD,
    async (s) => {
      for (let i = 0; i < ATTEMPTS_PER_ROUND; i++) {
        await s.backoff.recordFailure('u1', IP);
      }
    },
  ],
];

describe('failed password logins', () => {
  // Als Objekte: Fehlt der vierte Wert, uebergibt Jest dort sonst `done`.
  it.each(
    cases.map(([name, user, password, prepare]) => ({
      name,
      user,
      password,
      prepare,
    })),
  )('look the same: $name', async ({ user, password, prepare }) => {
    const s = setup(user && { ...base, ...user });
    await prepare?.(s);
    compare.mockClear();
    const start = performance.now();
    const error = await s.strategy
      .validate({ ip: IP }, 'helga@example.org', password)
      .catch((e: unknown) => e);
    // Timer duerfen minimal zu frueh feuern.
    expect(performance.now() - start).toBeGreaterThan(
      LOGIN_FAILURE_MIN_DURATION_MS - 5,
    );
    expect(error).toBeInstanceOf(UnauthorizedException);
    expect((error as UnauthorizedException).getStatus()).toBe(401);
    expect((error as UnauthorizedException).getResponse()).toEqual({
      code: 'INVALID_CREDENTIALS',
      message:
        'Anmeldung nicht möglich. Prüfe E-Mail und Passwort oder lass dir einen Anmeldelink schicken.',
    });
    expect(compare).toHaveBeenCalledTimes(1);
  });

  it('compares against a hash of the same cost without an account', async () => {
    const s = setup(null);
    compare.mockClear();
    await s.service.validateUser('niemand@example.org', PASSWORD, IP);
    const [, hash] = compare.mock.calls[0] as [string, string];
    expect(bcrypt.getRounds(hash)).toBe(12);
  });

  it('sends the confirmation again only for the right password, at most three times', async () => {
    const s = setup({ ...base, emailVerifiedAt: null });
    await s.service.validateUser(base.email, 'falsch', IP);
    for (let i = 0; i < 5; i++) {
      await s.service.validateUser(base.email, PASSWORD, IP);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(s.sendEmail).toHaveBeenCalledTimes(3);
    expect(s.sendEmail.mock.calls[0][0].html).toContain('/verify-email?token=');
  });

  it('does not wait for the lock notice, which explains the lock and the login link', async () => {
    const s = setup({ ...base });
    s.sendEmail.mockReturnValue(new Promise(() => undefined));
    for (let i = 0; i < ATTEMPTS_PER_ROUND; i++) {
      await s.service.validateUser(base.email, 'falsch', IP);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(s.sendEmail).toHaveBeenCalledTimes(1);
    const html = s.sendEmail.mock.calls[0][0].html;
    expect(html).toContain('pausiert deshalb für 15 Minuten');
    expect(html).toContain('auch das richtige Passwort');
    expect(html).toContain('Anmeldelink senden');
  });
});
