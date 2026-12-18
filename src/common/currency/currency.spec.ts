import {
  allowedCurrencies,
  currencyOf,
  defaultCurrency,
  formatMoney,
  orgCurrency,
} from './index';

describe('currency', () => {
  it('formats EUR', () => {
    expect(formatMoney(1234.5, currencyOf('EUR'))).toBe('1.234,50 €');
    expect(formatMoney(1234.5, currencyOf('EUR'), 'ascii')).toBe(
      '1.234,50 EUR',
    );
    expect(formatMoney(-3.6, currencyOf('EUR'))).toBe('-3,60 €');
    expect(formatMoney('12.5', currencyOf('EUR'))).toBe('12,50 €');
  });

  it('formats CHF', () => {
    expect(formatMoney(1234.5, currencyOf('CHF'))).toBe("CHF 1'234.50");
    expect(formatMoney(12.5, currencyOf('CHF'), 'short')).toBe('Fr. 12.50');
    expect(formatMoney(-3.6, currencyOf('CHF'))).toBe('CHF -3.60');
    expect(formatMoney(1234567.891, currencyOf('CHF'))).toBe(
      "CHF 1'234'567.89",
    );
  });

  it('falls back to EUR for unknown or empty codes', () => {
    expect(currencyOf('USD').code).toBe('EUR');
    expect(currencyOf(null).code).toBe('EUR');
    expect(currencyOf(undefined).code).toBe('EUR');
  });

  it('maps countries to currencies', () => {
    expect(allowedCurrencies('DE')).toEqual(['EUR']);
    expect(allowedCurrencies('at')).toEqual(['EUR']);
    expect(allowedCurrencies('CH')).toEqual(['CHF']);
    expect(allowedCurrencies('FR')).toEqual(['EUR']);
    expect(allowedCurrencies(null)).toEqual(['EUR']);
    expect(defaultCurrency('CH')).toBe('CHF');
    expect(defaultCurrency(undefined)).toBe('EUR');
  });

  it('resolves the org currency', () => {
    expect(
      orgCurrency({ country: 'CH', settings: { currency: 'CHF' } })
        .roundingStep,
    ).toBe(0.05);
    expect(orgCurrency(null).code).toBe('EUR');
    expect(orgCurrency({ country: 'CH', settings: null }).code).toBe('EUR');
    // Liechtenstein/Oesterreich mit Ausnahme: gespeicherte Waehrung gilt.
    expect(
      orgCurrency({
        country: 'LI',
        settings: { currency: 'CHF', currencyOverride: true },
      } as never).code,
    ).toBe('CHF');
  });

  it('forces EUR for German organizations and organizations without a country, whatever settings.currency says', () => {
    for (const country of ['DE', 'de', ' DE ', null, undefined, '']) {
      const currency = orgCurrency({
        country,
        settings: { currency: 'CHF', currencyOverride: true },
      } as never);
      expect(currency.code).toBe('EUR');
      expect(currency.roundingStep).toBe(0.01);
    }
  });
});
