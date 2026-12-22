import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'crypto';
import * as path from 'path';
import { DataSource } from 'typeorm';

import type { CronLockService } from '../../common/redis/cron-lock.service';
import { legalConfigFromEnv } from '../../config/legal.config';
import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import {
  LoginMagicLink,
  Organization,
  RetentionRun,
  User,
  UserOrganization,
} from '../../database/entities';
import { AdminService } from '../admin/admin.service';
import { AuthService } from '../auth/auth.service';
import type { EmailService } from '../email/email.service';
import { rowsOf } from '../tse/tse-sql.util';
import { UnconfirmedAccountsJob } from './jobs/unconfirmed-accounts.job';
import { loadRetentionConfig } from './retention.config';
import { RetentionNoticeService } from './retention-notice.service';
import { RetentionService } from './retention.service';

jest.mock('uuid', () => ({
  v4: () => jest.requireActual<typeof import('crypto')>('crypto').randomUUID(),
}));

/**
 * Loeschlauf fuer nie bestaetigte Konten gegen ein echtes Postgres
 * (TEST_RETENTION_DATABASE_URL, Name endet auf `_test` oder `_scratch`).
 */
const TEST_DB = process.env.TEST_RETENTION_DATABASE_URL;
const describeWithDb = TEST_DB ? describe : describe.skip;

type Row = Record<string, string>;
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-23T02:30:00Z');
const day = (offset: number) => new Date(NOW.getTime() + offset * DAY);
const hash = (token: string) =>
  createHash('sha256').update(token).digest('hex');

