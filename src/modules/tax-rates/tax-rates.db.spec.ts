import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import * as path from 'path';
import { DataSource } from 'typeorm';

import { TaxRate } from '../../database/entities/tax-rate.entity';
import { TaxRatesAdminService } from './tax-rates-admin.service';
import { TaxRatesService } from './tax-rates.service';

/**
 * Migration, Saatgut und Abfrage der Steuersaetze gegen ein echtes Postgres.
 *
 *   TEST_ORDERS_DATABASE_URL=postgres://openeos:openeos@127.0.0.1:5544/openeos_tax_scratch pnpm test tax-rates.db
 */
const TEST_DB = process.env.TEST_ORDERS_DATABASE_URL;
const describeWithDb = TEST_DB ? describe : describe.skip;

describeWithDb('Steuersaetze against Postgres', () => {
  let ds: DataSource;
  let service: TaxRatesService;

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
    service = new TaxRatesService(ds.getRepository(TaxRate));
  });

  afterAll(async () => {
    await ds?.destroy();
  });

  const taxable = (country: string, timezone = 'Europe/Berlin') => ({
    country,
    settings: { vatExempt: false, timezone },
  });

  it('seeds Germany exactly like the former constant', async () => {
    expect(
      await service.allowedFor(taxable('DE'), new Date('2026-12-05T12:00:00Z')),
    ).toEqual([
      { rate: 19, labelKey: 'standard' },
      { rate: 7, labelKey: 'reduced' },
      { rate: 0, labelKey: 'zeroNotTaxable' },
    ]);
  });

  it('seeds Switzerland with the special rate until 2028-01-01', async () => {
    const ch = taxable('CH', 'Europe/Zurich');
    expect(
      await service.allowedFor(ch, new Date('2026-12-05T12:00:00Z')),
    ).toEqual([
      { rate: 8.1, labelKey: 'standard' },
      { rate: 2.6, labelKey: 'reduced' },
      { rate: 3.8, labelKey: 'special' },
      { rate: 0, labelKey: 'exempt' },
    ]);
    const after = await service.allowedFor(
      ch,
      new Date('2028-01-01T00:10:00+01:00'),
    );
    expect(after.map((o) => o.labelKey)).toEqual([
      'standard',
      'reduced',
      'exempt',
    ]);
    expect(
      await service.allowedFor(ch, new Date('2023-12-31T12:00:00Z')),
    ).toEqual([{ rate: 0, labelKey: 'zero' }]);
  });

  it('enforces the unique key (country, label_key, valid_from)', async () => {
    await expect(
      ds.query(
        `INSERT INTO tax_rates (country, rate, label_key, valid_from)
         VALUES ('DE', 19, 'standard', '2007-01-01')`,
      ),
    ).rejects.toThrow();
  });

  describe('admin create and close', () => {
    const admin = { id: '00000000-0000-0000-0000-000000000001' } as never;
    const client = { ipAddress: '127.0.0.1' };
    let admins: TaxRatesAdminService;

    beforeAll(async () => {
      admins = new TaxRatesAdminService(ds);
      await ds.query(
        `INSERT INTO users (id, email, password_hash, first_name, last_name)
         VALUES ($1, 'tax-admin@example.org', 'x', 'Test', 'Admin')
         ON CONFLICT DO NOTHING`,
        [(admin as { id: string }).id],
      );
    });

    afterAll(async () => {
      await ds.query(`DELETE FROM tax_rates WHERE country = 'LI'`);
      await ds.query(
        `DELETE FROM admin_audit_logs WHERE resource_type = 'tax_rate'`,
      );
      await ds.query(`DELETE FROM users WHERE email = 'tax-admin@example.org'`);
    });

    it('creates a successor against the real null-handling and closes the open row', async () => {
      await ds.query(
        `INSERT INTO tax_rates (country, rate, label_key, valid_from)
         VALUES ('LI', 8.1, 'standard', '2024-01-01')`,
      );
      const created = await admins.create(
        {
          country: 'LI',
          rate: 8.5,
          labelKey: 'standard',
          validFrom: '2099-01-01',
        },
        admin,
        client,
      );
      const rows = await ds.getRepository(TaxRate).find({
        where: { country: 'LI', labelKey: 'standard' },
        order: { validFrom: 'ASC' },
      });
      expect(rows.map((r) => [Number(r.rate), r.validTo])).toEqual([
        [8.1, '2099-01-01'],
        [8.5, null],
      ]);
      const closed = await admins.close(
        created.id,
        { validTo: '2100-01-01' },
        admin,
        client,
      );
      expect(closed.validTo).toBe('2100-01-01');
    });
  });
});
