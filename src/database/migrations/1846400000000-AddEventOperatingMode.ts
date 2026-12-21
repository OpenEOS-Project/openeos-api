import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Betriebsart je Veranstaltung (event-operating-mode.ts). Nur Zusaetze
 * (expand/contract): die vorherige API-Version laeuft auf dem neuen Schema
 * weiter, weil beide Spalten leer sein duerfen und sie weiter
 * `organizations.operating_mode` liest.
 *
 * - `events.operating_mode`: NULL = Vorgabe der Organisation (nur fuer
 *   Zeilen, die eine aeltere Instanz waehrend des Rollouts anlegt; vor
 *   jedem Wechsel der Vorgabe werden sie festgeschrieben).
 * - Bestand (auch geloeschte Veranstaltungen, dort gehen Erstattungen
 *   weiter) bekommt die heutige Betriebsart der Organisation — es aendert
 *   sich fuer niemanden etwas.
 * - `event_operating_mode_changes`: Verlauf je Veranstaltung. Eigene
 *   Tabelle, damit aeltere Instanzen Wechsel einer Veranstaltung nicht als
 *   Wechsel der Organisation lesen.
 */
export class AddEventOperatingMode1846400000000 implements MigrationInterface {
  name = 'AddEventOperatingMode1846400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE events
         ADD COLUMN IF NOT EXISTS operating_mode varchar(20) NULL,
         ADD COLUMN IF NOT EXISTS operating_mode_since timestamp with time zone NULL`,
    );
    await queryRunner.query(
      `UPDATE events e
          SET operating_mode = o.operating_mode,
              operating_mode_since = o.operating_mode_since
         FROM organizations o
        WHERE o.id = e.organization_id AND e.operating_mode IS NULL`,
    );
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS event_operating_mode_changes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        created_at timestamp with time zone NOT NULL DEFAULT now(),
        organization_id uuid NOT NULL
          REFERENCES organizations(id) ON DELETE CASCADE,
        event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        event_name varchar(255) NOT NULL,
        from_mode varchar(20) NULL,
        to_mode varchar(20) NOT NULL,
        changed_by_user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,
        changed_by_name varchar(255) NULL,
        ip_address varchar(45) NULL,
        user_agent varchar(500) NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_event_operating_mode_changes_org_created"
         ON event_operating_mode_changes (organization_id, created_at)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_event_operating_mode_changes_event"
         ON event_operating_mode_changes (event_id)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS event_operating_mode_changes`,
    );
    await queryRunner.query(
      `ALTER TABLE events
         DROP COLUMN IF EXISTS operating_mode_since,
         DROP COLUMN IF EXISTS operating_mode`,
    );
  }
}
