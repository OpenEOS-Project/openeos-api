import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Unbestaetigte Konten: hoechstens eine Erinnerung je Konto, auch wenn zwei
 * Instanzen gleichzeitig laufen. Ausserdem merkt sich das Konto, dass beim
 * ersten Anmeldelink das Passwort der Registrierung entfallen ist, damit die
 * Oberflaeche um ein neues bitten kann.
 */
export class AddSignupProtection1846600000000 implements MigrationInterface {
  name = 'AddSignupProtection1846600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS password_dropped_at timestamp with time zone`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_retention_notices_unconfirmed"
         ON retention_notices (subject_id) WHERE kind = 'unconfirmed_account'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_retention_notices_unconfirmed"`,
    );
    await queryRunner.query(
      `ALTER TABLE users DROP COLUMN IF EXISTS password_dropped_at`,
    );
  }
}
