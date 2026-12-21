import { randomUUID } from 'crypto';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import { organizationToday } from '../../common/utils/organization-discount';
import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import {
  AdminAuditLog,
  Organization,
  PromoCampaign,
  PromoPendingCode,
  PromoRedemption,
  User,
} from '../../database/entities';
import { AdminService } from '../admin/admin.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PromoCampaignsAdminService } from './promo-campaigns-admin.service';
import { PromoCampaignsService } from './promo-campaigns.service';

/**
 * Aktionen gegen ein echtes Postgres: Sperren, Hoechstzahl, bestehende
 * Nachlaesse, gemerkte Codes und Ruecknahme. Datenbank wie bei
 * operating-mode.db.spec.ts (TEST_ORDERS_DATABASE_URL, `_test`/`_scratch`).
 */
const TEST_DB = process.env.TEST_ORDERS_DATABASE_URL;
const describeWithDb = TEST_DB ? describe : describe.skip;

jest.setTimeout(120_000);

describeWithDb('promo campaigns', () => {
  let ds: DataSource;
  let promo: PromoCampaignsService;
  let admin: PromoCampaignsAdminService;
  let adminService: AdminService;
  let superAdmin: string;
  const createdOrgs: string[] = [];
  const createdUsers: string[] = [];
  const createdCampaigns: string[] = [];
  const client = { ip: '203.0.113.9', userAgent: 'jest' };

  const deployment = (isSelfHosted: boolean) =>
    ({ isSelfHosted, multiTenant: !isSelfHosted }) as never;
  const config = new ConfigService({
    billing: { eventPriceEur: 25, monthlyCapEur: 149 },
  });

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const name = new URL(TEST_DB!).pathname;
    if (!/_(test|scratch)$/.test(name)) throw new Error(`Refusing ${name}`);
    ds = await new DataSource({
      invalidWhereValuesBehavior: INVALID_WHERE_VALUES_BEHAVIOR,
      type: 'postgres',
      url: TEST_DB,
      entities: [path.join(__dirname, '../../database/entities/*.entity.ts')],
      migrations: [path.join(__dirname, '../../database/migrations/*.ts')],
      migrationsRun: true,
      logging: false,
    }).initialize();
    promo = new PromoCampaignsService(ds, config, deployment(false));
    admin = new PromoCampaignsAdminService(ds);
    const none = undefined as never;
    adminService = new AdminService(
      ds.getRepository(Organization),
      none,
      none,
      none,
      ds.getRepository(AdminAuditLog),
      none,
      none,
      none,
      none,
      none,
      none,
    );
    superAdmin = await user();
  });

  afterAll(async () => {
    if (!ds) return;
    await ds.query(
      `DELETE FROM promo_redemptions WHERE campaign_id = ANY($1)`,
      [createdCampaigns],
    );
    await ds.query(`DELETE FROM promo_campaigns WHERE id = ANY($1)`, [
      createdCampaigns,
    ]);
    await ds.query(`DELETE FROM events WHERE organization_id = ANY($1)`, [
      createdOrgs,
    ]);
    await ds.query(`DELETE FROM organizations WHERE id = ANY($1)`, [
      createdOrgs,
    ]);
    await ds.query(`DELETE FROM users WHERE id = ANY($1)`, [createdUsers]);
    await ds.destroy();
  });

  async function user(): Promise<string> {
    const id = randomUUID();
    createdUsers.push(id);
    await ds.query(
      `INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, 'A', 'B')`,
      [id, `${id}@example.com`],
    );
    return id;
  }

  async function org(
    adminId: string | null,
    fields: Partial<Organization> = {},
  ): Promise<string> {
    const id = randomUUID();
    createdOrgs.push(id);
    await ds.getRepository(Organization).insert({
      id,
      name: `Verein ${id}`,
      slug: `v-${id}`,
      supportPin: '123456',
      settings: {} as never,
      ...fields,
    } as never);
    if (adminId) await member(id, adminId, 'admin');
    return id;
  }

  const member = (organizationId: string, userId: string, role: string) =>
    ds.query(
      `INSERT INTO user_organizations (user_id, organization_id, role) VALUES ($1, $2, $3)`,
      [userId, organizationId, role],
    );

  const event = (organizationId: string, status: string) =>
    ds.query(
      `INSERT INTO events (organization_id, name, start_date, billing_status)
       VALUES ($1, 'Fest', now(), $2)`,
      [organizationId, status],
    );

  async function campaign(
    extra: Record<string, unknown> = {},
  ): Promise<PromoCampaign> {
    const created = await admin.create(
      {
        name: 'Test',
        partnerName: 'Beispiel-Partner',
        percent: 30,
        durationMonths: 12,
        ...extra,
      },
      superAdmin,
      client,
    );
    createdCampaigns.push(created.id);
    return created;
  }

  const discountOf = async (id: string) => {
    const [row] = await ds.query<{ p: string | null; u: string | null }[]>(
      `SELECT discount_percent AS p, discount_valid_until::text AS u FROM organizations WHERE id = $1`,
      [id],
    );
    return { percent: Number(row.p ?? 0), until: row.u };
  };

  const reasonOf = async (task: Promise<unknown>) => {
    try {
      await task;
    } catch (error) {
      return (error as { response: { reason: string } }).response.reason;
    }
    return 'resolved';
  };

  const inTwelveMonths = () => {
    const today = organizationToday(null);
    return `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  };

  it('grants the discount for twelve months and logs it', async () => {
    const u = await user();
    const o = await org(u);
    const c = await campaign();

    expect((await promo.offer(c.code)).offer).toMatchObject({
      partnerName: 'Beispiel-Partner',
      pricePerDay: 25,
      discountedPricePerDay: 17.5,
      discountedMonthlyCap: 104.3,
    });
    const result = await promo.redeem(o, c.code.toUpperCase(), u, client);
    expect(result.percent).toBe(30);
    const { percent, until } = await discountOf(o);
    expect(percent).toBe(30);
    expect(until).toBe(result.validUntil);
    if (!organizationToday(null).endsWith('02-29'))
      expect(until).toBe(inTwelveMonths());

    const log = await ds.getRepository(AdminAuditLog).findOneByOrFail({
      organizationId: o,
    });
    expect(log.action).toBe('promo_campaign_redeemed');
    expect(log.adminUserId).toBe(u);
  });

  it('survives a double click with one redemption', async () => {
    const u = await user();
    const o = await org(u);
    const c = await campaign({ maxRedemptions: 1 });
    const results = await Promise.all(
      Array.from({ length: 6 }, () => promo.redeem(o, c.code, u)),
    );
    expect(new Set(results.map((r) => r.validUntil)).size).toBe(1);
    expect(
      await ds.getRepository(PromoRedemption).countBy({ organizationId: o }),
    ).toBe(1);
  });

  it('never exceeds the maximum with parallel requests', async () => {
    const c = await campaign({ maxRedemptions: 3 });
    const clubs = await Promise.all(
      Array.from({ length: 8 }, async () => {
        const u = await user();
        return { u, o: await org(u) };
      }),
    );
    const results = await Promise.all(
      clubs.map(({ u, o }) => reasonOf(promo.redeem(o, c.code, u))),
    );
    expect(results.filter((r) => r === 'resolved')).toHaveLength(3);
    expect(results.filter((r) => r === 'PROMO_UNAVAILABLE')).toHaveLength(5);
    expect(await promo.offer(c.code)).toEqual({
      available: false,
      offer: null,
    });
  });

  it('allows one redemption per organization across campaigns', async () => {
    const u = await user();
    const o = await org(u);
    const [a, b] = [await campaign(), await campaign({ percent: 50 })];
    const results = await Promise.all([
      reasonOf(promo.redeem(o, a.code, u)),
      reasonOf(promo.redeem(o, b.code, u)),
    ]);
    expect(results.sort()).toEqual(['PROMO_ALREADY_REDEEMED', 'resolved']);
  });

  it('refuses organizations that paid before, but ignores other events', async () => {
    const u = await user();
    const [paid, tested] = [await org(u), await org(u)];
    await event(paid, 'invoice');
    await ds.query(
      `UPDATE events SET deleted_at = now() WHERE organization_id = $1`,
      [paid],
    );
    await event(tested, 'none');
    const c = await campaign();
    const open = await campaign({ newCustomersOnly: false });

    const status = new Map(
      (await promo.organizationsFor(c.code, u)).map((e) => [e.id, e.status]),
    );
    expect(status.get(paid)).toBe('new_customers_only');
    expect(status.get(tested)).toBe('eligible');
    expect(await reasonOf(promo.redeem(paid, c.code, u))).toBe(
      'PROMO_NEW_CUSTOMERS_ONLY',
    );
    expect(await reasonOf(promo.redeem(tested, c.code, u))).toBe('resolved');
    expect(await reasonOf(promo.redeem(paid, open.code, u))).toBe('resolved');
  });

  it.each([
    [50, '2099-12-31'],
    [10, null],
  ])('keeps an existing discount of %p %% until %p', async (percent, until) => {
    const u = await user();
    const o = await org(u, {
      discountPercent: percent,
      discountValidUntil: until as never,
    });
    const c = await campaign();
    expect(await reasonOf(promo.redeem(o, c.code, u))).toBe(
      'PROMO_BETTER_DISCOUNT',
    );
    expect(await discountOf(o)).toEqual({ percent, until });
    expect(
      await ds.getRepository(PromoRedemption).countBy({ organizationId: o }),
    ).toBe(0);
  });

  it('is limited to admins of the organization', async () => {
    const [owner, stranger, helper] = [
      await user(),
      await user(),
      await user(),
    ];
    const o = await org(owner);
    await member(o, helper, 'member');
    const c = await campaign();
    for (const u of [stranger, helper]) {
      expect(await reasonOf(promo.redeem(o, c.code, u))).toBe(
        'INSUFFICIENT_PERMISSIONS',
      );
      expect(await promo.organizationsFor(c.code, u)).toEqual([]);
    }
    expect((await discountOf(o)).percent).toBe(0);
  });

  it('treats inactive, expired and unknown codes alike', async () => {
    const off = await campaign({ isActive: false });
    const over = await campaign({ redeemableUntil: '2020-01-01' });
    for (const code of [off.code, over.code, 'gibt-es-nicht', '%00']) {
      expect(await promo.offer(code)).toEqual({
        available: false,
        offer: null,
      });
    }
    const u = await user();
    const o = await org(u);
    expect(await reasonOf(promo.redeem(o, off.code, u))).toBe(
      'PROMO_UNAVAILABLE',
    );
  });

  describe('code from the registration', () => {
    const pendingOf = (userId: string) =>
      ds.getRepository(PromoPendingCode).findOneBy({ userId });

    it('is redeemed once the address is confirmed', async () => {
      const u = await user();
      const o = await org(u);
      const c = await campaign();
      await promo.remember(c.code, u, o);
      expect((await discountOf(o)).percent).toBe(0);

      const [first, second] = await Promise.all([
        promo.redeemPending(u),
        promo.redeemPending(u),
      ]);
      expect(first ?? second).not.toBeNull();
      expect((await discountOf(o)).percent).toBe(30);
      expect(await pendingOf(u)).toBeNull();
    });

    it('waits for the first organization the user creates', async () => {
      const u = await user();
      const invited = await org(u);
      const c = await campaign();
      await promo.remember(c.code, u, null);
      expect(await promo.redeemPending(u)).toBeNull();
      expect(await pendingOf(u)).not.toBeNull();

      const organizations = new OrganizationsService(
        ds.getRepository(Organization),
        ds.getRepository(User),
        ds.getRepository('UserOrganization') as never,
        undefined as never,
        ds,
        undefined as never,
        { resolveNotificationTarget: () => Promise.resolve(null) } as never,
        new ConfigService({}),
        deployment(false),
        { assertCanJoinOrganization: () => Promise.resolve() } as never,
        promo,
      );
      const owner = await ds.getRepository(User).findOneByOrFail({ id: u });
      const create = async (name: string) => {
        const created = await organizations.create(
          { name, country: 'DE' } as never,
          owner,
        );
        createdOrgs.push(created.id);
        return created;
      };
      const first = await create('Erster Verein');
      const second = await create('Zweiter Verein');
      expect(first.discountPercent).toBe(30);
      expect((await discountOf(first.id)).percent).toBe(30);
      expect((await discountOf(second.id)).percent).toBe(0);
      expect((await discountOf(invited)).percent).toBe(0);
    });

    it('is dropped when the campaign ended meanwhile, and bad codes are ignored', async () => {
      const u = await user();
      const o = await org(u);
      const c = await campaign();
      await promo.remember(c.code, u, o);
      await admin.update(c.id, { isActive: false }, superAdmin, client);
      expect(await promo.redeemPending(u)).toBeNull();
      expect(await pendingOf(u)).toBeNull();

      await promo.remember('gibt-es-nicht', u, o);
      await promo.remember(c.code, u, o);
      expect(await pendingOf(u)).toBeNull();
    });

    it('does nothing self-hosted and never throws', async () => {
      const u = await user();
      const o = await org(u);
      const c = await campaign();
      const selfHosted = new PromoCampaignsService(
        ds,
        config,
        deployment(true),
      );
      await selfHosted.remember(c.code, u, o);
      expect(await pendingOf(u)).toBeNull();
      const broken = new PromoCampaignsService(
        { manager: {} } as never,
        config,
        deployment(false),
      );
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      await expect(broken.remember(c.code, u, o)).resolves.toBeUndefined();
      await expect(broken.redeemPending(u)).resolves.toBeNull();
    });
  });

  describe('administration', () => {
    it('fixes the code after the first redemption and keeps codes unique', async () => {
      const a = await campaign();
      const b = await campaign();
      const change = (code: string) =>
        reasonOf(admin.update(a.id, { code }, superAdmin, client));
      expect(await change(b.code)).toBe('PROMO_CODE_TAKEN');
      const fresh = `neu-${randomUUID().slice(0, 8)}`;
      expect(await change(fresh)).toBe('resolved');

      const u = await user();
      await promo.redeem(await org(u), fresh, u);
      expect(await change('noch-ein-code')).toBe('PROMO_CODE_LOCKED');
      const listed = (await admin.list()).find((c) => c.id === a.id);
      expect(listed).toMatchObject({ code: fresh, redemptions: 1 });

      const actions = await ds
        .getRepository(AdminAuditLog)
        .findBy({ resourceId: a.id });
      expect(actions.map((l) => l.action).sort()).toEqual([
        'promo_campaign_created',
        'promo_campaign_redeemed',
        'promo_campaign_updated',
      ]);
    });

    it('keeps granted discounts when a campaign is switched off', async () => {
      const u = await user();
      const o = await org(u);
      const c = await campaign();
      await promo.redeem(o, c.code, u);
      await admin.update(c.id, { isActive: false }, superAdmin, client);
      expect((await discountOf(o)).percent).toBe(30);
    });

    it('shows a discount taken back as revoked, without touching credentials', async () => {
      const u = await user();
      const o = await org(u, {
        settings: { sumup: { apiKey: 'sup_sk_secret', merchantCode: 'M1' } },
      } as never);
      const c = await campaign();
      await promo.redeem(o, c.code, u);
      await adminService.updateOrganization(
        o,
        { billingMode: 'invoice' },
        superAdmin,
        '203.0.113.9',
      );
      await adminService.removeDiscount(o, superAdmin, '203.0.113.9');

      expect(await discountOf(o)).toEqual({ percent: 0, until: null });
      const [row] = await admin.redemptions(c.id);
      expect(row.status).toBe('revoked');
      expect(await reasonOf(promo.redeem(o, c.code, u))).toBe(
        'PROMO_ALREADY_REDEEMED',
      );
      const stored = await ds
        .getRepository(Organization)
        .findOneByOrFail({ id: o });
      expect(stored.settings.sumup?.apiKey).toBe('sup_sk_secret');
    });

    it('hints at the same club once the tax number is known', async () => {
      const u = await user();
      const digits = String(Date.now()).slice(-8);
      const [first, second] = [await org(u), await org(u)];
      const c = await campaign();
      await promo.redeem(first, c.code, u);
      await promo.redeem(second, c.code, u);
      const hints = async () =>
        (await admin.redemptions(c.id)).map((r) => r.possibleDuplicates);
      expect(await hints()).toEqual([[], []]);

      const tax = (id: string, settings: object) =>
        ds.query(`UPDATE organizations SET settings = $2 WHERE id = $1`, [
          id,
          JSON.stringify(settings),
        ]);
      await tax(first, { taxNumber: `93${digits}`, taxState: 'BW' });
      await tax(second, {
        taxNumber: `28930${digits}`,
      });
      const [newest, oldest] = await hints();
      expect(newest).toMatchObject([
        { id: first, reason: 'tax_number', redeemed: true },
      ]);
      expect(oldest).toMatchObject([{ id: second, reason: 'tax_number' }]);
    });
  });
});
