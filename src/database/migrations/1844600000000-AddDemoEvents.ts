import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Demo-Veranstaltung mit Beispieldaten (DemoEventService): Kennzeichen
 * `events.is_demo` und hoechstens eine Demo je Organisation. Der Index
 * schliesst geloeschte Zeilen aus, obwohl die Demo hart geloescht wird —
 * so stoert auch eine von Hand weich geloeschte Demo kein Neuanlegen.
 */
export class AddDemoEvents1844600000000 implements MigrationInterface {
  name = 'AddDemoEvents1844600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "is_demo" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_events_one_demo_per_org"
         ON "events" ("organization_id")
         WHERE "is_demo" AND "deleted_at" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_events_one_demo_per_org"`,
    );
    await queryRunner.query(
      `ALTER TABLE "events" DROP COLUMN IF EXISTS "is_demo"`,
    );
  }
}
