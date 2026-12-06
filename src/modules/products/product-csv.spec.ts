import { parseProductCsv } from './product-csv';

/*
 * Preise im CSV-Import: Waehrungszeichen, -codes und Kurzformen aus dem
 * Register (EUR `€`/`EUR`, CHF `CHF`/`Fr.`), Dezimalkomma oder -punkt und
 * Schweizer Tausender (`1'234.50`).
 */
describe('parseProductCsv — amounts', () => {
  const price = (cell: string): number | undefined => {
    const result = parseProductCsv(
      `name;category;price;pfand\nBier;Getränke;${cell};${cell}\n`,
    );
    expect(result.fatalError).toBeNull();
    const [row] = result.rows;
    if (row.error) return undefined;
    expect(row.pfand).toBe(row.price);
    return row.price;
  };

  it.each([
    ['CHF 4.50', 4.5],
    ['Fr. 4.50', 4.5],
    ['Fr.4.50', 4.5],
    ['4.50 CHF', 4.5],
    ['4.50', 4.5],
    ['4,35', 4.35],
    ['4.35', 4.35],
    ["1'234.50", 1234.5],
    ['1’234.50', 1234.5],
    ["CHF 1'234.50", 1234.5],
    ['2,00 €', 2],
    ['€2,00', 2],
    ['EUR 3', 3],
    ['3 eur', 3],
    ['1.234,50', 1234.5],
    ['1,234.50', 1234.5],
    ['12', 12],
  ])('%s → %d', (cell, expected) => {
    expect(price(cell)).toBe(expected);
  });

  it.each(['abc', 'CHF', 'Fr.', '4.5.0', "1'2'3,4,5", 'USD 4.50'])(
    'rejects %s',
    (cell) => {
      expect(price(cell)).toBeUndefined();
    },
  );

  it('extras accept the same amounts', () => {
    const result = parseProductCsv(
      "name;price;extras\nBurger;CHF 12.50;Käse +Fr. 1.50 | Bacon +2,00 | Trüffel +1'000.00 | Ei | Senf +gratis\n",
    );
    expect(result.rows[0].options.groups?.[0].options).toEqual([
      { name: 'Käse', priceModifier: 1.5 },
      { name: 'Bacon', priceModifier: 2 },
      { name: 'Trüffel', priceModifier: 1000 },
      { name: 'Ei', priceModifier: 0 },
      // Kein Betrag nach „+“: bleibt Teil des Namens (wie bisher).
      { name: 'Senf +gratis', priceModifier: 0 },
    ]);
  });
});
