import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Dauerbetrieb (nur eigene Installation): `events.is_permanent` kennzeichnet
 * eine Veranstaltung ohne festes Ende — Vereinsheim, Kiosk, Kantine. Solange
 * `end_date` leer ist, laeuft sie offen weiter; „Dauerbetrieb beenden“ setzt
 * ein Ende, das Kennzeichen bleibt (Herkunft fuer Listen und Berichte).
 */
export class AddPermanentEvents1844800000000 implements MigrationInterface {
  name = 'AddPermanentEvents1844800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "is_permanent" boolean NOT NULL DEFAULT false`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "events" DROP COLUMN IF EXISTS "is_permanent"`,
    );
  }
}
