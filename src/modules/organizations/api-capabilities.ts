/**
 * Was diese API kann, als Liste in jeder Organisations-Antwort
 * (`capabilities`: `GET /organizations/:id` und die anderen
 * Organisations-Antworten, `GET /device-api/organization`). Web und Kasse
 * laufen auch gegen einen API-Stand ohne eine Faehigkeit: neue Felder und
 * Endpunkte nutzen sie erst, wenn die Faehigkeit hier steht. So lassen sich
 * API und Web getrennt ausrollen und zurueckrollen.
 *
 * - `currency`: Waehrungsdefinition `currency` (Organisation, Druckauftrag)
 *   und Formate je Waehrung.
 * - `tax-rates`: `GET /organizations/:id/tax-rates` (auch `?scope=country`).
 * - `rounding`: Rundung auf den Schritt der Waehrung (CHF 0.05) durch den
 *   Server, nur bei Bargeld (Karte, SumUp, online exakt): `roundingAmount`
 *   an der Bestellung (in `total` enthalten, entsteht erst mit der
 *   Barzahlung), 400 AMOUNT_NOT_ON_STEP fuer Barbetraege ausserhalb des
 *   Schritts, Rundungszeile auf Bon, Bericht und Export.
 * - `payment-quote`: der Server nennt den Zahlbetrag
 *   (`POST /device-api/orders/quote`), `expectedTotal` und `requestId` an
 *   Sammelzahlung und Bestellung mit Zahlung (Antwort `replayed` bzw.
 *   `paymentReplayed`), 409 PAYABLE_TOTAL_MISMATCH /
 *   PAYMENT_TRANSACTION_ALREADY_BOOKED, Pruefmarkierung `reviewRequired`
 *   mit Filter und `POST …/orders/:orderId/review/resolve`. Ohne die
 *   Faehigkeit lehnt die API `expectedTotal`/`requestId` als unbekannte
 *   Felder ab (400). Nur fuer Organisationen ausserhalb von EUR angekuendigt
 *   (`capabilitiesFor`): in EUR bleibt das Kassieren wie bisher, ein
 *   mitgeschicktes `expectedTotal` zaehlt dort nicht.
 *
 * Nur ergaenzen, nie umbenennen: Clients pruefen auf den Namen.
 */
export const API_CAPABILITIES = [
  'currency',
  'tax-rates',
  'rounding',
  'payment-quote',
] as const;

export type ApiCapability = (typeof API_CAPABILITIES)[number];

/**
 * Zahlbetrag vom Server (`payment-quote`) nur ausserhalb von EUR: dort
 * rundet Bargeld (CHF 0.05) und die Kasse rechnet den Betrag nicht mehr
 * selbst. EUR-Organisationen kassieren wie bisher (Entscheidung 2026-12-17).
 */
export function paymentQuoteEnabled(currency: { code: string }): boolean {
  return currency.code !== 'EUR';
}

/** Faehigkeiten fuer eine Organisation mit dieser Waehrung. */
export function capabilitiesFor(currency: { code: string }): ApiCapability[] {
  return API_CAPABILITIES.filter(
    (capability) =>
      capability !== 'payment-quote' || paymentQuoteEnabled(currency),
  );
}
