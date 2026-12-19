import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import { randomUUID } from 'crypto';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { DataSource } from 'typeorm';

import { resetPrivateStorageCache } from '../../common/storage/private-storage';
import {
  Event,
  Organization,
  ProviderNoticeAcknowledgement,
  TaxNotificationMandate,
  TaxOfficeNotification,
  TseUnit,
  UserOrganization,
  type User,
} from '../../database/entities';
import {
  TAX_NOTIFICATION_MANDATE_VERSION,
  TaxNotificationMandateService,
} from '../legal/tax-notification-mandate.service';
import { KassenmeldungPluginError } from './kassenmeldung-plugin.client';
import { KassenmeldungReminderService } from './kassenmeldung-reminder.service';
import { TaxOfficeNotificationsService } from './tax-office-notifications.service';
import { FakeKassenmeldungProvider } from './testing/fake-kassenmeldung.provider';

/**
 * Kassenmeldung gegen ein echtes Postgres mit einem Fake-Plugin: Planung,
 * Sperren (Auftrag, Hinweise, Angaben), Uebermittlung mit Beleg in der
 * privaten Ablage, Wiederholung, endgueltige Fehler mit Alarm, Abmeldung.
 *
 *   TEST_TAX_OFFICE_NOTIFICATION_DATABASE_URL=postgres://openeos:openeos@127.0.0.1:5572/openeos_kassenmeldung_scratch \
 *     pnpm test -- tax-office-notifications.db
 *
 * Name muss auf `_test` oder `_scratch` enden.
 */
const TEST_DB = process.env.TEST_TAX_OFFICE_NOTIFICATION_DATABASE_URL;
const describeWithDb = TEST_DB ? describe : describe.skip;

