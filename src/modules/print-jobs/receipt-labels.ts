import type { OrganizationSettings } from '../../database/entities/organization.entity';
import { taxMasterData } from '../dsfinvk/dsfinvk-master';

/**
 * Zahlart auf Bon und Gegenbeleg. Der Bon ist deutsch (wie die
 * Vorlagen); der Druckauftrag traegt daneben weiter den Rohwert
 * `payment_method`, damit eigene Vorlagen danach verzweigen koennen.
 */
export const PAYMENT_LABELS: Readonly<Record<string, string>> = {
  cash: 'Bar',
  card: 'Karte',
  sumup_terminal: 'Karte (SumUp)',
  sumup_online: 'Online (SumUp)',
  // Nachdruck frueherer PayPal-Zahlungen (Anbindung seit 1.8 entfernt).
  paypal: 'PayPal',
  google_pay: 'Google Pay',
  apple_pay: 'Apple Pay',
  tokens: 'Wertmarken',
  // Testzahlungen: simuliert, ausdruecklich ohne Geld.
  test_cash: 'Bar (Test – kein Geld)',
  test_card: 'Karte (Test – kein Geld)',
};

/** Anzeigename einer Zahlart; Unbekanntes bleibt wie geliefert. */
export function paymentMethodLabel(
  method: string | null | undefined,
): string | undefined {
  if (!method) return undefined;
  return PAYMENT_LABELS[method] ?? method;
}

/**
 * Anschrift im Bonkopf: „Straße, PLZ Ort“ aus den vorhandenen Teilen.
 * Fehlende oder leere Teile fallen weg (keine „undefined“ und keine
 * verwaisten Kommas); ohne jeden Teil `undefined`, dann druckt die Vorlage
 * keine Zeile.
 */
export function formatOrganizationAddress(
  address:
    | Partial<NonNullable<OrganizationSettings['address']>>
    | null
    | undefined,
): string | undefined {
  if (!address || typeof address !== 'object') return undefined;
  const part = (value: unknown) =>
    typeof value === 'string' || typeof value === 'number'
      ? String(value).trim()
      : '';
  const street = part(address.street);
  const place = [part(address.zip), part(address.city)]
    .filter(Boolean)
    .join(' ');
  const text = [street, place].filter(Boolean).join(', ');
  return text || undefined;
}

/**
 * `organization`-Block im Druckauftrag (Kopf von Bon und Gegenbeleg).
 *
 * Auf jeden Kassenbeleg gehoeren vollstaendiger Name und Anschrift des
 * leistenden Unternehmers (§ 6 Satz 1 Nr. 1 KassenSichV). Die Anschrift
 * kommt aus denselben Stammdaten wie DSFinV-K und Kassenmeldung
 * (`taxMasterData`: Kontaktdaten der Organisation, sonst die aeltere
 * `settings.address`). `legal_name` nur, wenn der offizielle Name
 * (Steuerangaben) vom Anzeigenamen abweicht. Ohne Anschrift faellt die
 * Zeile weg (keine leeren Zeilen).
 */
export function organizationPrintBlock(org: {
  name: string;
  settings?: Partial<OrganizationSettings> | null;
}): { name: string; legal_name?: string; address?: string; phone?: string } {
  const phone = org.settings?.contact?.phone?.trim();
  const master = taxMasterData({
    name: org.name,
    settings: (org.settings ?? {}) as OrganizationSettings,
  });
  const legalName = master.legalName.trim();
  return {
    name: org.name,
    legal_name:
      legalName && legalName !== org.name.trim() ? legalName : undefined,
    address: formatOrganizationAddress({
      street: master.street,
      zip: master.zip,
      city: master.city,
    }),
    phone: phone || undefined,
  };
}
