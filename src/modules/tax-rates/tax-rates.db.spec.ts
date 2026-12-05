import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import * as path from 'path';
import { DataSource } from 'typeorm';

import { TaxRate } from '../../database/entities/tax-rate.entity';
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
});
