import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Long-term archive (docs/archive.md): one row per retained file (TSE
 * export, DSFinV-K export, Kassenmeldung receipt) and its copy in the
 * S3-compatible object storage. Additive only; the table stays empty while
 * the archive is not configured.
 */
export class AddArchiveObjects1846000000000 implements MigrationInterface {
  name = 'AddArchiveObjects1846000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS archive_objects (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        kind varchar(30) NOT NULL
          CONSTRAINT "CHK_archive_objects_kind" CHECK (kind IN ('tse_export', 'dsfinvk_closing', 'tax_office_receipt')),
        source_id uuid NOT NULL,
        organization_id uuid NOT NULL,
        event_id uuid NULL,
        period_from timestamp with time zone NULL,
        period_to timestamp with time zone NULL,
        area varchar(40) NOT NULL,
        local_path text NOT NULL,
        object_key text NOT NULL,
        bucket varchar(255) NOT NULL,
        sha256 char(64) NULL,
        size_bytes bigint NULL,
        status varchar(20) NOT NULL DEFAULT 'pending'
          CONSTRAINT "CHK_archive_objects_status" CHECK (status IN ('pending', 'uploaded', 'failed')),
        attempts int NOT NULL DEFAULT 0,
        next_attempt_at timestamp with time zone NULL,
        locked_until timestamp with time zone NULL,
        last_error text NULL,
        uploaded_at timestamp with time zone NULL,
        retain_until timestamp with time zone NULL,
        lock_mode varchar(20) NULL,
        version_id varchar(255) NULL,
        etag varchar(255) NULL,
        local_deleted_at timestamp with time zone NULL,
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        updated_at timestamp with time zone NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_archive_objects_source" ON archive_objects (kind, source_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_archive_objects_due" ON archive_objects (status, next_attempt_at)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_archive_objects_org" ON archive_objects (organization_id, created_at)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Rows describe retained fiscal files: refuse to drop a non-empty table.
    const [row] = (await queryRunner.query(
      `SELECT count(*)::int AS n FROM archive_objects`,
    )) as { n: number }[];
    if (row && Number(row.n) > 0) {
      throw new Error(
        'archive_objects is not empty – refusing to drop it (retention obligation)',
      );
    }
    await queryRunner.query(`DROP TABLE IF EXISTS archive_objects`);
  }
}
