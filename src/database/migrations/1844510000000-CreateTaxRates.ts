import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Umsatzsteuersaetze wandern aus `common/constants/tax-rates.ts` in die
 * Tabelle `tax_rates` (mit Gueltigkeit, `valid_to` ausschliesslich).
 *
 * - DE: wie bisher 19 / 7 / 0, seit 2007-01-01, unbefristet.
 * - CH: 8,1 % Normalsatz und 2,6 % reduziert seit 2024-01-01; 3,8 %
 *   Sondersatz (Beherbergung) seit 2024-01-01 bis einschliesslich
 *   2027-12-31 (`valid_to` 2028-01-01). Die Schweiz kennt keinen 0-%-Satz:
 *   `exempt` (0) steht fuer nicht Steuerpflichtige, gedruckt wird dafuer
 *   kein Satz.
 */
export class CreateTaxRates1844510000000 implements MigrationInterface {
  name = 'CreateTaxRates1844510000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS tax_rates (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        country char(2) NOT NULL,
        rate decimal(5,2) NOT NULL,
        label_key varchar(20) NOT NULL,
        valid_from date NOT NULL,
        valid_to date,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_tax_rates_country_label_from"
          UNIQUE (country, label_key, valid_from)
      )
    `);
    await queryRunner.query(`
      INSERT INTO tax_rates (country, rate, label_key, valid_from, valid_to)
      VALUES
        ('DE', 19, 'standard', '2007-01-01', NULL),
        ('DE', 7, 'reduced', '2007-01-01', NULL),
        ('DE', 0, 'zeroNotTaxable', '2007-01-01', NULL),
        ('CH', 8.1, 'standard', '2024-01-01', NULL),
        ('CH', 2.6, 'reduced', '2024-01-01', NULL),
        ('CH', 3.8, 'special', '2024-01-01', '2028-01-01'),
        ('CH', 0, 'exempt', '2024-01-01', NULL)
      ON CONFLICT (country, label_key, valid_from) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS tax_rates`);
  }
}
