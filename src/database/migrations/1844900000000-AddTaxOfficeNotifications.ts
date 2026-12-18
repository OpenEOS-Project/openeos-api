import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Kassenmeldung (§ 146a Abs. 4 AO) ueber ein Plugin:
 *
 * - `tax_office_notifications`: Outbox je Mitteilung einer Betriebsstaette
 *   mit Status, Frist, Versuchen, Referenz der Behoerde (Transferticket) und
 *   Uebertragungsprotokoll (private Ablage).
 * - `provider_notice_acknowledgements`: bestaetigte Hinweise eines Plugins
 *   (z. B. Datenschutz-Informationen der Steuerverwaltung).
 *
 * Die Rechtsform steht in `settings.legalForm` (jsonb, keine Spalte).
 */
export class AddTaxOfficeNotifications1844900000000 implements MigrationInterface {
  name = 'AddTaxOfficeNotifications1844900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS tax_office_notifications (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
        establishment_key varchar(300) NOT NULL,
        kind varchar(20) NOT NULL
          CONSTRAINT "CHK_tax_office_notifications_kind" CHECK (kind IN ('registration', 'change', 'deregistration')),
        status varchar(20) NOT NULL
          CONSTRAINT "CHK_tax_office_notifications_status" CHECK (status IN ('pending', 'blocked', 'submitting', 'submitted', 'failed', 'superseded')),
        blocked_reason varchar(40) NULL,
        reasons jsonb NOT NULL DEFAULT '[]',
        payload jsonb NOT NULL,
        payload_hash varchar(64) NOT NULL,
        semantic_hash varchar(64) NOT NULL,
        due_at timestamp with time zone NOT NULL,
        attempts int NOT NULL DEFAULT 0,
        next_attempt_at timestamp with time zone NULL,
        locked_until timestamp with time zone NULL,
        last_error_code varchar(60) NULL,
        last_error_message text NULL,
        last_error_at timestamp with time zone NULL,
        issues jsonb NOT NULL DEFAULT '[]',
        provider varchar(20) NULL,
        provider_reference varchar(100) NULL,
        provider_submission_id varchar(64) NULL,
        provider_response jsonb NULL,
        test_mode boolean NULL,
        submitted_at timestamp with time zone NULL,
        receipt_path varchar(300) NULL,
        receipt_sha256 varchar(64) NULL,
        alerted_at timestamp with time zone NULL,
        triggered_by_user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        updated_at timestamp with time zone NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_tax_office_notifications_org" ON tax_office_notifications (organization_id, created_at)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_tax_office_notifications_due" ON tax_office_notifications (status, next_attempt_at)`,
    );
    // Je Betriebsstaette hoechstens eine offene Mitteilung.
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_tax_office_notifications_open" ON tax_office_notifications (organization_id, establishment_key) WHERE status IN ('pending', 'blocked', 'submitting', 'failed')`,
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS provider_notice_acknowledgements (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NULL REFERENCES organizations(id) ON DELETE SET NULL,
        provider varchar(30) NOT NULL,
        notice_id varchar(80) NOT NULL,
        notice_version varchar(40) NOT NULL,
        body_sha256 varchar(64) NOT NULL,
        title varchar(300) NOT NULL,
        user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,
        user_email varchar(255) NOT NULL,
        ip_address varchar(45) NULL,
        user_agent varchar(500) NULL,
        created_at timestamp with time zone NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_provider_notice_ack_org" ON provider_notice_acknowledgements (organization_id, provider, notice_id)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS provider_notice_acknowledgements`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS tax_office_notifications`);
  }
}
