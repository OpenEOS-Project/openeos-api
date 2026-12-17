import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Kassenmeldung reminders: when a notification waits for data from the
 * organization (legal form, ELSTER privacy notice, …), its admins get an
 * email at most every few days. `reminded_at` is the last reminder for the
 * row. Additive only.
 */
export class AddTaxOfficeNotificationReminder1846050000000 implements MigrationInterface {
  name = 'AddTaxOfficeNotificationReminder1846050000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tax_office_notifications ADD COLUMN IF NOT EXISTS reminded_at timestamp with time zone NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tax_office_notifications DROP COLUMN IF EXISTS reminded_at`,
    );
  }
}
