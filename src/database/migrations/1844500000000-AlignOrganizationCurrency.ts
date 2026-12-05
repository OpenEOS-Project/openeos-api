import { Logger } from '@nestjs/common';
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Die Waehrung einer Organisation folgt ihrem Land: `settings.currency` ist
 * `CHF` fuer die Schweiz, sonst `EUR`. Bestandsorganisationen werden hier
 * angeglichen (die betroffenen IDs stehen im Log), und der Admin-Protokoll-
 * Typ bekommt die Aktion `organization_currency_override` (Super-Admin setzt
 * die Waehrung abweichend vom Land).
 *
 * Zur manuellen Pruefung, nicht Teil der Migration (nur lesend): bereits
 * abgerechnete Rechnungen oder Stornos mit einer anderen Waehrung als EUR.
 *
 *   SELECT id, organization_id, currency FROM invoices
 *    WHERE currency <> 'EUR';
 *   SELECT id, organization_id, currency FROM event_billing_cancellations
 *    WHERE currency <> 'EUR';
 *
 * `down` tut nichts: die frueheren Werte sind nicht gespeichert, und eine
 * zum Land passende Waehrung ist auch nach dem Zurueckrollen richtig.
 */
export class AlignOrganizationCurrency1844500000000 implements MigrationInterface {
  name = 'AlignOrganizationCurrency1844500000000';

  private readonly logger = new Logger('AlignOrganizationCurrency');

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ALTER TYPE ADD VALUE cannot run inside a transaction in PostgreSQL
    await queryRunner.commitTransaction();
    await queryRunner.query(
      `ALTER TYPE "admin_action" ADD VALUE IF NOT EXISTS 'organization_currency_override'`,
    );
    await queryRunner.startTransaction();

    const changed = (await queryRunner.query(
      `UPDATE "organizations"
          SET "settings" = jsonb_set(
                COALESCE("settings", '{}'::jsonb),
                '{currency}',
                to_jsonb(CASE upper("country") WHEN 'CH' THEN 'CHF' ELSE 'EUR' END)
              )
        WHERE coalesce("settings"->>'currency', '') <>
              CASE upper(coalesce("country", '')) WHEN 'CH' THEN 'CHF' ELSE 'EUR' END
          AND coalesce("settings"->>'currencyOverride', 'false') <> 'true'
        RETURNING "id"`,
    )) as { id: string }[];
    this.logger.log(
      `Aligned currency of ${changed.length} organizations: ${changed
        .map((row) => row.id)
        .join(', ')}`,
    );
  }

  public async down(): Promise<void> {
    // Bewusst leer, siehe Kopfkommentar.
  }
}
