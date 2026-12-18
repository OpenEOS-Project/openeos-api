import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import { randomUUID } from 'crypto';
import * as path from 'path';
import { DataSource } from 'typeorm';

import {
  Event,
  Organization,
  TaxNotificationMandate,
  TseUnit,
  type User,
} from '../../database/entities';
import { LegalElsterService } from './legal-elster.service';
import {
  TAX_NOTIFICATION_MANDATE_TEXT,
  TAX_NOTIFICATION_MANDATE_VERSION,
  TaxNotificationMandateService,
} from './tax-notification-mandate.service';

/**
 * Mitteilung nach § 146a Abs. 4 AO gegen ein echtes Postgres: Migration
 * (Tabelle, Pruefregeln, `events.venue`), Auftrag erteilen/widerrufen mit
 * Nachweis, Angaben fuers Finanzamt mit Betriebsstaetten.
 *
 *   TEST_TAX_NOTIFICATION_DATABASE_URL=postgres://openeos:openeos@127.0.0.1:5571/openeos_taxnote_scratch \
 *     pnpm test -- tax-notification.db
 *
 * Name muss auf `_test` oder `_scratch` enden.
 */
const TEST_DB = process.env.TEST_TAX_NOTIFICATION_DATABASE_URL;
const describeWithDb = TEST_DB ? describe : describe.skip;

