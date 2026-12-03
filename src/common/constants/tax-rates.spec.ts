import { TAX_RATES_BY_COUNTRY, taxRatesFor } from './tax-rates';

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
