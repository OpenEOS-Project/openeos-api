import { randomUUID } from 'crypto';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import {
  Event,
  Order,
  Organization,
  User,
  UserOrganization,
} from '../../database/entities';
import {
  assertCashAllowed,
  assertPaymentsAllowed,
  isCashAllowed,
} from '../../common/utils/operating-mode.util';
import {
  loadCashbookModeContext,
  loadEventModeContext,
  loadRunningModeContext,
} from '../../common/utils/event-operating-mode';
import { AddEventOperatingMode1846400000000 } from '../../database/migrations/1846400000000-AddEventOperatingMode';
import { OperatingModeService } from '../organizations/operating-mode/operating-mode.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { EventOperatingModeService } from './event-operating-mode.service';
import { EventPhaseService } from './event-phase.service';

/**
 * Betriebsart je Veranstaltung gegen ein echtes Postgres: Uebernahme durch
 * die Migration, Wechsel mit Verlauf und Sperre, Vorgabe ohne Rueckwirkung,
 * Bescheinigung ueber alle Veranstaltungen und der Kontext der Geldwege.
 */
const TEST_DB = process.env.TEST_ORDERS_DATABASE_URL;
const describeWithDb = TEST_DB ? describe : describe.skip;

type Mode = 'orders_only' | 'cashless' | 'full';

