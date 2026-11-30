import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Angaben fuer die Mitteilung nach § 146a Abs. 4 AO (Entscheidung
 * 2026-11-30, Uebermittlung spaeter selbst ueber ERiC):
 *
 * - `tax_notification_mandates`: Auftrag an OpenEOS zur Uebermittlung,
 *   je Erteilung/Widerruf eine Zeile (wer, wann, IP, Browser, Fassung,
 *   Wortlaut). Pruefregeln fuer `action`, `context` und `version`.
 * - `events.venue`: abweichender Festort (Betriebsstaette) einer
 *   Veranstaltung `{ name, street, zip, city }`; NULL = Anschrift der
 *   Organisation.
 *
 * Bundesland (`settings.taxState`) und W-IdNr. (`settings.wIdNr`) stehen
 * in den Organisationseinstellungen (jsonb, keine Spalte).
 */
export class AddTaxNotificationData1844500000000 implements MigrationInterface {
  name = 'AddTaxNotificationData1844500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS tax_notification_mandates (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id uuid NULL REFERENCES organizations(id) ON DELETE SET NULL,
        organization_name varchar(200) NULL,
        action varchar(10) NOT NULL
          CONSTRAINT "CHK_tax_notification_mandates_action" CHECK (action IN ('granted', 'revoked')),
        version varchar(10) NOT NULL
          CONSTRAINT "CHK_tax_notification_mandates_version" CHECK (version ~ '^\\d{4}-\\d{2}-\\d{2}$'),
        text text NOT NULL,
        context varchar(20) NOT NULL
          CONSTRAINT "CHK_tax_notification_mandates_context" CHECK (context IN ('purchase', 'settings')),
        event_id uuid NULL REFERENCES events(id) ON DELETE SET NULL,
        user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,
        user_email varchar(255) NOT NULL,
        ip_address varchar(45) NULL,
        user_agent varchar(500) NULL,
        created_at timestamp with time zone NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_tax_notification_mandates_org" ON tax_notification_mandates (organization_id, created_at)`,
    );
    await queryRunner.query(
      `ALTER TABLE events ADD COLUMN IF NOT EXISTS venue jsonb NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE events DROP COLUMN IF EXISTS venue`);
    await queryRunner.query(`DROP TABLE IF EXISTS tax_notification_mandates`);
  }
}
