import { ConfigService } from '@nestjs/config';
import { ThrottlerStorageService } from '@nestjs/throttler';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { TargetLimitService } from '../../common/rate-limit/target-limit.service';
import { EmailService } from '../email/email.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto';

jest.mock('uuid', () => ({
  v4: () => jest.requireActual<typeof import('crypto')>('crypto').randomUUID(),
}));

/*
 * Registrierung mit einer Adresse, zu der es schon ein Konto gibt: gleiche
 * Antwort wie bei einer neuen Adresse, Konto unveraendert, Hinweis per Mail.
 */
const existing = {
  id: 'u1',
  email: 'helga@example.org',
  firstName: 'Helga',
  passwordHash: 'old-hash',
  isActive: true,
  emailVerifiedAt: new Date(0),
  deletedAt: null,
  preferences: { locale: 'de' },
};

const input = {
  email: 'Helga@Example.org',
  firstName: 'Fremder-Vorname',
  lastName: 'Fremder-Nachname',
  organizationName: 'Fremder-Verein',
  country: 'DE',
  acceptTerms: true,
  confirmBusiness: true,
};
const PASSWORD = 'Sicher123';

function setup(accounts: Record<string, unknown>[] = []) {
  const storage = new ThrottlerStorageService();
  const identity = <T>(data: T) => data;
  /** Fehler beim Speichern des Benutzers (Rennen um die Adresse). */
  const race: { error?: Error; winner?: Record<string, unknown> } = {};
  const created: Record<string, unknown>[] = [];
  const userRepository = {
    findOne: jest.fn(({ where }: { where: { email: string } }) =>
      Promise.resolve(accounts.find((a) => a.email === where.email) ?? null),
    ),
    create: jest.fn(identity),
    save: jest.fn(),
    update: jest.fn(),
  };
  const organizationRepository = {
    findOne: jest.fn(() => Promise.resolve(null)),
    create: jest.fn(identity),
  };
  const magicLinks = {
    update: jest.fn(() => Promise.resolve({})),
    create: jest.fn(identity),
    save: jest.fn(identity),
  };
  const queryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {
      save: jest.fn((entity: Record<string, unknown>) => {
        if (race.error) {
          if (race.winner) accounts.push(race.winner);
          return Promise.reject(race.error);
        }
        created.push(entity);
        return Promise.resolve(entity);
      }),
      query: jest.fn(() => Promise.resolve([])),
      insert: jest.fn(() => Promise.resolve({})),
    },
  };
  const createQueryRunner = jest.fn(() => queryRunner);
  const emailService = new EmailService(new ConfigService({}));
  const sendEmail = jest
    .spyOn(emailService, 'sendEmail')
    .mockResolvedValue(true);
  const none = undefined as never;
  const promo = {
    remember: jest.fn(() => Promise.resolve()),
    redeemPending: jest.fn(() => Promise.resolve(null)),
  };
  const service = new AuthService(
    userRepository as never,
    organizationRepository as never,
    { create: jest.fn(identity) } as never,
    none,
    none,
    magicLinks as never,
    none,
    new ConfigService({ APP_URL: 'https://app.example' }),
    { createQueryRunner } as never,
    emailService,
    { resolveNotificationTarget: () => Promise.resolve(null) } as never,
    none,
    none,
    { isSelfHosted: false } as never,
    undefined,
    new TargetLimitService(storage),
    undefined,
    promo as never,
  );
  const controller = new AuthController(service, none, none, none, none, none);
  const register = (extra: Partial<RegisterDto> = {}) =>
    controller.register(
      { ...input, ...extra } as RegisterDto,
      { headers: {}, ip: '203.0.113.9', get: () => undefined } as never,
    );
  return {
    register,
    race,
    created,
    storage,
    sendEmail,
    userRepository,
    magicLinks,
    createQueryRunner,
    queryRunner,
    promo,
  };
}

