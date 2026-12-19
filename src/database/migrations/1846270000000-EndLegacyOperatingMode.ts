import { MigrationInterface, QueryRunner } from 'typeorm';

/** Grund der Verlaufszeile; daran erkennt `down` die betroffenen Zeilen. */
export const END_LEGACY_REASON =
  'Ende von „Alle Funktionen (Bestand)“: es gelten die normalen Regeln';

/**
 * Ende des Bestands („Alle Funktionen (Bestand)“, 2026-12-19): Seit die
 * Cloud-TSE verfuegbar ist, gibt es keinen Bestandsschutz mehr. Jede
 * Organisation mit `operating_mode_legacy = true` bleibt in ihrer
 * Betriebsart (immer `full`), verliert aber den Bestand:
 *
 * - Deutschland ohne aktive Cloud-TSE: Bargeld gesperrt (normale Regel,
 *   `assertCashAllowed`); Karte und online gehen weiter. Auf einer eigenen
 *   Installation gibt nur `ALLOW_CASH_WITHOUT_TSE=true` Bargeld ohne TSE frei.
 * - Andere Laender: keine Aenderung.
 * - Ohne Land: wie bisher (wie andere Laender), bis ein Admin das Land
 *   festlegt; die Oberflaeche fragt Admins beim naechsten Anmelden danach.
 *
 * Verlauf: je Organisation eine Zeile `full_legacy` → `full` (durch
 * OpenEOS, wie die Umstellung 1834), `operating_mode_since` = jetzt.
 *
 * Die Spalte `operating_mode_legacy` bleibt stehen (expand/contract): beim
 * Rollout ohne Ausfallzeit lesen aeltere Instanzen sie noch. Die Anwendung
 * liest sie nicht mehr; entfernt wird sie in einem spaeteren Schritt.
 *
 * `down` stellt den Bestand fuer die Organisationen mit dieser
 * Verlaufszeile wieder her (solange sie noch in `full` sind) und loescht
 * die Zeilen.
 */
export class EndLegacyOperatingMode1846270000000 implements MigrationInterface {
  name = 'EndLegacyOperatingMode1846270000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `WITH ended AS (
         UPDATE organizations
            SET operating_mode_legacy = false,
                operating_mode_since = now(),
                updated_at = now()
          WHERE operating_mode_legacy = true
          RETURNING id, operating_mode
       )
       INSERT INTO organization_operating_mode_changes
         (organization_id, created_at, from_mode, to_mode, reason, by_support, changed_by_name)
       SELECT id, now(), 'full_legacy', operating_mode, $1, true, 'OpenEOS (Umstellung)'
         FROM ended`,
      [END_LEGACY_REASON],
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE organizations o
          SET operating_mode_legacy = true
        WHERE o.operating_mode = 'full'
          AND EXISTS (
            SELECT 1 FROM organization_operating_mode_changes c
             WHERE c.organization_id = o.id
               AND c.from_mode = 'full_legacy'
               AND c.reason = $1
          )`,
      [END_LEGACY_REASON],
    );
    await queryRunner.query(
      `DELETE FROM organization_operating_mode_changes
        WHERE from_mode = 'full_legacy' AND reason = $1`,
      [END_LEGACY_REASON],
    );
  }
}