describeWithDb('Unconfirmed accounts against Postgres', () => {
  let ds: DataSource;
  const sent: { to: string; subject: string; text: string }[] = [];
  const failFor = new Set<string>();
  const users: string[] = [];
  const orgs: string[] = [];
  const suiteStart = new Date();

  const sql = async (text: string, params: unknown[] = []): Promise<Row[]> =>
    rowsOf<Row>(await ds.query(text, params));
  const exists = async (table: string, id: string) =>
    (await sql(`SELECT 1 AS x FROM ${table} WHERE id = $1`, [id])).length === 1;
  const notice = async (userId: string) =>
    (
      await sql(`SELECT * FROM retention_notices WHERE subject_id = $1`, [
        userId,
      ])
    )[0];

  /** Eine API-Instanz mit eigenem Lauf. */
  function instance(canSend = true): RetentionService {
    const email = {
      appUrl: 'https://app.example.test',
      canSend,
      sendEmail: async (o: { to: string; subject: string; text: string }) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (failFor.has(o.to)) return false;
        sent.push(o);
        return true;
      },
    } as unknown as EmailService;
    return new RetentionService(
      ds,
      ds.getRepository(RetentionRun),
      loadRetentionConfig({ RETENTION_DRY_RUN: 'false' }),
      [new UnconfirmedAccountsJob(new RetentionNoticeService(email))],
      {} as CronLockService,
    );
  }
  async function run(
    now: Date,
    o: { dryRun?: boolean; service?: RetentionService } = {},
  ): Promise<Record<string, number>> {
    const [result] = await (o.service ?? instance()).runAll(
      { trigger: 'manual', dryRun: o.dryRun ?? false, now },
      ['unconfirmed_accounts'],
    );
    expect(result.error).toBeNull();
    return result.counts;
  }

  /** Registrierung wie in AuthService.createRegisteredAccount. */
  async function signup(
    createdAt: Date,
    o: { withOrg?: boolean; locale?: string } = {},
  ) {
    const userId = randomUUID();
    const email = `neu-${userId}@example.test`;
    users.push(userId);
    await sql(
      `INSERT INTO users (id, email, first_name, last_name, password_hash, created_at,
                          email_verification_token, email_verification_expires_at, preferences)
       VALUES ($1, $2, 'Nina', 'Neu', 'hash', $3, $4, $3, $5)`,
      [
        userId,
        email,
        createdAt,
        hash(`first-${userId}`),
        JSON.stringify({ locale: o.locale ?? 'de' }),
      ],
    );
    let orgId = '';
    if (o.withOrg !== false) {
      orgId = randomUUID();
      orgs.push(orgId);
      await sql(
        `INSERT INTO organizations (id, name, slug, support_pin, country, created_at)
         VALUES ($1, 'TSV Neu', $2, '123456', 'DE', $3)`,
        [orgId, `neu-${orgId}`, createdAt],
      );
      await sql(
        `INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, 'admin')`,
        [userId, orgId],
      );
      await sql(
        `INSERT INTO organization_cash_policy_changes (organization_id, kind, to_value, changed_by_user_id)
         VALUES ($1, 'country', 'DE', $2)`,
        [orgId, userId],
      );
    }
    await sql(
      `INSERT INTO legal_acceptances (user_id, user_email, organization_id, document, version, context)
       VALUES ($1, $2, $3, 'agb', '2026-12-18', 'registration')`,
      [userId, email, orgId || null],
    );
    await sql(
      `INSERT INTO newsletter_topic_consents (user_id, topic, opted_in_at) VALUES ($1, 'releases', now())`,
      [userId],
    );
    return { userId, orgId, email };
  }

  /** Erinnerung an Tag 0 verschickt, Konto am Tag davor angelegt. */
  async function reminded(o: Parameters<typeof signup>[1] = {}) {
    const account = await signup(day(-1.1), o);
    await run(day(0));
    return account;
  }

  const auth = () => {
    const service = Object.create(AuthService.prototype) as AuthService;
    Object.assign(service, {
      logger: { log: () => undefined },
      userRepository: ds.getRepository(User),
      loginMagicLinkRepository: ds.getRepository(LoginMagicLink),
    });
    return service;
  };

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const name = new URL(TEST_DB!).pathname.replace(/^\//, '');
    if (!/_(test|scratch)$/.test(name))
      throw new Error(`Database "${name}" does not end in _test/_scratch`);
    ds = await new DataSource({
      invalidWhereValuesBehavior: INVALID_WHERE_VALUES_BEHAVIOR,
      type: 'postgres',
      url: TEST_DB,
      entities: [path.join(__dirname, '../../database/entities/*.entity.ts')],
      migrations: [path.join(__dirname, '../../database/migrations/*.ts')],
      migrationsRun: true,
      logging: false,
    }).initialize();
  }, 120_000);

  /** Jeder Lauf sieht alle Konten, deshalb nach jedem Test aufraeumen. */
  afterEach(async () => {
    sent.length = 0;
    failFor.clear();
    await sql(
      `DELETE FROM cash_registers WHERE organization_id = ANY($1::uuid[])`,
      [orgs],
    );
    await sql(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [orgs]);
    await sql(
      `DELETE FROM retention_notices WHERE subject_id = ANY($1::uuid[])`,
      [users],
    );
    await sql(
      `DELETE FROM legal_acceptances WHERE user_email LIKE 'neu-%@example.test'`,
    );
    await sql(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [users]);
    users.length = 0;
    orgs.length = 0;
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    await sql(`DELETE FROM retention_runs WHERE created_at >= $1`, [
      suiteStart,
    ]);
    await ds.destroy();
  });

  // -------------------------------------------------------------- Erinnerung

  it('reminds once, about a day after the signup, with a working link and the date', async () => {
    const fresh = await signup(day(-0.5));
    const { userId, email } = await signup(day(-1.1));

    expect(await run(day(0))).toEqual({ remindersSent: 1 });
    expect(sent.map((m) => m.to)).toEqual([email]);
    // 7 Tage nach der Registrierung waere frueher als 6 Tage nach der Mail.
    expect(sent[0].text).toContain('ab dem 29. Dezember 2026');
    expect(await notice(fresh.userId)).toBeUndefined();

    expect(await run(day(0.4))).toEqual({ noticesWaiting: 1 });
    const token = /verify-email\?token=(\w+)/.exec(sent[0].text)![1];
    await auth().verifyEmail(token);
    expect(await run(day(9))).toEqual({
      noticesCancelledActivity: 1,
      remindersSent: 1,
    });
    expect(sent.map((m) => m.to)).toEqual([email, fresh.email]);
    expect(await exists('users', userId)).toBe(true);
  });

  it('writes in English for an English account', async () => {
    await reminded({ locale: 'en' });
    expect(sent[0].subject).toBe('Please confirm your OpenEOS account');
    expect(sent[0].text).toContain('/en/verify-email?token=');
    expect(sent[0].text).toContain('29 December 2026');
  });

  it('sends one mail with two instances running in parallel', async () => {
    const accounts = await Promise.all([1, 2, 3].map(() => signup(day(-30))));
    const counts = await Promise.all([run(day(0)), run(day(0)), run(day(0))]);
    expect(sent.map((m) => m.to).sort()).toEqual(
      accounts.map((a) => a.email).sort(),
    );
    expect(counts.reduce((sum, c) => sum + (c.remindersSent ?? 0), 0)).toBe(3);
  });

  it('tries again when the mail server refuses, and deletes nothing meanwhile', async () => {
    const { userId, email } = await signup(day(-30));
    failFor.add(email);
    expect(await run(day(0))).toEqual({ remindersFailed: 1 });
    expect(await run(day(10))).toEqual({ remindersFailed: 1 });
    expect(await exists('users', userId)).toBe(true);
    failFor.clear();
    expect(await run(day(11))).toEqual({ remindersSent: 1 });
    expect(await run(day(16.9))).toEqual({ noticesWaiting: 1 });
    expect(await exists('users', userId)).toBe(true);
  });

  it('never deletes when it is unclear whether the reminder went out', async () => {
    const { userId } = await signup(day(-30));
    await sql(
      `INSERT INTO retention_notices (subject_type, subject_id, kind, sent_at, due_at)
       VALUES ('user', $1, 'unconfirmed_account', $2, $2)`,
      [userId, day(-20)],
    );
    expect(await run(day(0))).toEqual({ remindersUnclear: 1 });
    expect(sent).toEqual([]);
    expect(await exists('users', userId)).toBe(true);
  });

  it('does nothing without a working mail server and changes nothing in a dry run', async () => {
    const { userId } = await signup(day(-30));
    expect(await run(day(0), { service: instance(false) })).toEqual({
      skippedMailDisabled: 1,
    });
    expect(await run(day(0), { dryRun: true })).toEqual({ remindersDue: 1 });
    expect(sent).toEqual([]);
    expect(await notice(userId)).toBeUndefined();

    await run(day(0));
    expect(await run(day(7), { dryRun: true })).toEqual({
      accountsDeleted: 1,
      organizationsDeleted: 1,
    });
    expect(await exists('users', userId)).toBe(true);
  });

  // --------------------------------------------------------------- Loeschung

  it('gives an old account the full time after the reminder, then deletes it with its organization', async () => {
    const { userId, orgId, email } = await signup(day(-60));
    const website = `neu-website-${userId}@example.test`;
    await sql(
      `INSERT INTO newsletter_subscribers (email, locale, status) VALUES ($1, 'de', 'pending')`,
      [website],
    );
    // Einladung einer anderen Organisation an dieselbe Adresse.
    const host = await signup(day(-0.1));
    await sql(
      `INSERT INTO invitations (organization_id, email, role, token, expires_at, invited_by_user_id)
       VALUES ($1, $2, 'member', $3, $4, $5)`,
      [host.orgId, email, randomUUID(), day(30), host.userId],
    );

    expect(await run(day(0))).toEqual({ remindersSent: 1 });
    expect(await exists('users', userId)).toBe(true);
    await sql(`UPDATE users SET created_at = $2 WHERE id = $1`, [
      host.userId,
      day(6),
    ]);
    expect(await run(day(5.99))).toEqual({ noticesWaiting: 1 });
    expect(await run(day(6.5))).toEqual({
      accountsDeleted: 1,
      organizationsDeleted: 1,
    });
    expect(await exists('users', userId)).toBe(false);
    expect(await exists('organizations', orgId)).toBe(false);
    expect((await notice(userId)).executed_at).not.toBeNull();
    expect(
      await sql(`SELECT 1 AS x FROM legal_acceptances WHERE user_email = $1`, [
        email,
      ]),
    ).toEqual([]);

    // Fremde Einladung, fremdes Konto und Website-Newsletter bleiben.
    expect(
      (await sql(`SELECT 1 AS x FROM invitations WHERE email = $1`, [email]))
        .length,
    ).toBe(1);
    expect(
      (
        await sql(
          `SELECT 1 AS x FROM newsletter_subscribers WHERE email = $1`,
          [website],
        )
      ).length,
    ).toBe(1);
    await sql(`DELETE FROM newsletter_subscribers WHERE email = $1`, [website]);
    expect(await exists('organizations', host.orgId)).toBe(true);
  });

  /* Legt die Registrierung einmal etwas in einer weiteren Tabelle an, gilt
     das Konto als genutzt und bliebe fuer immer: dann SIGNUP_TABLES ergaenzen. */
  it('deletes what a real registration creates', async () => {
    const id = randomUUID();
    const none = undefined as never;
    const mail = () => Promise.resolve(true);
    const service = new AuthService(
      ds.getRepository(User),
      ds.getRepository(Organization),
      ds.getRepository(UserOrganization),
      none,
      none,
      ds.getRepository(LoginMagicLink),
      none,
      new ConfigService({}),
      ds,
      { sendLoginMagicLinkEmail: mail } as never,
      { resolveNotificationTarget: () => Promise.resolve(null) } as never,
      none,
      none,
      { isSelfHosted: false } as never,
      {
        config: legalConfigFromEnv({}, false),
        sendRegistrationEmail: mail,
      } as never,
    );
    await service.register({
      email: `neu-${id}@example.test`,
      firstName: 'Nina',
      lastName: 'Neu',
      organizationName: `TSV ${id}`,
      country: 'DE',
      newsletterTopics: ['releases'],
      acceptTerms: true,
      confirmBusiness: true,
    });
    const [account] = await sql(
      `SELECT u.id, uo.organization_id FROM users u
         JOIN user_organizations uo ON uo.user_id = u.id WHERE u.email = $1`,
      [`neu-${id}@example.test`],
    );
    users.push(account.id);
    orgs.push(account.organization_id);
    await sql(`UPDATE users SET created_at = $2 WHERE id = $1`, [
      account.id,
      day(-2),
    ]);
    expect(await run(day(0))).toEqual({ remindersSent: 1 });
    expect(await run(day(7))).toEqual({
      accountsDeleted: 1,
      organizationsDeleted: 1,
    });
  });

  it('deletes an account without an organization', async () => {
    const { userId } = await reminded({ withOrg: false });
    expect(await run(day(7))).toEqual({
      accountsDeleted: 1,
      organizationsDeleted: 0,
    });
    expect(await exists('users', userId)).toBe(false);
  });

  it.each<[string, string]>([
    ['confirmed', `email_verified_at = now()`],
    ['signed in', `last_login_at = now()`],
    ['super admin', `is_superadmin = true`],
    ['deactivated', `is_active = false`],
    [
      'created by an admin (never had a link)',
      `email_verification_token = NULL`,
    ],
  ])('leaves an account alone: %s', async (_name, change) => {
    const before = await signup(day(-30));
    await sql(`UPDATE users SET ${change} WHERE id = $1`, [before.userId]);
    expect(await run(day(0))).toEqual({});

    const after = await reminded();
    await sql(`UPDATE users SET ${change} WHERE id = $1`, [after.userId]);
    expect(await run(day(30))).toEqual({ noticesCancelledActivity: 1 });
    expect(await exists('users', before.userId)).toBe(true);
    expect(await exists('users', after.userId)).toBe(true);
  });

  type Account = { userId: string; orgId: string };
  it.each<[string, string, (a: Account) => Promise<unknown>]>([
    [
      'another member',
      'skippedOrganizationInUse',
      async ({ orgId }) => {
        const other = await signup(day(6), { withOrg: false });
        await sql(
          `INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, 'member')`,
          [other.userId, orgId],
        );
      },
    ],
    [
      'an event',
      'skippedOrganizationInUse',
      ({ orgId }) =>
        sql(`INSERT INTO events (organization_id, name) VALUES ($1, 'Fest')`, [
          orgId,
        ]),
    ],
    [
      'a cash register (RESTRICT)',
      'skippedOrganizationInUse',
      ({ orgId }) =>
        sql(
          `INSERT INTO cash_registers (organization_id, client_id) VALUES ($1, $2)`,
          [orgId, randomUUID().slice(0, 20)],
        ),
    ],
    [
      'a pending invitation',
      'skippedOrganizationInUse',
      ({ orgId, userId }) =>
        sql(
          `INSERT INTO invitations (organization_id, email, role, token, expires_at, invited_by_user_id) VALUES ($1, 'x@example.test', 'member', $2, now(), $3)`,
          [orgId, randomUUID(), userId],
        ),
    ],
    [
      'a waiter',
      'skippedOrganizationInUse',
      ({ orgId }) =>
        sql(`INSERT INTO waiters (organization_id, name) VALUES ($1, 'Kim')`, [
          orgId,
        ]),
    ],
    [
      'a shift plan',
      'skippedOrganizationInUse',
      ({ orgId }) =>
        sql(
          `INSERT INTO shift_plans (organization_id, name, public_slug) VALUES ($1, 'Helfer', $2)`,
          [orgId, randomUUID().slice(0, 20)],
        ),
    ],
    [
      'a support message',
      'skippedOrganizationInUse',
      ({ orgId }) =>
        sql(
          `INSERT INTO support_messages (organization_id, direction, body) VALUES ($1, 'user', 'Hallo')`,
          [orgId],
        ),
    ],
    [
      'a Stripe customer',
      'skippedOrganizationInUse',
      ({ orgId }) =>
        sql(
          `UPDATE organizations SET stripe_customer_id = 'cus_1' WHERE id = $1`,
          [orgId],
        ),
    ],
    [
      'an open session',
      'skippedAccountInUse',
      ({ userId }) =>
        sql(
          `INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now())`,
          [userId, randomUUID()],
        ),
    ],
  ])('keeps account and organization with %s', async (_name, key, add) => {
    const account = await reminded();
    await add(account);
    expect(await run(day(7))).toMatchObject({ [key]: 1 });
    expect(await exists('users', account.userId)).toBe(true);
    expect(await exists('organizations', account.orgId)).toBe(true);
  });

  it('one kept account does not hold up the others', async () => {
    const used = await signup(day(-1.2));
    const empty = await signup(day(-1.1));
    await run(day(0));
    await sql(
      `INSERT INTO events (organization_id, name) VALUES ($1, 'Fest')`,
      [used.orgId],
    );
    expect(await run(day(7))).toEqual({
      skippedOrganizationInUse: 1,
      accountsDeleted: 1,
      organizationsDeleted: 1,
    });
    expect(await exists('users', empty.userId)).toBe(false);
  });

  // ---------------------------------------------------------------- Wettlauf

  it('a confirmation in progress wins over the deletion', async () => {
    const { userId } = await reminded();
    const confirming = ds.createQueryRunner();
    await confirming.startTransaction();
    await confirming.query(
      `UPDATE users SET email_verified_at = now() WHERE id = $1`,
      [userId],
    );
    expect(await run(day(7))).toEqual({ skippedInUse: 1 });
    await confirming.commitTransaction();
    await confirming.release();
    expect(await run(day(7))).toEqual({ noticesCancelledActivity: 1 });
    expect(await exists('users', userId)).toBe(true);
  });

  it('a confirmation or login link after the deletion does not bring the account back', async () => {
    const { userId } = await reminded();
    const token = /verify-email\?token=(\w+)/.exec(sent[0].text)![1];
    await sql(
      `INSERT INTO login_magic_links (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
      [userId, hash('login'), new Date(Date.now() + DAY)],
    );
    // Die Loeschung haelt die Zeile, waehrend beide Links aufgerufen werden.
    const deleting = ds.createQueryRunner();
    await deleting.startTransaction();
    await deleting.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [
      userId,
    ]);
    const attempts = Promise.allSettled([
      auth().verifyEmail(token),
      auth().consumeLoginMagicLink('login'),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await deleting.query(`DELETE FROM users WHERE id = $1`, [userId]);
    await deleting.commitTransaction();
    await deleting.release();
    expect((await attempts).map((a) => a.status)).toEqual([
      'rejected',
      'rejected',
    ]);
    expect(await exists('users', userId)).toBe(false);
  });

  // ------------------------------------------------------------- Super-Admin

  it('admin lists mark and filter unconfirmed accounts and organizations', async () => {
    const open = await signup(day(-1));
    const confirmed = await signup(day(-1));
    await sql(`UPDATE users SET email_verified_at = now() WHERE id = $1`, [
      confirmed.userId,
    ]);
    // Ein bestaetigtes Mitglied genuegt.
    const mixed = await signup(day(-1));
    await sql(
      `INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, 'member')`,
      [confirmed.userId, mixed.orgId],
    );
    const none = undefined as never;
    const admin = new AdminService(
      ds.getRepository(Organization),
      ds.getRepository(User),
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
    );
    const listOrgs = async (
      emailStatus?: 'all' | 'confirmed' | 'unconfirmed',
    ) =>
      new Map(
        (
          await admin.findAllOrganizations({
            search: 'TSV Neu',
            limit: 100,
            emailStatus,
          })
        ).data
          .filter((o) => orgs.includes(o.id))
          .map((o) => [o.id, o.emailUnconfirmed]),
      );
    expect(await listOrgs()).toEqual(
      new Map([
        [open.orgId, true],
        [confirmed.orgId, false],
        [mixed.orgId, false],
      ]),
    );
    expect([...(await listOrgs('unconfirmed')).keys()]).toEqual([open.orgId]);
    expect([...(await listOrgs('confirmed')).keys()].sort()).toEqual(
      [confirmed.orgId, mixed.orgId].sort(),
    );

    const listUsers = async (
      emailStatus: 'all' | 'confirmed' | 'unconfirmed',
    ) =>
      (
        await admin.findAllUsers({ search: 'neu-', limit: 100, emailStatus })
      ).data
        .map((u) => u.id)
        .filter((id) => users.includes(id))
        .sort();
    expect(await listUsers('unconfirmed')).toEqual(
      [open.userId, mixed.userId].sort(),
    );
    expect(await listUsers('confirmed')).toEqual([confirmed.userId]);
    expect(await listUsers('all')).toHaveLength(3);
  });
});