describe('AuthService.register with an existing address', () => {
  let storages: ThrottlerStorageService[] = [];
  const start = (accounts?: Record<string, unknown>[]) => {
    const s = setup(accounts);
    storages.push(s.storage);
    return s;
  };
  afterEach(() => {
    storages.forEach((s) => s.onApplicationShutdown());
    storages = [];
  });

  it.each([
    ['with password', PASSWORD, 'bestätige deine E-Mail-Adresse'],
    ['without password', undefined, 'Anmeldelink'],
  ])(
    'answers like a new registration (%s)',
    async (_name, password, message) => {
      const fresh = start();
      const taken = start([{ ...existing }]);
      const [a, b] = await Promise.all([
        fresh.register({ password }),
        taken.register({ password }),
      ]);
      expect(b).toEqual(a);
      expect(Object.keys(b).sort()).toEqual([
        'magicLinkSent',
        'message',
        'requiresEmailVerification',
      ]);
      expect(b.message).toContain(message);
      expect(fresh.created.length).toBeGreaterThan(0);
      expect(taken.created).toEqual([]);
    },
  );

  it.each([
    ['verified', {}],
    ['unverified', { emailVerifiedAt: null }],
  ])('leaves a %s account alone and sends the notice', async (_n, extra) => {
    const account = { ...existing, ...extra };
    const before = { ...account };
    const s = start([account]);
    await s.register({ password: PASSWORD });

    expect(account).toEqual(before);
    expect(s.createQueryRunner).not.toHaveBeenCalled();
    expect(s.userRepository.save).not.toHaveBeenCalled();
    expect(s.userRepository.update).not.toHaveBeenCalled();
    expect(s.magicLinks.save).not.toHaveBeenCalled();

    expect(s.sendEmail).toHaveBeenCalledTimes(1);
    const mail = s.sendEmail.mock.calls[0][0];
    expect(mail.to).toBe('helga@example.org');
    expect(mail.subject).toBe('Du hast schon ein OpenEOS-Konto');
    expect(mail.html).toContain('https://app.example/login');
    expect(mail.html).toContain('https://app.example/forgot-password');
    expect(mail.html).not.toContain('Fremder');
  });

  it('writes in the language of the account', async () => {
    const s = start([{ ...existing, preferences: { locale: 'en' } }]);
    await s.register();
    const mail = s.sendEmail.mock.calls[0][0];
    expect(mail.subject).toBe('You already have an OpenEOS account');
    expect(mail.html).toContain('https://app.example/en/login');
  });

  it('sends at most three notices per day, with the same answer', async () => {
    const s = start([{ ...existing }]);
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => s.register()),
    );
    expect(s.sendEmail).toHaveBeenCalledTimes(3);
    for (const answer of answers) expect(answer).toEqual(answers[0]);
  });

  it.each([
    ['deactivated', { isActive: false }],
    ['deleted', { deletedAt: new Date() }],
  ])('sends nothing to a %s account', async (_name, extra) => {
    const s = start([{ ...existing, ...extra }]);
    await expect(s.register()).resolves.toMatchObject({ magicLinkSent: true });
    expect(s.sendEmail).not.toHaveBeenCalled();
    expect(s.created).toEqual([]);
  });

  it('answers the same when a simultaneous registration wins', async () => {
    const s = start();
    s.race.error = Object.assign(new Error('duplicate'), { code: '23505' });
    s.race.winner = { ...existing };
    await expect(s.register({ password: PASSWORD })).resolves.toMatchObject({
      requiresEmailVerification: true,
      magicLinkSent: false,
    });
    expect(s.queryRunner.rollbackTransaction).toHaveBeenCalled();
    expect(s.queryRunner.release).toHaveBeenCalled();
    expect(s.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('still fails when another value is taken and no account exists', async () => {
    const s = start();
    s.race.error = Object.assign(new Error('duplicate slug'), {
      code: '23505',
    });
    await expect(s.register()).rejects.toThrow('duplicate slug');
  });

  it('does not wait for the mail and survives a failing one', async () => {
    const slow = start([{ ...existing }]);
    slow.sendEmail.mockReturnValue(new Promise(() => undefined));
    const broken = start();
    broken.sendEmail.mockRejectedValue(new Error('smtp down'));
    await expect(slow.register()).resolves.toBeDefined();
    await expect(
      broken.register({ password: PASSWORD }),
    ).resolves.toBeDefined();
  });

  it('keeps the slug of a long organization name within the column', async () => {
    const s = start();
    await s.register({ organizationName: 'Ü'.repeat(200) });
    const organization = s.created.find((e) => 'slug' in e);
    expect((organization?.slug as string).length).toBeLessThanOrEqual(90);
  });

  it('rejects control characters in names before any lookup', async () => {
    const errors = await validate(
      plainToInstance(RegisterDto, { ...input, firstName: 'He\u0000lga' }),
    );
    expect(errors.map((e) => e.property)).toEqual(['firstName']);
  });

  it('answers the same with a campaign code and keeps it for new accounts only', async () => {
    const fresh = start();
    const taken = start([{ ...existing }]);
    const promoCode = 'partner-2026';
    const [a, b, plain] = await Promise.all([
      fresh.register({ password: PASSWORD, promoCode }),
      taken.register({ password: PASSWORD, promoCode }),
      start().register({ password: PASSWORD }),
    ]);
    expect(b).toEqual(a);
    expect(plain).toEqual(a);
    expect(fresh.promo.remember).toHaveBeenCalledTimes(1);
    expect(fresh.promo.redeemPending).not.toHaveBeenCalled();
    expect(taken.promo.remember).not.toHaveBeenCalled();
  });

  it.each([['kurz'], ["x' OR 1=1"], [''], [42], [{ a: 1 }], [null]])(
    'ignores the unusable campaign code %p',
    async (promoCode) => {
      const dto = plainToInstance(
        RegisterDto,
        { ...input, promoCode },
        { enableImplicitConversion: true },
      );
      expect(
        await validate(dto, { whitelist: true, forbidNonWhitelisted: true }),
      ).toEqual([]);
      expect(dto.promoCode).toBeUndefined();
    },
  );
});
