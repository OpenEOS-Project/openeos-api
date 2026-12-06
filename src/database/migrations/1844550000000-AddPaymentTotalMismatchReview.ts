import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Vom Server genannter Zahlbetrag (Design §3): passt der Betrag einer schon
 * belasteten Karte nicht zum Zahlbetrag, wird gebucht wie belastet und zur
 * Pruefung markiert.
 *
 * - `admin_action` bekommt `payment_total_mismatch` (System-Eintrag im
 *   Protokoll der Organisation) und `payment_review_resolved` (Pruefung
 *   erledigt).
 * - `orders.metadata` (jsonb, Standard `{}`) traegt `reviewRequired`.
 *
 * `down` entfernt nur die Spalte: Enum-Werte lassen sich in PostgreSQL nicht
 * entfernen.
 */
export class AddPaymentTotalMismatchReview1844550000000 implements MigrationInterface {
  name = 'AddPaymentTotalMismatchReview1844550000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ALTER TYPE ADD VALUE cannot run inside a transaction in PostgreSQL
    await queryRunner.commitTransaction();
    for (const value of ['payment_total_mismatch', 'payment_review_resolved']) {
      await queryRunner.query(
        `ALTER TYPE "admin_action" ADD VALUE IF NOT EXISTS '${value}'`,
      );
    }
    await queryRunner.startTransaction();
    await queryRunner.query(
      `ALTER TABLE orders ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE orders DROP COLUMN IF EXISTS metadata`,
    );
  }
}
