import {
  TAX_RATES_BY_COUNTRY,
  defaultPfandVatRateFor,
  mapGermanTaxRate,
  pfandVatRatesFor,
  standardTaxRateFor,
  taxRatesFor,
} from './tax-rates';
import { serviceFeeTaxRateFor } from '../../modules/refunds/refund-calc';

/**
 * Dieselbe Liste steht in openeos-web `tests/unit/tax-rates.spec.ts`:
 * aendert sich ein Satz, muessen beide Repos mitgehen.
 */
const EXPECTED_RATES: Record<string, number[]> = {
  AT: [20, 10, 0],
  BE: [21, 12, 6, 0],
  BG: [20, 0],
  CH: [8.1, 2.6, 0],
  CZ: [21, 12, 0],
  DE: [19, 7, 0],
  DK: [25, 0],
  EE: [24, 0],
  ES: [21, 10, 0],
  FI: [25.5, 13.5, 0],
  FR: [20, 10, 5.5, 0],
  HU: [27, 18, 5, 0],
  IT: [22, 10, 0],
  LT: [21, 0],
  LU: [17, 3, 0],
  NL: [21, 9, 0],
  PL: [23, 8, 0],
  SE: [25, 12, 6, 0],
  SI: [22, 9.5, 0],
  SK: [23, 19, 5, 0],
};

describe('TAX_RATES_BY_COUNTRY', () => {
  it('matches the reviewed list (kept in sync with openeos-web)', () => {
    const actual = Object.fromEntries(
      Object.entries(TAX_RATES_BY_COUNTRY).map(([country, options]) => [
        country,
        options.map((option) => option.rate),
      ]),
    );
    expect(actual).toEqual(EXPECTED_RATES);
  });

  it('every country: standard first, reduced rates descending, 0 last', () => {
    for (const options of Object.values(TAX_RATES_BY_COUNTRY)) {
      expect(options[0].labelKey).toBe('standard');
      expect(options[options.length - 1]).toEqual({
        rate: 0,
        labelKey: 'zero',
      });
      const rates = options.map((option) => option.rate);
      expect([...rates].sort((a, b) => b - a)).toEqual(rates);
      for (const option of options.slice(1, -1)) {
        expect(option.labelKey).toBe('reduced');
      }
      // Zwei Nachkommastellen passen in die Spalten (decimal(5,2)).
      for (const rate of rates) {
        expect(Math.round(rate * 100) / 100).toBe(rate);
      }
    }
  });
});

describe('taxRatesFor', () => {
  it('offers the Dutch rates to a VAT-liable organization in NL', () => {
    expect(taxRatesFor('NL', false).map((o) => o.rate)).toEqual([21, 9, 0]);
    expect(taxRatesFor('nl', false).map((o) => o.rate)).toEqual([21, 9, 0]);
  });

  it('keeps decimals (CH)', () => {
    expect(taxRatesFor('CH', false).map((o) => o.rate)).toEqual([8.1, 2.6, 0]);
  });

  it('exempt organizations and unknown countries get only 0', () => {
    expect(taxRatesFor('NL', true)).toEqual([{ rate: 0, labelKey: 'zero' }]);
    expect(taxRatesFor('NL', undefined)).toEqual([
      { rate: 0, labelKey: 'zero' },
    ]);
    expect(taxRatesFor('US', false)).toEqual([{ rate: 0, labelKey: 'zero' }]);
    expect(taxRatesFor(undefined, false)).toEqual([
      { rate: 0, labelKey: 'zero' },
    ]);
  });
});

describe('pfand rates and defaults', () => {
  it('derives pfand rates from the country', () => {
    expect(pfandVatRatesFor('DE')).toEqual([19, 7, 0]);
    expect(pfandVatRatesFor('NL')).toEqual([21, 9, 0]);
    expect(pfandVatRatesFor('US')).toEqual([0]);
    expect(pfandVatRatesFor(null)).toEqual([0]);
    expect(defaultPfandVatRateFor('DE')).toBe(19);
    expect(defaultPfandVatRateFor('CH')).toBe(8.1);
    expect(defaultPfandVatRateFor('US')).toBe(0);
  });

  it('standard rate and shop service fee', () => {
    expect(standardTaxRateFor('NL')).toBe(21);
    expect(standardTaxRateFor('XX')).toBeUndefined();
    expect(serviceFeeTaxRateFor('DE')).toBe(19);
    expect(serviceFeeTaxRateFor('NL')).toBe(21);
    // Bestand ohne Land: wie bisher 19 %; unbekanntes Land: 0.
    expect(serviceFeeTaxRateFor(null)).toBe(19);
    expect(serviceFeeTaxRateFor('US')).toBe(0);
  });
});

describe('mapGermanTaxRate', () => {
  it('keeps rates the country has and maps 19/7 otherwise', () => {
    expect(mapGermanTaxRate(19, taxRatesFor('DE', false))).toBe(19);
    expect(mapGermanTaxRate(7, taxRatesFor('DE', false))).toBe(7);
    expect(mapGermanTaxRate(19, taxRatesFor('NL', false))).toBe(21);
    expect(mapGermanTaxRate(7, taxRatesFor('NL', false))).toBe(9);
    expect(mapGermanTaxRate(7, taxRatesFor('CH', false))).toBe(2.6);
    expect(mapGermanTaxRate(7, taxRatesFor('DK', false))).toBe(25);
    expect(mapGermanTaxRate(0, taxRatesFor('NL', false))).toBe(0);
    expect(mapGermanTaxRate(19, taxRatesFor('NL', true))).toBe(0);
    expect(mapGermanTaxRate(19, taxRatesFor('US', false))).toBe(0);
  });
});
