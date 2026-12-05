import type { DataSource } from 'typeorm';

import { AdminAuditLog } from '../../database/entities/admin-audit-log.entity';
import { Event } from '../../database/entities/event.entity';
import { Organization } from '../../database/entities/organization.entity';
import { PfandType } from '../../database/entities/pfand-type.entity';
import { Product } from '../../database/entities/product.entity';
import { TaxRate } from '../../database/entities/tax-rate.entity';
import { TokenType } from '../../database/entities/token-type.entity';
import { TaxRateSuccessionJob } from './tax-rate-succession.job';

const rate = (o: Partial<TaxRate>) =>
  ({ validTo: null, labelKey: 'standard', ...o }) as TaxRate;

const RATES = [
  rate({
    id: 'a',
    country: 'CH',
    rate: 8.1,
    validFrom: '2024-01-01',
    validTo: '2030-01-01',
  }),
  rate({ id: 'b', country: 'CH', rate: 8.5, validFrom: '2030-01-01' }),
  rate({
    id: 'c',
    country: 'CH',
    rate: 2.6,
    labelKey: 'reduced',
    validFrom: '2024-01-01',
  }),
  rate({
    id: 'd',
    country: 'DE',
    rate: 19,
    validFrom: '2007-01-01',
    validTo: '2031-01-01',
  }),
  rate({ id: 'e', country: 'DE', rate: 20, validFrom: '2031-01-01' }),
];

function setup() {
  const orgs = [
    { id: 'ch', country: 'CH', settings: { timezone: 'Europe/Zurich' } },
    { id: 'de', country: 'DE', settings: {} },
  ];
  const events = [
    { id: 'ev-ch', organizationId: 'ch' },
    { id: 'ev-de', organizationId: 'de' },
  ];
  const products = [
    { id: 'p1', eventId: 'ev-ch', taxRate: 8.1 },
    { id: 'p2', eventId: 'ev-ch', taxRate: 2.6 },
    { id: 'p3', eventId: 'ev-de', taxRate: 19 },
  ];
  const pfand = [
    { id: 'f1', organizationId: 'ch', vatRate: 8.1 },
    { id: 'f2', organizationId: 'de', vatRate: 19 },
  ];
  const tokens = [
    { id: 't1', organizationId: 'ch', vatRate: 8.1 },
    { id: 't2', organizationId: 'ch', vatRate: null },
  ];
  const orderItems = [{ id: 'oi', taxRate: 8.1 }];
  const audit: Record<string, unknown>[] = [];

  const tables = new Map<unknown, Record<string, unknown>[]>([
    [Product, products],
    [PfandType, pfand],
    [TokenType, tokens],
  ]);
  const val = (v: unknown) =>
    v && typeof v === 'object' && 'value' in v
      ? (v as { value: unknown }).value
      : v;
  const manager = {
    find: jest.fn(
      (entity: unknown, { where }: { where: { organizationId: string } }) =>
        Promise.resolve(
          entity === Event
            ? events.filter((e) => e.organizationId === where.organizationId)
            : [],
        ),
    ),
    update: jest.fn(
      (
        entity: unknown,
        where: Record<string, unknown>,
        set: Record<string, unknown>,
      ) => {
        const hits = (tables.get(entity) ?? []).filter((r) =>
          Object.entries(where).every(([k, v]) => {
            const x = val(v);
            if (Array.isArray(x)) return x.includes(r[k]);
            if (typeof x === 'string') return r[k] === x;
            return r[k] !== null && Number(r[k]) === Number(x);
          }),
        );
        hits.forEach((r) => Object.assign(r, set));
        return Promise.resolve({ affected: hits.length });
      },
    ),
    insert: jest.fn((entity: unknown, value: Record<string, unknown>) => {
      if (entity === AdminAuditLog) audit.push(value);
      return Promise.resolve();
    }),
  };
  const dataSource = {
    transaction: (cb: (m: typeof manager) => Promise<unknown>) => cb(manager),
    getRepository: (entity: unknown) => ({
      find: ({ where }: { where?: { country?: string } } = {}) =>
        Promise.resolve(
          entity === TaxRate
            ? RATES
            : entity === Organization
              ? orgs.filter((o) => o.country === where?.country)
              : [],
        ),
    }),
  } as unknown as DataSource;
  const lock = {
    runExclusive: (_n: string, job: () => Promise<void>) => job(),
  };
  return {
    job: new TaxRateSuccessionJob(dataSource, lock as never),
    products,
    pfand,
    tokens,
    orderItems,
    audit,
  };
}

describe('TaxRateSuccessionJob', () => {
  it('does nothing before the successor valid_from', async () => {
    const { job, products, audit } = setup();
    await job.run(new Date('2029-12-31T12:00:00Z'));
    expect(products[0].taxRate).toBe(8.1);
    expect(audit).toHaveLength(0);
  });

  it('moves CH rows at the org-local date, leaves DE and order items', async () => {
    const { job, products, pfand, tokens, orderItems, audit } = setup();
    // 23:30 UTC on 2029-12-31 is already 2030-01-01 in Europe/Zurich
    await job.run(new Date('2029-12-31T23:30:00Z'));
    expect(products.map((p) => p.taxRate)).toEqual([8.5, 2.6, 19]);
    expect(pfand.map((p) => p.vatRate)).toEqual([8.5, 19]);
    expect(tokens.map((t) => t.vatRate)).toEqual([8.5, null]);
    expect(orderItems[0].taxRate).toBe(8.1);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'tax_rate_succeeded',
      organizationId: 'ch',
      adminUserId: null,
      ipAddress: 'system',
      details: {
        changes: [
          {
            country: 'CH',
            labelKey: 'standard',
            from: 8.1,
            to: 8.5,
            products: 1,
            pfandTypes: 1,
            tokenTypes: 1,
          },
        ],
      },
    });
  });

  it('is idempotent', async () => {
    const { job, products, audit } = setup();
    const at = new Date('2030-01-02T00:00:00Z');
    await job.run(at);
    await job.run(at);
    expect(products.map((p) => p.taxRate)).toEqual([8.5, 2.6, 19]);
    expect(audit).toHaveLength(1);
  });
});
