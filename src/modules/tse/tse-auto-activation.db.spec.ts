import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import { randomUUID } from 'crypto';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import { Event, Organization, TseUnit } from '../../database/entities';
import type { TseConfig } from './tse.config';
import type { TseNotifyService } from './tse-notify.service';
import { TseAutoActivationService } from './tse-auto-activation.service';
import { TseUnitService } from './tse-unit.service';

/**
 * Cloud-TSE „All inclusive“ gegen ein echtes Postgres: das SQL zum
 * Einschalten der Integration (jsonb), Bestand → „Alle Funktionen“ mit
 * Verlauf und Protokoll, und die Automatik fuer genau eine Organisation.
 * Der TSE-Anbieter wird nie gerufen (`createUnit` ist ersetzt).
 *
 *   TEST_ORDERS_DATABASE_URL=postgres://openeos:openeos@127.0.0.1:5561/openeos_tseauto_scratch pnpm test -- tse-auto-activation.db
 *
 * Name muss auf `_test` oder `_scratch` enden.
 */
const TEST_DB = process.env.TEST_ORDERS_DATABASE_URL;
const describeWithDb = TEST_DB ? describe : describe.skip;

describeWithDb('Cloud-TSE all inclusive (database)', () => {
  let ds: DataSource;
  let auto: TseAutoActivationService;
  let units: TseUnitService;
  let created: string[];
  const orgIds: string[] = [];

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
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

    const config = { enabled: true, lifecycle: 'persistent' } as TseConfig;
    const notify = {
      settingsChanged: jest.fn(),
    } as unknown as TseNotifyService;
    const none = undefined as never;
    units = new TseUnitService(
      ds.getRepository(TseUnit),
      ds.getRepository(Organization),
      none,
      ds.getRepository(Event),
      none,
      ds,
      config,
      none,
      none,
      none,
      notify,
      none,
      none,
      { isSelfHosted: false } as never,
    );
    auto = new TseAutoActivationService(ds, config, units, notify, {
      get: () => 0,
    } as unknown as ConfigService);
  }, 180_000);

  beforeEach(() => {
    created = [];
    jest
      .spyOn(units, 'createUnit')
      .mockImplementation((organizationId: string) => {
        created.push(organizationId);
        return Promise.resolve({ id: randomUUID() } as TseUnit);
      });
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    if (orgIds.length) {
      for (const table of [
        'tse_units',
        'admin_audit_logs',
        'organization_operating_mode_changes',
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
    await ds.destroy();
  });

  async function org(
    country: string,
    mode: string,
    legacy: boolean,
    settings: Record<string, unknown> = {},
  ): Promise<string> {
    const id = randomUUID();
    orgIds.push(id);
    await ds.query(
      `INSERT INTO organizations (id, name, slug, support_pin, settings, country, operating_mode, operating_mode_legacy)
       VALUES ($1, 'Verein', $2, '123456', $3, $4, $5, $6)`,
      [
        id,
        `a-${id}`,
        JSON.stringify({
          taxNumber: '12/345/67890',
          address: { street: 'Hauptstr. 1', zip: '12345', city: 'Musterstadt' },
          ...settings,
        }),
        country,
        mode,
        legacy,
      ],
    );
    return id;
  }

  async function event(
    organizationId: string,
    start: Date,
    billingStatus = 'paid',
    tseIncluded: boolean | null = true,
  ): Promise<string> {
    const id = randomUUID();
    await ds.query(
      `INSERT INTO events (id, organization_id, name, start_date, end_date, billing_status, tse_included)
       VALUES ($1, $2, 'Weihnachtsmarkt', $3, $4, $5, $6)`,
      [
        id,
        organizationId,
        start,
        new Date(start.getTime() + 8 * 3600_000),
        billingStatus,
        tseIncluded,
      ],
    );
    return id;
  }

  const orgRow = async (id: string) =>
    (
      await ds.query<
        {
          settings: { integrations?: { tse?: Record<string, unknown> } };
          operating_mode: string;
          operating_mode_legacy: boolean;
        }[]
      >(
        `SELECT settings, operating_mode, operating_mode_legacy FROM organizations WHERE id = $1`,
        [id],
      )
    )[0];

  const audits = (id: string) =>
    ds.query<{ action: string; reason: string | null; details: object }[]>(
      `SELECT action, reason, details FROM admin_audit_logs WHERE organization_id = $1 ORDER BY created_at`,
      [id],
    );

  it('DE full: enables the integration once, keeps other integrations, audits', async () => {
    const id = await org('DE', 'full', false, {
      integrations: { sumup: { enabled: true } },
    });
    const eventId = await event(id, new Date(Date.now() + 30 * 86400_000));
    const params = {
      organizationId: id,
      eventId,
      eventName: 'Weihnachtsmarkt',
      path: 'invoice' as const,
      withTse: true,
      actorUserId: null,
    };
    const first = await auto.onEventUnlocked(params);
    const second = await auto.onEventUnlocked(params);
    expect(first).toMatchObject({
      integrationEnabled: true,
      tseFollows: true,
      creationStarted: false,
      plan: { eventId },
    });
    expect(second.integrationEnabled).toBe(false);

    const row = await orgRow(id);
    expect(row.settings.integrations).toMatchObject({
      sumup: { enabled: true },
      tse: {
        enabled: true,
        auto: { source: 'purchase', eventId, path: 'invoice' },
      },
    });
    expect(await audits(id)).toEqual([
      expect.objectContaining({
        action: 'tse_integration_enabled',
        reason: 'automatisch beim Kauf',
      }),
    ]);
    // Erst im naechsten Monat: noch keine Anlage.
    expect(created).toEqual([]);
  });

  it('DE full + yes (leftover legacy flag ignored): integration on, no mode change; running event → TSE now', async () => {
    const id = await org('DE', 'full', true);
    const eventId = await event(id, new Date(Date.now() - 3600_000));
    const result = await auto.onEventUnlocked({
      organizationId: id,
      eventId,
      eventName: 'Weihnachtsmarkt',
      path: 'checkout',
      withTse: true,
      actorUserId: null,
    });
    expect(result).toMatchObject({
      integrationEnabled: true,
      creationStarted: true,
    });
    expect(result).not.toHaveProperty('modeSwitched');
    expect(created).toEqual([id]);
    const row = await orgRow(id);
    expect(row.operating_mode).toBe('full');
    const history = await ds.query<{ from_mode: string; to_mode: string }[]>(
      `SELECT from_mode, to_mode FROM organization_operating_mode_changes WHERE organization_id = $1`,
      [id],
    );
    expect(history).toEqual([]);
    expect((await audits(id)).map((a) => a.action)).toEqual([
      'tse_integration_enabled',
    ]);
  });

  it('DE full + no, cashless, AT: nothing changes', async () => {
    const cases = [
      { country: 'DE', mode: 'full', legacy: false, withTse: false },
      { country: 'DE', mode: 'cashless', legacy: false, withTse: true },
      { country: 'DE', mode: 'orders_only', legacy: false, withTse: true },
      { country: 'AT', mode: 'full', legacy: false, withTse: true },
    ];
    for (const c of cases) {
      const id = await org(c.country, c.mode, c.legacy);
      const eventId = await event(id, new Date(Date.now() - 3600_000));
      const result = await auto.onEventUnlocked({
        organizationId: id,
        eventId,
        eventName: 'Fest',
        path: 'waived',
        withTse: c.withTse,
        actorUserId: null,
      });
      expect(result.tseFollows).toBe(false);
      const row = await orgRow(id);
      expect(row.settings.integrations).toBeUndefined();
      expect(row.operating_mode_legacy).toBe(c.legacy);
      expect(await audits(id)).toEqual([]);
    }
    expect(created).toEqual([]);
  });

  it('autoCreate(now, org) only considers that organization', async () => {
    const a = await org('DE', 'full', false, {
      integrations: { tse: { enabled: true } },
    });
    const b = await org('DE', 'full', false, {
      integrations: { tse: { enabled: true } },
    });
    await event(a, new Date(Date.now() - 3600_000));
    await event(b, new Date(Date.now() - 3600_000));
    await units.autoCreate(new Date(), a);
    expect(created).toEqual([a]);
  });

  it('switch to full with a paid event enables the integration (source operating_mode)', async () => {
    const id = await org('DE', 'full', false);
    const eventId = await event(id, new Date(Date.now() + 30 * 86400_000));
    const result = await auto.onModeSwitchedToFull(id, eventId, null);
    expect(result).toMatchObject({ integrationEnabled: true });
    expect((await orgRow(id)).settings.integrations?.tse).toMatchObject({
      enabled: true,
      auto: { source: 'operating_mode', eventId },
    });

    const withoutTse = await org('DE', 'full', false);
    const plainId = await event(
      withoutTse,
      new Date(Date.now() + 30 * 86400_000),
      'paid',
      false,
    );
    expect(
      (await auto.onModeSwitchedToFull(withoutTse, plainId, null)).tseFollows,
    ).toBe(false);

    const unpaid = await org('DE', 'full', false);
    const unpaidId = await event(
      unpaid,
      new Date(Date.now() + 30 * 86400_000),
      'none',
    );
    expect(
      (await auto.onModeSwitchedToFull(unpaid, unpaidId, null)).tseFollows,
    ).toBe(false);
  });

  it('autoCreate ignores paid events bought without Cloud-TSE (and cancelled ones)', async () => {
    const enabled = { integrations: { tse: { enabled: true } } };
    const without = await org('DE', 'full', false, enabled);
    await event(without, new Date(Date.now() - 3600_000), 'paid', false);
    const legacy = await org('DE', 'full', false, enabled);
    await event(legacy, new Date(Date.now() - 3600_000), 'paid', null);
    const cancelled = await org('DE', 'full', false, enabled);
    await event(cancelled, new Date(Date.now() - 3600_000), 'none', null);
    const withTse = await org('DE', 'full', false, enabled);
    await event(withTse, new Date(Date.now() - 3600_000), 'paid', true);
    for (const id of [without, legacy, cancelled, withTse]) {
      await units.autoCreate(new Date(), id);
    }
    expect(created).toEqual([withTse]);
    const eligibility = await units.eligibility({
      id: without,
      country: 'DE',
      settings: {
        ...enabled,
        taxNumber: '12/345/67890',
        contact: {
          address: 'Hauptstr. 1',
          zipCode: '12345',
          city: 'Musterstadt',
        },
      } as never,
    });
    expect(eligibility.reason).toBe('TSE_REQUIRES_PAID_EVENT');
  });

  it('a one-day event (end = start day) still counts during its day', async () => {
    const id = await org('DE', 'full', false);
    // Staging 2026-12-18: start and end both 18.12. 00:00 Berlin (date only).
    const day = new Date('2026-12-17T23:00:00Z');
    const eventId = await event(id, day);
    await ds.query(`UPDATE events SET end_date = start_date WHERE id = $1`, [
      eventId,
    ]);
    const at = (iso: string) =>
      units
        .qualifyingEvents(id, new Date(iso), { tseIncluded: true })
        .then((events) => events.map((e) => e.id));
    expect(await at('2026-12-17T23:10:00Z')).toEqual([eventId]); // 00:10 local
    expect(await at('2026-12-18T22:30:00Z')).toEqual([eventId]); // 23:30 local
    expect(await at('2026-12-18T23:10:00Z')).toEqual([]); // next day
  });

  it('free cancellation: the auto-enabled integration goes off again, a later purchase without TSE creates none', async () => {
    const id = await org('DE', 'full', false);
    const eventId = await event(id, new Date(Date.now() + 30 * 86400_000));
    await auto.onEventUnlocked({
      organizationId: id,
      eventId,
      eventName: 'Weihnachtsmarkt',
      path: 'checkout',
      withTse: true,
      actorUserId: null,
    });
    expect((await orgRow(id)).settings.integrations?.tse).toMatchObject({
      enabled: true,
      auto: { eventId },
    });
    // Storno wie EventUnlockCancellationService: Status zurueck, tse_included weg.
    await ds.query(
      `UPDATE events SET billing_status = 'none', tse_included = NULL WHERE id = $1`,
      [eventId],
    );
    await expect(
      auto.onEventUnlockCancelled({
        organizationId: id,
        eventId,
        eventName: 'Weihnachtsmarkt',
      }),
    ).resolves.toBe('disabled');
    const tse = (await orgRow(id)).settings.integrations?.tse;
    expect(tse?.enabled).toBe(false);
    expect(tse?.auto).toBeUndefined();
    expect((await audits(id)).map((a) => a.action)).toEqual([
      'tse_integration_enabled',
      'tse_integration_disabled',
    ]);

    // Spaeter „Nein, ohne Cloud-TSE“ gekauft: keine TSE, Integration bleibt aus.
    const later = await event(
      id,
      new Date(Date.now() - 3600_000),
      'paid',
      false,
    );
    const result = await auto.onEventUnlocked({
      organizationId: id,
      eventId: later,
      eventName: 'Fest',
      path: 'checkout',
      withTse: false,
      actorUserId: null,
    });
    expect(result.tseFollows).toBe(false);
    await units.autoCreate(new Date(), id);
    expect(created).toEqual([]);
  });

  it('free cancellation with another Cloud-TSE event left: stays on, hint follows it', async () => {
    const id = await org('DE', 'full', false);
    const first = await event(id, new Date(Date.now() + 30 * 86400_000));
    const second = await event(id, new Date(Date.now() + 60 * 86400_000));
    await auto.onEventUnlocked({
      organizationId: id,
      eventId: first,
      eventName: 'Weihnachtsmarkt',
      path: 'checkout',
      withTse: true,
      actorUserId: null,
    });
    await ds.query(
      `UPDATE events SET billing_status = 'none', tse_included = NULL WHERE id = $1`,
      [first],
    );
    await expect(
      auto.onEventUnlockCancelled({
        organizationId: id,
        eventId: first,
        eventName: 'Weihnachtsmarkt',
      }),
    ).resolves.toBe('retargeted');
    expect((await orgRow(id)).settings.integrations?.tse).toMatchObject({
      enabled: true,
      auto: { source: 'purchase', eventId: second },
    });
  });
});