describeWithDb('Kassenmeldung outbox (database)', () => {
  let ds: DataSource;
  let provider: FakeKassenmeldungProvider;
  let service: TaxOfficeNotificationsService;
  let mandates: TaxNotificationMandateService;
  let storageDir: string;
  const alerts: { subject: string }[] = [];
  const orgIds: string[] = [];
  const userIds: string[] = [];
  const checkRole = jest.fn(() => Promise.resolve());

  beforeAll(async () => {
    const name = new URL(TEST_DB!).pathname.replace(/^\//, '');
    if (!/_(test|scratch)$/.test(name)) {
      throw new Error(`Database "${name}" does not end in _test/_scratch`);
    }
    ds = new DataSource({
      invalidWhereValuesBehavior: INVALID_WHERE_VALUES_BEHAVIOR,
      type: 'postgres',
      url: TEST_DB,
      entities: [path.join(__dirname, '../../database/entities/*.entity.ts')],
      migrations: [path.join(__dirname, '../../database/migrations/*.ts')],
      migrationsRun: true,
      logging: false,
    });
    await ds.initialize();
    storageDir = mkdtempSync(path.join(tmpdir(), 'kassenmeldung-'));
    resetPrivateStorageCache();
  }, 180_000);

  beforeEach(() => {
    provider = new FakeKassenmeldungProvider();
    const organizationsService = { checkRole } as never;
    mandates = new TaxNotificationMandateService(
      ds.getRepository(TaxNotificationMandate),
      ds.getRepository(Organization),
      organizationsService,
    );
    const values: Record<string, string> = {
      PRIVATE_STORAGE_DIR: storageDir,
      UPLOAD_DIR: path.join(storageDir, 'uploads'),
      OPERATOR_NAME: 'LUXCODE Test',
    };
    service = new TaxOfficeNotificationsService(
      ds.getRepository(TaxOfficeNotification),
      ds.getRepository(ProviderNoticeAcknowledgement),
      ds.getRepository(Organization),
      ds.getRepository(TseUnit),
      ds.getRepository(Event),
      organizationsService,
      mandates,
      { get: (key: string) => values[key] } as never,
      { isSelfHosted: false } as never,
      {
        runExclusive: (_n: string, job: () => Promise<void>) =>
          job().then(() => true),
      } as never,
      {
        sendTaxOfficeNotificationAlertEmail: (o: { subject: string }) => {
          alerts.push(o);
          return Promise.resolve(true);
        },
      } as never,
      {
        resolvePlatformAdminEmail: () => Promise.resolve('ops@example.org'),
      } as never,
      provider,
    );
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    if (orgIds.length) {
      for (const table of [
        'user_organizations',
        'tax_office_notifications',
        'provider_notice_acknowledgements',
        'tax_notification_mandates',
        'tse_units',
        'events',
      ]) {
        await ds.query(
          `DELETE FROM ${table} WHERE organization_id = ANY($1::uuid[])`,
          [orgIds],
        );
      }
      await ds.query(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [
        orgIds,
      ]);
    }
    if (userIds.length)
      await ds.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
    await ds.destroy();
    rmSync(storageDir, { recursive: true, force: true });
  });

  async function user(): Promise<User> {
    const id = randomUUID();
    userIds.push(id);
    const email = `kassenwart-${id}@example.org`;
    await ds.query(
      `INSERT INTO users (id, email, first_name, last_name, is_active) VALUES ($1, $2, 'Erika', 'Muster', true)`,
      [id, email],
    );
    return { id, email } as User;
  }

  async function org(settings: Record<string, unknown> = {}): Promise<string> {
    const id = randomUUID();
    orgIds.push(id);
    await ds.query(
      `INSERT INTO organizations (id, name, slug, support_pin, settings, country, operating_mode, operating_mode_legacy)
       VALUES ($1, 'TSV Musterhausen', $2, '123456', $3, 'DE', 'full', false)`,
      [
        id,
        `t-${id}`,
        JSON.stringify({
          legalName: 'TSV Musterhausen 1890 e.V.',
          taxNumber: '198/113/10010',
          taxState: 'BY',
          legalForm: 'registered_association',
          contact: {
            address: 'Hauptstraße 12a',
            zipCode: '80331',
            city: 'München',
          },
          integrations: { tse: { enabled: true } },
          ...settings,
        }),
      ],
    );
    return id;
  }

  async function event(
    organizationId: string,
    start: string,
    end: string,
    venue: unknown = null,
  ) {
    await ds.query(
      `INSERT INTO events (id, organization_id, name, start_date, end_date, billing_status, venue)
       VALUES ($1, $2, 'Herbstfest', $3, $4, 'paid', $5)`,
      [
        randomUUID(),
        organizationId,
        new Date(start),
        new Date(end),
        venue ? JSON.stringify(venue) : null,
      ],
    );
  }

  async function tse(
    organizationId: string,
    activated: string,
    deactivated: string | null = null,
    certificationId = 'BSI-K-TR-0490-2021',
  ) {
    await ds.query(
      `INSERT INTO tse_units (id, organization_id, provider, state, serial_number, product_type, client_id, trigger,
         certification_id, activated_at, deactivated_at)
       VALUES ($1, $2, 'swissbit', $3, $4, 'S', 'OEOS-TEST', 'auto', $7, $5, $6)`,
      [
        randomUUID(),
        organizationId,
        deactivated ? 'deactivated' : 'active',
        randomUUID().replace(/-/g, '').repeat(2),
        new Date(activated),
        deactivated ? new Date(deactivated) : null,
        certificationId,
      ],
    );
  }

  async function rows(organizationId: string) {
    return ds.getRepository(TaxOfficeNotification).find({
      where: { organizationId },
      order: { createdAt: 'ASC' },
    });
  }

  async function grantAll(o: string, u: User) {
    await mandates.record(o, u, {
      grant: true,
      version: TAX_NOTIFICATION_MANDATE_VERSION,
      context: 'settings',
    });
    await service.acknowledgeNotices(o, u, [{ id: 'privacy', version: '1' }], {
      ip: '203.0.113.9',
    });
  }

  it('plans a registration but blocks it until mandate and notices are there', async () => {
    const o = await org();
    const u = await user();
    await tse(o, '2026-11-06T08:00:00Z');
    await event(o, '2026-11-07T10:00:00Z', '2026-11-08T22:00:00Z');

    await service.runOnce();
    let [row] = await rows(o);
    expect(row).toMatchObject({
      kind: 'registration',
      status: 'blocked',
      blockedReason: 'mandate_missing',
    });

    await mandates.record(o, u, {
      grant: true,
      version: TAX_NOTIFICATION_MANDATE_VERSION,
      context: 'settings',
    });
    await service.runOnce();
    [row] = await rows(o);
    expect(row.blockedReason).toBe('notices_unacknowledged');
    expect(provider.submissions).toHaveLength(0);

    await service.acknowledgeNotices(o, u, [{ id: 'privacy', version: '1' }], {
      ip: '203.0.113.9',
    });
    const ack = await ds
      .getRepository(ProviderNoticeAcknowledgement)
      .findOneByOrFail({ organizationId: o });
    expect(ack).toMatchObject({
      noticeId: 'privacy',
      userEmail: u.email,
      ipAddress: '203.0.113.9',
    });

    await service.runOnce();
    const all = await rows(o);
    expect(all).toHaveLength(1);
    [row] = all;
    expect(row.status).toBe('submitted');
    expect(row.providerReference).toMatch(/^tt1/);
    expect(row.testMode).toBe(true);
    expect(row.receiptPath).toBeTruthy();
    const pdf = readFileSync(
      path.join(storageDir, 'tax-office-notifications', row.receiptPath!),
    );
    expect(pdf.toString()).toMatch(/^%PDF-fake/);
    expect(provider.receipts.size).toBe(0); // deleted at the plugin after storing

    // Nothing changed: no new notification on the next run.
    await service.runOnce();
    expect(await rows(o)).toHaveLength(1);
    expect(provider.submissions).toHaveLength(1);
  });

  it('blocks when data is missing (legal form)', async () => {
    const o = await org({ legalForm: undefined });
    const u = await user();
    await tse(o, '2026-11-06T08:00:00Z');
    await event(o, '2026-11-07T10:00:00Z', '2026-11-08T22:00:00Z');
    await grantAll(o, u);
    await service.runOnce();
    const [row] = await rows(o);
    expect(row).toMatchObject({
      status: 'blocked',
      blockedReason: 'data_incomplete',
    });
    await service.setLegalForm(o, u, 'registered_association');
    await service.runOnce();
    expect((await rows(o))[0].status).toBe('submitted');
  });

  it('reminds the admins once when blocked for data, then at most every three days', async () => {
    const o = await org({ legalForm: undefined });
    const admin = await user();
    const member = await user();
    await ds.query(
      `INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, 'admin'), ($3, $2, 'member')`,
      [admin.id, o, member.id],
    );
    await tse(o, '2026-11-06T08:00:00Z');
    await event(o, '2026-11-07T10:00:00Z', '2026-11-08T22:00:00Z');
    await mandates.record(o, admin, {
      grant: true,
      version: TAX_NOTIFICATION_MANDATE_VERSION,
      context: 'settings',
    });
    await service.runOnce();
    expect((await rows(o))[0].blockedReason).toBe('data_incomplete');

    const sent: { to: string; missing: string[] }[] = [];
    const reminders = new KassenmeldungReminderService(
      ds.getRepository(TaxOfficeNotification),
      ds.getRepository(Organization),
      ds.getRepository(UserOrganization),
      service,
      { checkRole } as never,
      {
        sendKassenmeldungReminderEmail: (m: {
          to: string;
          missing: string[];
        }) => {
          sent.push(m);
          return Promise.resolve(true);
        },
      } as never,
      {} as never,
    );

    const attention = await reminders.attention(o, admin);
    expect(attention).toMatchObject({
      waiting: 1,
      path: '/legal/kassenmeldung',
    });
    expect(attention.missing).toEqual(['legalForm', 'notices']);

    const t0 = new Date('2026-12-18T10:00:00Z');
    await reminders.remindAll(t0);
    const mine = () =>
      sent.filter((m) => m.to === admin.email || m.to === member.email);
    expect(mine()).toEqual([
      expect.objectContaining({
        to: admin.email,
        missing: [
          'Rechtsform',
          'Bestätigung der Datenschutzhinweise der Steuerverwaltung (ELSTER)',
        ],
      }),
    ]);
    expect((await rows(o))[0].remindedAt?.toISOString()).toBe(t0.toISOString());

    // Eine Stunde und zwei Tage spaeter: keine weitere Mail.
    await reminders.remindAll(new Date(t0.getTime() + 60 * 60_000));
    await reminders.remindAll(new Date(t0.getTime() + 2 * 24 * 60 * 60_000));
    expect(mine()).toHaveLength(1);
    // Nach drei Tagen: die naechste Erinnerung.
    await reminders.remindAll(new Date(t0.getTime() + 3 * 24 * 60 * 60_000));
    expect(mine()).toHaveLength(2);

    // Nachgetragen: kein Hinweis mehr, auch bevor der naechste Lauf freigibt.
    await service.setLegalForm(o, admin, 'registered_association');
    await service.acknowledgeNotices(
      o,
      admin,
      [{ id: 'privacy', version: '1' }],
      {},
    );
    expect((await reminders.attention(o, admin)).waiting).toBe(0);
    await reminders.remindAll(new Date(t0.getTime() + 7 * 24 * 60 * 60_000));
    expect(mine()).toHaveLength(2);
  });

  it('does not remind about a missing or revoked mandate (the club reports itself)', async () => {
    const o = await org();
    const u = await user();
    await tse(o, '2026-11-06T08:00:00Z');
    await event(o, '2026-11-07T10:00:00Z', '2026-11-08T22:00:00Z');
    await service.runOnce();
    expect((await rows(o))[0].blockedReason).toBe('mandate_missing');
    const reminders = new KassenmeldungReminderService(
      ds.getRepository(TaxOfficeNotification),
      ds.getRepository(Organization),
      ds.getRepository(UserOrganization),
      service,
      { checkRole } as never,
      { sendKassenmeldungReminderEmail: jest.fn() } as never,
      {} as never,
    );
    expect((await reminders.attention(o, u)).waiting).toBe(0);
    expect((await rows(o))[0].remindedAt).toBeNull();
  });

  it('retries on network errors and marks rejections as failed with an alert', async () => {
    const o = await org();
    const u = await user();
    await tse(o, '2026-11-06T08:00:00Z');
    await event(o, '2026-11-07T10:00:00Z', '2026-11-08T22:00:00Z');
    await grantAll(o, u);
    provider.failNext.push(
      new KassenmeldungPluginError(
        'E_UPSTREAM_UNAVAILABLE',
        'unavailable',
        'down',
        true,
        503,
      ),
    );
    await service.runOnce();
    let [row] = await rows(o);
    expect(row).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastErrorCode: 'E_UPSTREAM_UNAVAILABLE',
    });
    expect(row.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());

    // Not due yet: nothing happens.
    await service.runOnce();
    expect(provider.submissions).toHaveLength(0);

    // alerted_at: the fixed dates above are overdue by now (overdue alert).
    // A second in the past: Postgres now() has microseconds, the service
    // compares with a JS Date (milliseconds), so now() itself can still be
    // "not due" within the same millisecond.
    await ds.query(
      `UPDATE tax_office_notifications SET next_attempt_at = now() - interval '1 second', alerted_at = NULL WHERE id = $1`,
      [row.id],
    );
    provider.failNext.push(
      new KassenmeldungPluginError(
        'E_SUBMISSION_REJECTED',
        'request',
        'rejected',
        false,
        409,
        {
          server: { code: '610101210' },
        },
      ),
    );
    alerts.length = 0;
    await service.runOnce();
    [row] = await rows(o);
    expect(row).toMatchObject({
      status: 'failed',
      lastErrorCode: 'E_SUBMISSION_REJECTED',
    });
    expect(row.providerResponse).toEqual({ server: { code: '610101210' } });
    expect(alerts.map((a) => a.subject)).toContain(
      'Kassenmeldung fehlgeschlagen',
    );

    // Manual retry succeeds.
    const view = await service.retry(o, row.id, u);
    expect(view.status).toBe('submitted');
  });

  it('does not resend a failed notification just because the software version changed', async () => {
    const o = await org();
    const u = await user();
    await tse(o, '2026-11-06T08:00:00Z');
    await event(o, '2026-11-07T10:00:00Z', '2026-11-08T22:00:00Z');
    await grantAll(o, u);
    const before = process.env.APP_VERSION;
    try {
      process.env.APP_VERSION = '2.0.1';
      provider.failNext.push(
        new KassenmeldungPluginError(
          'E_VALIDATION_FAILED',
          'request',
          'invalid',
          false,
          400,
        ),
      );
      await service.runOnce();
      let [row] = await rows(o);
      expect(row).toMatchObject({ status: 'failed', attempts: 1 });

      // Deploy: new version → payload follows, but no new attempt.
      process.env.APP_VERSION = '2.0.2';
      await service.runOnce();
      [row] = await rows(o);
      expect(row).toMatchObject({
        status: 'failed',
        attempts: 1,
        lastErrorCode: 'E_VALIDATION_FAILED',
      });
      expect(
        (row.payload as { systems: { softwareVersion: string }[] }).systems[0]
          .softwareVersion,
      ).toBe('2.0.2');
      expect(provider.submissions).toHaveLength(0);

      // Real data change (address) → retried.
      await ds.query(
        `UPDATE organizations SET settings = jsonb_set(settings, '{contact,address}', '"Hauptstraße 14"') WHERE id = $1`,
        [o],
      );
      await service.runOnce();
      // New address = new establishment: the failed one is superseded.
      const all = await rows(o);
      expect(all.map((r) => r.status)).toEqual(['superseded', 'submitted']);
      expect(provider.submissions).toHaveLength(1);
    } finally {
      process.env.APP_VERSION = before;
      if (before === undefined) delete process.env.APP_VERSION;
    }
  });

  it('keeps the backoff of a pending notification across a new software version', async () => {
    const o = await org();
    const u = await user();
    await tse(o, '2026-11-06T08:00:00Z');
    await event(o, '2026-11-07T10:00:00Z', '2026-11-08T22:00:00Z');
    await grantAll(o, u);
    const before = process.env.APP_VERSION;
    try {
      process.env.APP_VERSION = '2.0.1';
      provider.failNext.push(
        new KassenmeldungPluginError(
          'E_UPSTREAM_UNAVAILABLE',
          'unavailable',
          'down',
          true,
          503,
        ),
      );
      await service.runOnce();
      const [first] = await rows(o);
      expect(first).toMatchObject({ status: 'pending', attempts: 1 });
      process.env.APP_VERSION = '2.0.2';
      await service.runOnce();
      const [row] = await rows(o);
      expect(row).toMatchObject({ status: 'pending', attempts: 1 });
      expect(row.nextAttemptAt).toEqual(first.nextAttemptAt);
      expect(provider.submissions).toHaveLength(0);
    } finally {
      process.env.APP_VERSION = before;
      if (before === undefined) delete process.env.APP_VERSION;
    }
  });

  it('blocks a TSE without BSI certification id and alerts the operator once', async () => {
    const o = await org();
    const u = await user();
    await tse(o, '2026-11-06T08:00:00Z', null, '--- NOT CERTIFIED DEV TSE ---');
    await event(o, '2026-11-07T10:00:00Z', '2026-11-08T22:00:00Z');
    alerts.length = 0;
    await grantAll(o, u);
    await service.runOnce();
    let [row] = await rows(o);
    expect(row).toMatchObject({
      status: 'blocked',
      blockedReason: 'tse_certification_invalid',
      attempts: 0,
    });
    expect(row.alertedAt).not.toBeNull();
    expect(provider.submissions).toHaveLength(0);
    expect(alerts.map((a) => a.subject)).toEqual([
      'Kassenmeldung gesperrt: TSE ohne gültige Zertifizierungs-ID',
    ]);

    // Next runs: still blocked, no further mail.
    await service.runOnce();
    await service.runOnce();
    expect(alerts).toHaveLength(1);
    // A manual retry does not send it either (no invented id).
    const view = await service.retry(o, row.id, u);
    expect(view).toMatchObject({
      status: 'blocked',
      blockedReason: 'tse_certification_invalid',
    });
    expect(provider.submissions).toHaveLength(0);

    // The TSE reports a valid id → goes out automatically.
    await ds.query(
      `UPDATE tse_units SET certification_id = 'BSI-K-TR-0612-2024' WHERE organization_id = $1`,
      [o],
    );
    await service.runOnce();
    [row] = await rows(o);
    expect(row.status).toBe('submitted');
    expect(
      (row.payload as { systems: { tse: { certificationId: string } }[] })
        .systems[0].tse.certificationId,
    ).toBe('BSI-K-TR-0612-2024');
  });

  it('names the transfer protocol with the German date', async () => {
    const o = await org();
    const u = await user();
    await tse(o, '2026-11-06T08:00:00Z');
    await event(o, '2026-11-07T10:00:00Z', '2026-11-08T22:00:00Z');
    await grantAll(o, u);
    await service.runOnce();
    const [row] = await rows(o);
    // 18.12. 00:10 Uhr in Berlin = 17.12. 23:10 UTC
    await ds.query(
      `UPDATE tax_office_notifications SET submitted_at = '2026-12-17T23:10:00Z' WHERE id = $1`,
      [row.id],
    );
    const { filename } = await service.receipt(o, row.id, u);
    expect(filename).toBe(
      `kassenmeldung-2026-12-18-${row.providerReference}.pdf`,
    );
  });

  it('sends a deregistration when the TSE integration is switched off', async () => {
    const o = await org();
    const u = await user();
    await tse(o, '2026-11-06T08:00:00Z', '2026-11-30T19:00:00Z');
    await event(o, '2026-11-07T10:00:00Z', '2026-11-08T22:00:00Z');
    await grantAll(o, u);
    await service.runOnce();
    expect((await rows(o))[0].status).toBe('submitted');

    await ds.query(
      `UPDATE organizations SET settings = jsonb_set(settings, '{integrations,tse,enabled}', 'false') WHERE id = $1`,
      [o],
    );
    await service.runOnce();
    const all = await rows(o);
    expect(all.map((r) => [r.kind, r.status])).toEqual([
      ['registration', 'submitted'],
      ['deregistration', 'submitted'],
    ]);
    const payload = all[1].payload as {
      systems: { decommissionedOn: string }[];
    };
    expect(payload.systems[0].decommissionedOn).toBe('2026-11-30');
  });

  it('shows the plan without a plugin (manual mode)', async () => {
    const o = await org();
    const u = await user();
    await tse(o, '2026-11-06T08:00:00Z');
    await event(o, '2026-11-07T10:00:00Z', '2026-11-08T22:00:00Z');
    const manual = new TaxOfficeNotificationsService(
      ds.getRepository(TaxOfficeNotification),
      ds.getRepository(ProviderNoticeAcknowledgement),
      ds.getRepository(Organization),
      ds.getRepository(TseUnit),
      ds.getRepository(Event),
      { checkRole } as never,
      mandates,
      { get: () => undefined } as never,
      { isSelfHosted: true } as never,
      {} as never,
      {} as never,
      {} as never,
      null,
    );
    const view = await manual.overview(o, u);
    expect(view.mode).toBe('manual');
    expect(view.planned).toHaveLength(1);
    expect(view.notifications).toHaveLength(0);
    await manual.runOnce();
    expect(await rows(o)).toHaveLength(0);
  });
});
