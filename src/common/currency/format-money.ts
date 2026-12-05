import { CurrencyDefinition } from './currencies';

export type MoneyForm = 'symbol' | 'short' | 'ascii';

/** Formatiert ohne Intl, damit die Ausgabe über Node-Versionen identisch bleibt. */
export function formatMoney(
  amount: number | string,
  currency: CurrencyDefinition,
  form: MoneyForm = 'symbol',
): string {
  const value = Number(amount);
  const fixed = Math.abs(value).toFixed(currency.minorUnits);
  const [intPart, fracPart] = fixed.split('.');
  const grouped = intPart.replace(
    /\B(?=(\d{3})+(?!\d))/g,
    currency.format.groupSeparator,
  );
  const number = fracPart
    ? `${grouped}${currency.format.decimalSeparator}${fracPart}`
    : grouped;
  const signed = value < 0 && Number(fixed) !== 0 ? `-${number}` : number;
  const label = currency[form];
  return currency.format.symbolFirst
    ? `${label} ${signed}`
    : `${signed} ${label}`;
}
