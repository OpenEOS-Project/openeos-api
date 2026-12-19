import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Nachschau-Mappe (Seite „Cloud-TSE“): Protokolleintraege fuer das
 * Herunterladen der Mappe (ZIP) und der Verfahrensdokumentation (PDF).
 * Die Werte werden in dieser Migration nicht benutzt, deshalb geht
 * `ADD VALUE` in ihrer Transaktion. `down` laesst sie stehen — Postgres
 * kann Enum-Werte nicht entfernen.
 */
export class AddNachschauMappeAudit1846300000000 implements MigrationInterface {
  name = 'AddNachschauMappeAudit1846300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "admin_action" ADD VALUE IF NOT EXISTS 'nachschau_mappe_exported'`,
    );
    await queryRunner.query(
      `ALTER TYPE "admin_action" ADD VALUE IF NOT EXISTS 'verfahrensdokumentation_exported'`,
    );
  }

  public async down(): Promise<void> {
    // Enum-Werte bleiben stehen.
  }
}
