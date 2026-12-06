import { Logger } from '@nestjs/common';
import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Die Waehrung einer Organisation folgt ihrem Land: `settings.currency` ist
 * `CHF` fuer die Schweiz, sonst `EUR`. Bestandsorganisationen werden hier
 * angeglichen (die betroffenen IDs stehen mit alter und neuer Waehrung im
 * Log). Organisationen, bei denen schon Geld gebucht ist (nicht-test
 * Zahlungen, Wertmarken-Buchungen, Pfand-Rueckgaben, Kassenbuch), bleiben
 * unveraendert und stehen als "manuelle Entscheidung noetig" im Log. Der
 * Admin-Protokoll-Typ bekommt die Aktion `organization_currency_override`
 * (Super-Admin setzt die Waehrung abweichend vom Land).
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

    // Massgeblich ist die wirksame Waehrung: ohne `settings.currency` gilt
    // EUR. Organisationen mit schon gebuchtem Geld (gleiche Definition wie
    // `OrganizationsService.hasMoneyMovement`) werden nicht umgestellt,
    // sondern nur gemeldet: dort muss jemand bewusst entscheiden.
    const candidates = (await queryRunner.query(
      `SELECT o."id",
              coalesce(o."settings"->>'currency', 'EUR') AS "current",
              CASE upper(coalesce(o."country", '')) WHEN 'CH' THEN 'CHF' ELSE 'EUR' END AS "expected",
              (
                EXISTS (
                  SELECT 1 FROM payments p
                    JOIN orders ord ON ord.id = p.order_id
                   WHERE ord.organization_id = o.id
                     AND p.payment_method NOT IN ('test_cash', 'test_card')
                )
                OR EXISTS (
                  SELECT 1 FROM token_transactions t
                   WHERE t.organization_id = o.id AND t.is_test = false
                )
                OR EXISTS (
                  SELECT 1 FROM pfand_returns pr
                   WHERE pr.organization_id = o.id AND pr.is_test = false
                )
                OR EXISTS (
                  SELECT 1 FROM cashbook_entries c WHERE c.organization_id = o.id
                )
              ) AS "moved"
         FROM "organizations" o
        WHERE coalesce(o."settings"->>'currency', 'EUR') <>
              CASE upper(coalesce(o."country", '')) WHEN 'CH' THEN 'CHF' ELSE 'EUR' END
          AND coalesce(o."settings"->>'currencyOverride', 'false') <> 'true'`,
    )) as { id: string; current: string; expected: string; moved: boolean }[];

    const changed: string[] = [];
    const skipped: string[] = [];
    for (const row of candidates) {
      if (row.moved) {
        skipped.push(`${row.id} (${row.current}, erwartet ${row.expected})`);
        continue;
      }
      await queryRunner.query(
        `UPDATE "organizations"
            SET "settings" = jsonb_set(
                  COALESCE("settings", '{}'::jsonb), '{currency}', to_jsonb($2::text)
                )
          WHERE "id" = $1`,
        [row.id, row.expected],
      );
      changed.push(`${row.id} (${row.current} -> ${row.expected})`);
    }
    this.logger.log(
      `Aligned currency of ${changed.length} organizations: ${changed.join(', ')}`,
    );
    if (skipped.length > 0) {
      this.logger.warn(
        `Currency of ${skipped.length} organizations needs a manual decision ` +
          `(money already booked): ${skipped.join(', ')}`,
      );
    }
  }

  public async down(): Promise<void> {
    // Bewusst leer, siehe Kopfkommentar.
  }
}
