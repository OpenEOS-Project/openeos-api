import type { Repository } from 'typeorm';

import type { TaxRate } from '../../../database/entities/tax-rate.entity';
import { TaxRatesService } from '../tax-rates.service';

/**
 * Nur fuer Tests: der echte `TaxRatesService` ueber den Zeilen der
 * Migration `CreateTaxRates1844510000000` (ohne Datenbank). So pruefen
 * Specs die echte Logik (Gueltigkeit, steuerbefreit, ohne Land) statt
 * eines Mocks, der die Antwort schon kennt.
 */
export const SEEDED_TAX_RATES: readonly TaxRate[] = [
  ['DE', 19, 'standard', '2007-01-01', null],
  ['DE', 7, 'reduced', '2007-01-01', null],
  ['DE', 0, 'zeroNotTaxable', '2007-01-01', null],
  ['CH', 8.1, 'standard', '2024-01-01', null],
  ['CH', 2.6, 'reduced', '2024-01-01', null],
  ['CH', 3.8, 'special', '2024-01-01', '2028-01-01'],
  ['CH', 0, 'exempt', '2024-01-01', null],
].map(
  ([country, rate, labelKey, validFrom, validTo]) =>
    ({ country, rate, labelKey, validFrom, validTo }) as TaxRate,
);

export function seededTaxRatesService(): TaxRatesService {
  const find = ({ where }: { where: { country: string } }) =>
    Promise.resolve(
      SEEDED_TAX_RATES.filter((r) => r.country === where.country),
    );
  return new TaxRatesService({ find } as unknown as Repository<TaxRate>);
}
