import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Monatsdeckel (BILLING_MONTHLY_CAP_EUR): `events.billing_breakdown` haelt
 * beim Freischalten fest, wie sich der Preis auf die Kalendermonate
 * verteilt (Tage, Tage × Tagespreis, auf den Deckel angerechnet). Spaetere
 * Kaeufe im selben Monat rechnen damit; leer bei Altfaellen (dann gilt
 * Tage × Tagespreis ohne Deckel) und ohne Freischaltung.
 *
 * Neuer Protokolleintrag `event_cap_overpayment` (wird in dieser Migration
 * nicht benutzt, deshalb geht `ADD VALUE` in ihrer Transaktion). `down`
 * laesst den Enum-Wert stehen — Postgres kann ihn nicht entfernen.
 */
export class AddEventBillingBreakdown1844900000000 implements MigrationInterface {
  name = 'AddEventBillingBreakdown1844900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "billing_breakdown" jsonb`,
    );
    // Anteilige Erstattung beim Storno: was im Monatsdeckel stehen blieb.
    await queryRunner.query(
      `ALTER TABLE "event_billing_cancellations" ADD COLUMN IF NOT EXISTS "cap_retained" numeric(10,2)`,
    );
    // Protokoll: Zahlung ueber dem Monatsdeckel (gleichzeitige Zahlungsseiten).
    await queryRunner.query(
      `ALTER TYPE "admin_action" ADD VALUE IF NOT EXISTS 'event_cap_overpayment'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "event_billing_cancellations" DROP COLUMN IF EXISTS "cap_retained"`,
    );
    await queryRunner.query(
      `ALTER TABLE "events" DROP COLUMN IF EXISTS "billing_breakdown"`,
    );
  }
}
