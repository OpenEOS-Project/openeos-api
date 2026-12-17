import { CurrencyDefinition, CURRENCIES, currencyOf } from './currencies';
import { eurOnlyCountry } from './country-currency';

/**
 * Waehrung, mit der fuer eine Organisation gerechnet wird.
 *
 * Deutsche Organisationen (auch ohne Land) rechnen immer in EUR, egal was in
 * `settings.currency` steht (z. B. ein Rest der Migration
 * `AlignOrganizationCurrency` nach Geldbewegung): Cloud-TSE und DSFinV-K
 * kennen keine andere Waehrung, und Rappen-Rundung darf dort nie ankommen.
 * Deshalb ist `country` Pflicht – wer die Organisation teilweise laedt, muss
 * die Spalte mitladen.
 */
export function orgCurrency(
  org:
    | {
        country: string | null | undefined;
        settings?: { currency?: string } | null;
      }
    | null
    | undefined,
): CurrencyDefinition {
  if (eurOnlyCountry(org?.country)) return CURRENCIES.EUR;
  return currencyOf(org?.settings?.currency);
}