describeWithDb('Tax office notification data (database)', () => {
  let ds: DataSource;
  let mandates: TaxNotificationMandateService;
  let elster: LegalElsterService;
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
    const organizationsService = { checkRole } as never;
    mandates = new TaxNotificationMandateService(
      ds.getRepository(TaxNotificationMandate),
      ds.getRepository(Organization),
      organizationsService,
    );
    elster = new LegalElsterService(
      ds.getRepository(Organization),
      ds.getRepository(TseUnit),
      ds.getRepository(Event),
      organizationsService,
      { get: () => undefined } as never,
      mandates,
      { isSelfHosted: false } as never,
    );
  }, 180_000);

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    if (orgIds.length) {
      await ds.query(
        `DELETE FROM tax_notification_mandates WHERE organization_id = ANY($1::uuid[])`,
        [orgIds],
      );
      for (const table of ['tse_units', 'events']) {
        await ds.query(
          `DELETE FROM ${table} WHERE organization_id = ANY($1::uuid[])`,
          [orgIds],
        );
      }
      await ds.query(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [
        orgIds,
      ]);
    }
    if (userIds.length) {
      await ds.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
    }
    await ds.destroy();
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

  async function org(settings: Record<string, unknown>): Promise<string> {
    const id = randomUUID();
    orgIds.push(id);
    await ds.query(
      `INSERT INTO organizations (id, name, slug, support_pin, settings, country, operating_mode, operating_mode_legacy)
       VALUES ($1, 'MV Harmonie', $2, '123456', $3, 'DE', 'full', false)`,
      [id, `t-${id}`, JSON.stringify(settings)],
    );
    return id;
  }

  async function event(
    organizationId: string,
    name: string,
    start: string,
    venue: Record<string, string> | null,
    billingStatus = 'paid',
  ): Promise<string> {
    const id = randomUUID();
    await ds.query(
      `INSERT INTO events (id, organization_id, name, start_date, end_date, billing_status, venue)
       VALUES ($1, $2, $3, $4, $4, $5, $6)`,
      [
        id,
        organizationId,
        name,
        new Date(start),
        billingStatus,
        venue ? JSON.stringify(venue) : null,
      ],
    );
    return id;
  }

  it('check constraints reject unknown actions, contexts and versions', async () => {
    const o = await org({});
    for (const [action, context, version] of [
      ['maybe', 'settings', '2026-11-30'],
      ['granted', 'registration', '2026-11-30'],
      ['granted', 'settings', 'v1'],
    ]) {
      await expect(
        ds.query(
          `INSERT INTO tax_notification_mandates (organization_id, action, version, text, context, user_email)
           VALUES ($1, $2, $3, 'x', $4, 'a@b.c')`,
          [o, action, version, context],
        ),
      ).rejects.toThrow(/CHK_tax_notification_mandates/);
    }
  });

  it('grant (purchase) and revoke (settings) are stored as auditable rows; the latest row is the status', async () => {
    const o = await org({});
    const u = await user();
    const e = await event(o, 'Sommerfest', '2027-07-10T10:00:00Z', null);
    expect(await mandates.statusOf(o)).toBe('none');

    await expect(
      mandates.record(o, u, {
        grant: true,
        version: '2020-01-01',
        context: 'purchase',
      }),
    ).rejects.toMatchObject({
      response: { code: 'TAX_NOTIFICATION_MANDATE_VERSION_OUTDATED' },
    });

    await mandates.record(o, u, {
      grant: true,
      version: TAX_NOTIFICATION_MANDATE_VERSION,
      context: 'purchase',
      eventId: e,
      client: { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (Test)' },
    });
    // Zweimal erteilt: keine zweite Zeile.
    await mandates.record(o, u, {
      grant: true,
      version: TAX_NOTIFICATION_MANDATE_VERSION,
      context: 'settings',
    });
    expect(await mandates.statusOf(o)).toBe('granted');

    await mandates.record(o, u, {
      grant: false,
      context: 'settings',
      client: { ip: '203.0.113.8' },
    });
    const view = await mandates.view(o);
    expect(view.status).toBe('revoked');
    expect(view.history.map((h) => [h.action, h.context])).toEqual([
      ['revoked', 'settings'],
      ['granted', 'purchase'],
    ]);
    const rows = await ds.query<
      {
        action: string;
        user_id: string;
        user_email: string;
        ip_address: string;
        user_agent: string | null;
        version: string;
        text: string;
        event_id: string | null;
        organization_name: string;
      }[]
    >(
      `SELECT * FROM tax_notification_mandates WHERE organization_id = $1 ORDER BY created_at`,
      [o],
    );
    expect(rows[0]).toMatchObject({
      action: 'granted',
      user_id: u.id,
      user_email: u.email,
      ip_address: '203.0.113.7',
      user_agent: 'Mozilla/5.0 (Test)',
      version: TAX_NOTIFICATION_MANDATE_VERSION,
      text: TAX_NOTIFICATION_MANDATE_TEXT,
      event_id: e,
      organization_name: 'MV Harmonie',
    });
    expect(rows[1]).toMatchObject({
      action: 'revoked',
      ip_address: '203.0.113.8',
    });
  });

  it('a mandate granted under an earlier wording stays effective; confirming the new wording adds a row', async () => {
    const o = await org({});
    const u = await user();
    // Fassung 2026-11-30 („OpenEOS übermittelt …“), vor dem Wechsel auf LUXCODE.
    await ds.query(
      `INSERT INTO tax_notification_mandates (organization_id, action, version, text, context, user_id, user_email)
       VALUES ($1, 'granted', '2026-11-30', 'OpenEOS übermittelt die Mitteilung …', 'purchase', $2, $3)`,
      [o, u.id, u.email],
    );
    expect(TAX_NOTIFICATION_MANDATE_VERSION).not.toBe('2026-11-30');
    expect(TAX_NOTIFICATION_MANDATE_TEXT).toMatch(
      /^LUXCODE by Lukas Lukic-Spitznagel \(Betreiber von OpenEOS\) übermittelt/,
    );
    expect(await mandates.statusOf(o)).toBe('granted');
    const view = await mandates.view(o);
    expect(view.current?.version).toBe('2026-11-30');
    expect(view.version).toBe(TAX_NOTIFICATION_MANDATE_VERSION);

    await mandates.record(o, u, {
      grant: true,
      version: TAX_NOTIFICATION_MANDATE_VERSION,
      context: 'settings',
    });
    const after = await mandates.view(o);
    expect(after.status).toBe('granted');
    expect(after.history.map((h) => h.version)).toEqual([
      TAX_NOTIFICATION_MANDATE_VERSION,
      '2026-11-30',
    ]);
    expect(after.current?.text).toBe(TAX_NOTIFICATION_MANDATE_TEXT);
  });

  it('ELSTER data: tax number in ELSTER format, establishments per venue, missing data', async () => {
    const o = await org({
      legalName: 'Musikverein Harmonie e.V.',
      taxNumber: '181/815/08155',
      taxState: 'BY',
      wIdNr: 'DE123456789-00001',
      contact: {
        address: 'Hauptstr. 1',
        zipCode: '12345',
        city: 'Musterstadt',
      },
    });
    const u = await user();
    await event(o, 'Sommerfest', '2027-07-10T10:00:00Z', null);
    await event(o, 'Seefest', '2027-08-01T10:00:00Z', {
      name: 'Festplatz am See',
      street: 'Seeweg 3',
      zip: '12345',
      city: 'Musterstadt',
    });
    await event(
      o,
      'Nicht gekauft',
      '2027-09-01T10:00:00Z',
      {
        name: 'Anderswo',
        street: 'Weg 9',
        zip: '99999',
        city: 'Anderswo',
      },
      'none',
    );

    let data = await elster.elster(o, u);
    expect(data.taxNumberDetails).toMatchObject({
      state: 'BY',
      stateName: 'Bayern',
      elster: '9181081508155',
      taxOffice: '9181',
      problem: null,
    });
    expect(data.wIdNr).toBe('DE123456789-00001');
    expect(data.missing).toEqual(['transmissionMandate']);
    expect(
      data.establishments.map((g) => [
        g.kind,
        g.name,
        g.events.map((e) => e.name),
      ]),
    ).toEqual([
      ['organization', 'Musikverein Harmonie e.V.', ['Sommerfest']],
      ['venue', 'Festplatz am See', ['Seefest']],
    ]);

    await mandates.record(o, u, {
      grant: true,
      version: TAX_NOTIFICATION_MANDATE_VERSION,
      context: 'settings',
    });
    data = await elster.elster(o, u);
    expect(data.missing).toEqual([]);
    expect(data.mandate.status).toBe('granted');
  });

  it('ELSTER data: regional tax number without state → taxState missing', async () => {
    const o = await org({
      taxNumber: '12/345/67890',
      contact: {
        address: 'Hauptstr. 1',
        zipCode: '12345',
        city: 'Musterstadt',
      },
    });
    const data = await elster.elster(o, await user());
    expect(data.taxNumberDetails).toMatchObject({
      problem: 'state_required',
      elster: null,
    });
    expect(data.missing).toEqual(['taxState', 'transmissionMandate']);
  });
});
