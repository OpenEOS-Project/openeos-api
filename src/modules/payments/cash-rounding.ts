import { assertOnStep, type CurrencyDefinition } from '../../common/currency';
import { vatRulesFor } from '../../common/vat/country-vat-rules';
import type { Order } from '../../database/entities/order.entity';
import type { Organization } from '../../database/entities/organization.entity';
import {
  addOrderRounding,
  cashSettlementRoundingCents,
  roundsToCashStep,
} from '../orders/order-totals';
import {
  orderTaxTotal,
  type ReceiptTaxItem,
} from '../print-jobs/receipt-tax.util';
import { serviceFeeOf } from '../refunds/refund-calc';

/*
 * 5-Rappen-Rundung nur bei Bargeld (Design §3): Bestellungen sind exakt,
 * bis eine Barzahlung sie (ganz oder mit einem Teil nach Positionen)
 * begleicht. Die Differenz zwischen bar kassiertem und geschuldetem Betrag
 * wird dann Rundung der Bestellung (`roundingAmount`, in `total` und in der
 * Steuer, zum groessten Satz). Karte, SumUp, online und alle anderen
 * Zahlarten werden exakt belastet.
 */

/**
 * Rundung an der Bestellung buchen und die enthaltene Steuer neu rechnen
 * (Rundung zum groessten Satz, wie auf dem Bon).
 */
export function bookOrderRounding(
  order: Order,
  deltaCents: number,
  items: ReceiptTaxItem[],
  organization: Pick<Organization, 'country' | 'settings'> | null,
): void {
  if (deltaCents === 0) return;
  addOrderRounding(order, deltaCents);
  order.taxTotal = orderTaxTotal(
    items,
    order.discountAmount,
    organization?.settings?.vatExempt,
    vatRulesFor(organization?.country),
    serviceFeeOf(order),
    order.roundingAmount,
  );
}

/**
 * Einzelzahlung (Kasse und Verwaltung) pruefen: Bargeld (CHF) liegt auf
 * dem Schritt, ausser es begleicht den Rest gerundet (dann ist der Betrag
 * ohnehin auf dem Schritt); erhaltenes Bargeld ebenso. Karte und andere
 * Zahlarten: jeder Rappenbetrag. Liefert die zu buchende Rundung in Cent
 * (0, wenn die Zahlung nicht bar mit Rundung begleicht) — ein offener
 * Betrag, der nicht auf 0.05 endet, bleibt so zahlbar: bar gerundet, mit
 * Karte exakt.
 */
export function checkSinglePayment(
  dto: { amount: number; amountReceived?: number; paymentMethod: string },
  remaining: number,
  currency: CurrencyDefinition,
): number {
  if (!roundsToCashStep(dto.paymentMethod)) return 0;
  assertOnStep(dto.amount, currency, 'amount');
  if (dto.amountReceived !== undefined) {
    assertOnStep(dto.amountReceived, currency, 'amountReceived');
  }
  return cashSettlementRoundingCents(
    dto.amount,
    remaining,
    currency,
    dto.paymentMethod,
  );
}
