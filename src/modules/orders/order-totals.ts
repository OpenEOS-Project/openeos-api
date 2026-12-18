import { roundToStep, type CurrencyDefinition } from '../../common/currency';
import type { Order } from '../../database/entities/order.entity';
import { PaymentMethod } from '../../database/entities/payment.entity';

/** Auf Rappen/Cent (tolerant gegen Gleitkomma-Rauschen wie 12.325). */
const toCents = (value: number): number =>
  Math.round(roundToStep(value, 0.01) * 100);

/**
 * Zahlbetrag vor Rundung und Trinkgeld: Waren abzueglich Rabatt, plus
 * Pfand und Servicegebuehr — das, was gerundet wird (Design §3).
 */
export function payableBeforeRounding(
  o: Pick<Order, 'subtotal' | 'discountAmount' | 'pfandTotal' | 'serviceFee'>,
): number {
  return (
    toCents(
      Number(o.subtotal || 0) -
        Number(o.discountAmount || 0) +
        Number(o.pfandTotal || 0) +
        Number(o.serviceFee || 0),
    ) / 100
  );
}

/**
 * Zahlarten, die auf den Schritt der Waehrung runden: nur Bargeld (und
 * „Bar (Test)“, das Bargeld nachbildet). In der Schweiz wird nur bar auf
 * 5 Rappen gerundet; Karte, SumUp, Online-Zahlung und alles andere wird
 * auf den Rappen genau belastet (Design §3).
 */
export function roundsToCashStep(
  method: PaymentMethod | string | null | undefined,
): boolean {
  return method === PaymentMethod.CASH || method === PaymentMethod.TEST_CASH;
}

/** Dieselbe Waehrung ohne Rundung (Schritt 0,01). */
export function exactCurrency(
  currency: CurrencyDefinition,
): CurrencyDefinition {
  return currency.roundingStep <= 0.01
    ? currency
    : { ...currency, roundingStep: 0.01 };
}

/**
 * Waehrung, mit der eine Zahlung dieser Zahlart rechnet: Bargeld mit dem
 * Schritt der Waehrung (CHF 0.05), jede andere Zahlart exakt. EUR bleibt
 * EUR.
 */
export function currencyForPayment(
  currency: CurrencyDefinition,
  method: PaymentMethod | string | null | undefined,
): CurrencyDefinition {
  return roundsToCashStep(method) ? currency : exactCurrency(currency);
}

/**
 * Rundung, wenn `remaining` bar beglichen wird (Cent): auf den Schritt der
 * Waehrung gerundeter Rest minus Rest. EUR und unbare Zahlarten: 0.
 */
export function cashRoundingCents(
  remaining: number,
  currency: CurrencyDefinition,
  method: PaymentMethod | string | null | undefined,
): number {
  if (!roundsToCashStep(method)) return 0;
  const exact = toCents(remaining);
  return toCents(roundToStep(exact / 100, currency.roundingStep)) - exact;
}

/**
 * Rundung einer Barzahlung an der Bestellung buchen: `roundingAmount` und
 * `total` aendern sich um `deltaCents` (die Rundung gehoert zum Zahlbetrag,
 * nicht zum Trinkgeld). Die Steuer rechnet der Aufrufer danach neu.
 */
export function addOrderRounding(
  order: Pick<Order, 'roundingAmount' | 'total'>,
  deltaCents: number,
): void {
  if (deltaCents === 0) return;
  order.roundingAmount =
    (toCents(Number(order.roundingAmount || 0)) + deltaCents) / 100;
  order.total = (toCents(Number(order.total || 0)) + deltaCents) / 100;
}

/**
 * Summe der Bestellung ohne neue Rundung: `total` = Zahlbetrag + schon
 * gebuchte Rundung (aus Barzahlungen) + Trinkgeld. Fuer jede Stelle, die
 * eine Bestellsumme bildet oder aendert, bevor bezahlt wird (Anlegen,
 * Positionen, Shop): neue Bestellungen sind exakt, gerundet wird erst,
 * wenn bar kassiert wird (Design §3). Ohne Rundung genau wie bisher.
 */
export function applyOrderTotal(order: Order): void {
  const payableCents = toCents(payableBeforeRounding(order));
  // Ohne Zahlbetrag (alles storniert) bleibt keine Rundung stehen.
  const roundingCents =
    payableCents === 0 ? 0 : toCents(Number(order.roundingAmount || 0));
  order.roundingAmount = roundingCents / 100;
  order.total =
    (payableCents + roundingCents + toCents(Number(order.tipAmount || 0))) /
    100;
}

/**
 * 5-Rappen-Rundung der ganzen Bestellung (Design §3): rundet den Zahlbetrag
 * vor Trinkgeld kaufmaennisch (halb weg von null) auf den Schritt der
 * Waehrung, haelt die Differenz in `roundingAmount` fest und setzt
 * `total` = Zahlbetrag + Rundung + Trinkgeld. Nur fuer bar bezahlte
 * Bestellungen (Storno/Erstattung danach); vor der Zahlung gilt
 * `applyOrderTotal`. EUR (Schritt 0,01) rundet nichts: `roundingAmount` 0,
 * `total` wie bisher.
 */
export function applyOrderRounding(
  order: Order,
  currency: CurrencyDefinition,
): void {
  const payableCents = toCents(payableBeforeRounding(order));
  const roundedCents = toCents(
    roundToStep(payableCents / 100, currency.roundingStep),
  );
  const roundingCents = roundedCents - payableCents;
  order.roundingAmount = roundingCents / 100;
  order.total = (roundedCents + toCents(Number(order.tipAmount || 0))) / 100;
}

/**
 * Einzelzahlung gegen den offenen Rest (Design §3): Rundung in Cent, die
 * mit dieser Zahlung an der Bestellung zu buchen ist. Nur Bargeld (CHF),
 * das genau den auf 0.05 gerundeten Rest bringt, begleicht die Bestellung
 * mit Rundung (Rest 7.33 → bar 7.35, Rundung +0.02; Rest 7.32 → bar 7.30,
 * Rundung −0.02). Sonst 0: Karte zahlt exakt, ein barer Teilbetrag liegt
 * auf dem Schritt und rundet nichts.
 */
export function cashSettlementRoundingCents(
  amount: number,
  remaining: number,
  currency: CurrencyDefinition,
  method: PaymentMethod | string | null | undefined,
): number {
  const delta = cashRoundingCents(remaining, currency, method);
  if (delta === 0) return 0;
  return toCents(amount) === toCents(remaining) + delta ? delta : 0;
}
