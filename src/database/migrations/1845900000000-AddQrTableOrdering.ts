import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tisch-QR-Bestellung ueber den Shop (nur hinzufuegend):
 *
 * - `qr_codes.table_id`: der Tisch hinter einem Tisch-QR-Code. Die Shop-
 *   Bestellung nimmt die aktuelle Bezeichnung des Tisches; wird der Tisch
 *   geloescht, bleibt der Code mit seiner gespeicherten Tischnummer stehen.
 * - `shop_checkouts.qr_code_id`: ueber welchen Tisch-QR-Code der Gast
 *   bestellt hat (Bestellung bekommt dann den Kanal „QR-Bestellung“).
 */
export class AddQrTableOrdering1845900000000 implements MigrationInterface {
  name = 'AddQrTableOrdering1845900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE qr_codes
        ADD COLUMN IF NOT EXISTS table_id uuid NULL
          REFERENCES dining_tables(id) ON DELETE SET NULL
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_qr_codes_table_id" ON qr_codes (table_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_qr_codes_code" ON qr_codes (code)`,
    );
    await queryRunner.query(`
      ALTER TABLE shop_checkouts
        ADD COLUMN IF NOT EXISTS qr_code_id uuid NULL
          REFERENCES qr_codes(id) ON DELETE SET NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE shop_checkouts DROP COLUMN IF EXISTS qr_code_id`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_qr_codes_code"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_qr_codes_table_id"`);
    await queryRunner.query(
      `ALTER TABLE qr_codes DROP COLUMN IF EXISTS table_id`,
    );
  }
}