describeWithDb('Operating mode per event', () => {
  let ds: DataSource;
  let service: EventOperatingModeService;
  let modes: OperatingModeService;
  const gateway = {
    notifyOrganizationSettingsUpdated: jest.fn(),
    notifyMenuRefresh: jest.fn(),
  };
  const tseAuto = { onModeSwitchedToFull: jest.fn(() => Promise.resolve()) };
  const admin = {
    id: randomUUID(),
    firstName: 'Anna',
    lastName: 'Admin',
    email: 'anna@example.org',
  } as User;
  const member = { id: randomUUID(), email: 'm@example.org' } as User;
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
    for (const u of [admin, member]) {
      await ds.query(
        `INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'A', 'B')`,
        [u.id, `${u.id}@example.com`],
      );
    }
    const none = undefined as never;
    const organizations = new OrganizationsService(
      ds.getRepository(Organization),
      none,
      ds.getRepository(UserOrganization),
      none,
      ds,
      none,
      none,
      none,
      none,
      none,
    );
    const config = { get: () => undefined } as unknown as ConfigService;
    modes = new OperatingModeService(
      ds,
      organizations,
      config,
      { isSelfHosted: false } as never,
      gateway as never,
    );
    service = new EventOperatingModeService(
      ds,
      organizations,
      modes,
      EventPhaseService.standalone(
        ds.getRepository(Organization),
        ds.getRepository(Order),
      ),
      gateway as never,
      tseAuto as never,
    );
  }, 180_000);

  beforeEach(() => jest.clearAllMocks());

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    for (const table of [
      'admin_audit_logs',
      'organization_operating_mode_changes',
      'event_operating_mode_changes',
      'pfand_returns',
      'orders',
      'events',
      'user_organizations',
    ]) {
      await ds.query(
        `DELETE FROM ${table} WHERE organization_id = ANY($1::uuid[])`,
        [orgIds],
      );
    }
    await ds.query(`DELETE FROM organizations WHERE id = ANY($1::uuid[])`, [
      orgIds,
    ]);
    await ds.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [
      [admin.id, member.id],
    ]);
    await ds.destroy();
  });

  async function org(
    mode: Mode,
    o: { country?: string | null; tse?: boolean } = {},
  ): Promise<string> {
    const id = randomUUID();
    orgIds.push(id);
    await ds.query(
      `INSERT INTO organizations (id, name, slug, support_pin, country, operating_mode, operating_mode_since, tse_active, settings)
       VALUES ($1, 'Verein', $2, '123456', $3, $4, '2026-01-01T00:00:00Z', $5,
               '{"integrations":{"tse":{"enabled":true}}}')`,
      [
        id,
        `v-${id}`,
        o.country === undefined ? 'DE' : o.country,
        mode,
        o.tse === true,
      ],
    );
    await ds.query(
      `INSERT INTO user_organizations (user_id, organization_id, role)
       VALUES ($1, $3, 'admin'), ($2, $3, 'member')`,
      [admin.id, member.id, id],
    );
    return id;
  }

  async function event(
    orgId: string,
    mode: Mode | null,
    o: { status?: string; start?: Date; name?: string } = {},
  ): Promise<string> {
    const start = o.start ?? new Date(Date.now() + 86_400_000);
    const [row] = await ds.query<{ id: string }[]>(
      `INSERT INTO events (organization_id, name, status, billing_status, start_date, end_date, operating_mode)
       VALUES ($1, $2, $3, 'paid', $4, $4, $5) RETURNING id`,
      [orgId, o.name ?? 'Fest', o.status ?? 'inactive', start, mode],
    );
    return row.id;
  }

  const order = (orgId: string, eventId: string, isTest: boolean) =>
    ds.query(
      `INSERT INTO orders (organization_id, event_id, order_number, daily_number, is_test)
       VALUES ($1, $2, $3, 1, $4)`,
      [orgId, eventId, randomUUID().slice(0, 12), isTest],
    );

  const storedMode = async (eventId: string) =>
    (
      await ds.query<{ operating_mode: string | null }[]>(
        `SELECT operating_mode FROM events WHERE id = $1`,
        [eventId],
      )
    )[0].operating_mode;

  it('switches with history, audit entry and push to the tills', async () => {
    const orgId = await org('full');
    const eventId = await event(orgId, null);
    const before = await service.get(orgId, eventId, member);
    expect(before).toMatchObject({
      operatingMode: 'full',
      organizationOperatingMode: 'full',
      lockedReason: null,
      history: [],
    });

    const after = await service.set(orgId, eventId, 'cashless', admin, {
      ipAddress: '203.0.113.7',
      userAgent: 'test',
    });
    expect(after).toMatchObject({
      operatingMode: 'cashless',
      organizationOperatingMode: 'full',
      cashAllowed: false,
    });
    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({
      fromMode: 'full',
      toMode: 'cashless',
      eventName: 'Fest',
      changedByName: 'Anna Admin (anna@example.org)',
    });
    const audit = await ds.query<Record<string, unknown>[]>(
      `SELECT action, resource_type, resource_id FROM admin_audit_logs WHERE organization_id = $1`,
      [orgId],
    );
    expect(audit).toEqual([
      expect.objectContaining({ resource_type: 'event', resource_id: eventId }),
    ]);
    expect(gateway.notifyOrganizationSettingsUpdated).toHaveBeenCalledWith(
      orgId,
    );
    expect(tseAuto.onModeSwitchedToFull).not.toHaveBeenCalled();
    await expect(
      service.set(orgId, eventId, 'cashless', admin),
    ).rejects.toMatchObject({
      response: { reason: 'OPERATING_MODE_UNCHANGED' },
    });
    await service.set(orgId, eventId, 'full', admin);
    expect(tseAuto.onModeSwitchedToFull).toHaveBeenCalledWith(
      orgId,
      eventId,
      admin.id,
    );
  });

  it('admins only, never a foreign event, never without a country', async () => {
    const orgId = await org('full');
    const eventId = await event(orgId, 'full');
    await expect(
      service.set(orgId, eventId, 'cashless', member),
    ).rejects.toMatchObject({ status: 403 });
    const otherOrg = await org('full');
    await expect(
      service.set(otherOrg, eventId, 'cashless', admin),
    ).rejects.toMatchObject({ response: { reason: 'EVENT_NOT_FOUND' } });
    const noCountry = await org('full', { country: null });
    await expect(
      service.set(noCountry, await event(noCountry, null), 'cashless', admin),
    ).rejects.toMatchObject({ response: { reason: 'COUNTRY_REQUIRED' } });
    expect(await storedMode(eventId)).toBe('full');
  });

  it('locks with real bookings (409), not with test orders', async () => {
    const orgId = await org('full');
    const tested = await event(orgId, 'full');
    await order(orgId, tested, true);
    await service.set(orgId, tested, 'orders_only', admin);
    expect(await storedMode(tested)).toBe('orders_only');

    const booked = await event(orgId, 'full');
    await order(orgId, booked, false);
    expect((await service.get(orgId, booked, admin)).lockedReason).toBe(
      'real_orders',
    );
    await expect(
      service.set(orgId, booked, 'cashless', admin),
    ).rejects.toMatchObject({
      status: 409,
      response: { reason: 'EVENT_MODE_LOCKED_REAL_ORDERS' },
    });

    const payout = await event(orgId, 'full');
    await ds.query(
      `INSERT INTO pfand_returns (organization_id, event_id, total_amount, lines)
       VALUES ($1, $2, 2, '[]')`,
      [orgId, payout],
    );
    await expect(
      service.set(orgId, payout, 'cashless', admin),
    ).rejects.toMatchObject({
      response: { reason: 'EVENT_MODE_LOCKED_REAL_ORDERS' },
    });
  });

  it('locks after the end (409), also when the event never ran', async () => {
    const orgId = await org('full');
    for (const status of ['inactive', 'active']) {
      const eventId = await event(orgId, 'full', {
        status,
        start: new Date(Date.now() - 10 * 86_400_000),
      });
      await expect(
        service.set(orgId, eventId, 'cashless', admin),
      ).rejects.toMatchObject({
        status: 409,
        response: { reason: 'EVENT_MODE_LOCKED_ENDED' },
      });
    }
  });

  it('a stale save() never turns the mode back', async () => {
    const orgId = await org('full');
    const eventId = await event(orgId, 'full');
    const stale = await ds
      .getRepository(Event)
      .findOneByOrFail({ id: eventId });
    await service.set(orgId, eventId, 'cashless', admin);
    stale.name = 'Neuer Name';
    await ds.getRepository(Event).save(stale);
    expect(await storedMode(eventId)).toBe('cashless');
  });

  it('a new default leaves existing events alone and pins rows without a value', async () => {
    const orgId = await org('cashless');
    const old = await event(orgId, null);
    const own = await event(orgId, 'orders_only');
    await modes.setByMember(orgId, 'full', admin);
    expect(await storedMode(old)).toBe('cashless');
    expect(await storedMode(own)).toBe('orders_only');
    expect((await service.get(orgId, old, admin)).operatingMode).toBe(
      'cashless',
    );
  });

  it('certificate only while neither default nor any event takes cash', async () => {
    const without = await org('full');
    await event(without, 'full');
    // Ohne aktive TSE gibt es in Deutschland nirgends Bargeld.
    expect((await modes.stateOf(without)).certificateAvailable).toBe(true);
    expect(
      (await modes.certificatePdf(without, admin)).pdf.subarray(0, 4),
    ).toEqual(Buffer.from('%PDF'));

    const mixed = await org('cashless', { tse: true });
    await event(mixed, 'orders_only');
    expect((await modes.stateOf(mixed)).certificateAvailable).toBe(true);
    const cash = await event(mixed, 'full');
    expect((await modes.stateOf(mixed)).certificateAvailable).toBe(false);
    await expect(modes.certificatePdf(mixed, admin)).rejects.toMatchObject({
      response: { reason: 'CERTIFICATE_NOT_AVAILABLE' },
    });
    // Beendet zaehlt weiter: dort laesst sich noch bar kassieren.
    await ds.query(
      `UPDATE events SET start_date = '2026-01-01', end_date = '2026-01-01' WHERE id = $1`,
      [cash],
    );
    expect((await modes.stateOf(mixed)).certificateAvailable).toBe(false);

    const defaultCash = await org('full', { tse: true });
    await event(defaultCash, 'cashless');
    expect((await modes.stateOf(defaultCash)).certificateAvailable).toBe(false);
  });

  describe('money paths: event decides, country and TSE stay on the organization', () => {
    it.each<[Mode, Mode, string, boolean, boolean]>([
      // Vorgabe, Veranstaltung, Land, TSE, Bargeld?
      ['full', 'cashless', 'DE', true, false],
      ['cashless', 'full', 'DE', true, true],
      ['cashless', 'full', 'DE', false, false],
      ['full', 'full', 'DE', false, false],
      ['orders_only', 'full', 'DE', false, false],
      ['cashless', 'full', 'AT', false, true],
      ['full', 'orders_only', 'AT', false, false],
    ])(
      'default %s, event %s (%s, TSE %s): cash %s',
      async (defaultMode, eventMode, country, tse, cash) => {
        const orgId = await org(defaultMode, { country, tse });
        const eventId = await event(orgId, eventMode, { status: 'active' });
        for (const context of [
          await loadEventModeContext(ds.manager, orgId, eventId),
          await loadRunningModeContext(ds.manager, orgId),
          await loadCashbookModeContext(
            ds.manager,
            await ds.getRepository(Organization).findOneByOrFail({ id: orgId }),
          ),
        ]) {
          expect(isCashAllowed(context)).toBe(cash);
          if (cash) assertCashAllowed(context, 'cash');
          else expect(() => assertCashAllowed(context, 'cash')).toThrow();
          if (eventMode === 'orders_only') {
            expect(() => assertPaymentsAllowed(context)).toThrow();
            expect(() => assertCashAllowed(context, 'test_cash')).toThrow();
          } else {
            assertPaymentsAllowed(context);
            assertCashAllowed(context, 'test_cash');
          }
        }
      },
    );

    it('missing or foreign event: the stricter of default and running event', async () => {
      const orgId = await org('full', { country: 'AT' });
      await event(orgId, 'cashless', { status: 'active' });
      const foreign = await event(await org('full', { country: 'AT' }), 'full');
      for (const id of [null, undefined, foreign, randomUUID()]) {
        const context = await loadEventModeContext(ds.manager, orgId, id);
        expect(context?.operatingMode).toBe('cashless');
      }
      const strict = await org('orders_only', { country: 'AT' });
      await event(strict, 'full', { status: 'active' });
      expect(
        (await loadEventModeContext(ds.manager, strict, null))?.operatingMode,
      ).toBe('orders_only');
    });

    it('cash book after the fest: the last started event with cash counts', async () => {
      const orgId = await org('cashless', { tse: true });
      const load = async () =>
        loadCashbookModeContext(
          ds.manager,
          await ds.getRepository(Organization).findOneByOrFail({ id: orgId }),
        );
      expect(isCashAllowed(await load())).toBe(false);
      await event(orgId, 'full', {
        start: new Date(Date.now() - 5 * 86_400_000),
      });
      expect(isCashAllowed(await load())).toBe(true);
      await ds.query(
        `UPDATE organizations SET tse_active = false WHERE id = $1`,
        [orgId],
      );
      expect(isCashAllowed(await load())).toBe(false);
    });
  });

  it('migration: existing events take the mode of their organization, additive', async () => {
    const cashless = await org('cashless');
    const a = await event(cashless, null);
    const deleted = await event(cashless, null);
    await ds.query(`UPDATE events SET deleted_at = now() WHERE id = $1`, [
      deleted,
    ]);
    const runner = ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const migration = new AddEventOperatingMode1846400000000();
      await migration.down(runner);
      await migration.up(runner);
      const rows = (await runner.query(
        `SELECT operating_mode, operating_mode_since FROM events WHERE id = ANY($1::uuid[])`,
        [[a, deleted]],
      )) as { operating_mode: string; operating_mode_since: Date }[];
      expect(rows).toEqual([
        {
          operating_mode: 'cashless',
          operating_mode_since: new Date('2026-01-01T00:00:00Z'),
        },
        {
          operating_mode: 'cashless',
          operating_mode_since: new Date('2026-01-01T00:00:00Z'),
        },
      ]);
      // Die alte API-Version legt Veranstaltungen ohne die Spalte an.
      await runner.query(
        `INSERT INTO events (organization_id, name) VALUES ($1, 'Alt')`,
        [cashless],
      );
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });
});
