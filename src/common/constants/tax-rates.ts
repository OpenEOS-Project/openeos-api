/**
 * Umsatzsteuersaetze je Land (ISO 3166-1 alpha-2).
 *
 * Nur Saetze, die fuer Vereine auf Veranstaltungen zaehlen: Regelsatz und
 * die ermaessigten Saetze fuer Speisen und Getraenke (vor Ort und zum
 * Mitnehmen), dazu 0. Exotische Saetze (Beherbergung, Kultur, Buecher)
 * fehlen bewusst. Ein Satz, den niemand geprueft hat, ist schlimmer als
 * kein Satz: er sieht richtig aus und landet auf einem Beleg. Laender ohne
 * Eintrag bekommen deshalb nur 0 (`taxRatesFor`).
 *
 * Geprueft am 2026-12-03. „TEDB“ = Datenbank „Taxes in Europe“ der
 * EU-Kommission (https://ec.europa.eu/taxation_customs/tedb/, verlinkt von
 * https://taxation-customs.ec.europa.eu/taxation/vat/vat-directive/vat-rates_en),
 * Stand inkl. der Aenderungen zum 2026-07-01. Nicht aufgenommen, weil
 * Quellen widerspruechlich oder Regionalsaetze: IE, PT, GR, HR, RO, LV,
 * CY, MT.
 *
 * Gespiegelt in openeos-web `src/lib/tax-rates.ts` — beide Listen muessen
 * gleich bleiben (gleicher Test `tax-rates.spec.ts` in beiden Repos).
 */
export interface TaxRateOption {
  /** Prozentsatz. */
  rate: number;
  /** Schluessel fuer die Beschriftung in der Oberflaeche. */
  labelKey: 'standard' | 'reduced' | 'zero';
}

export const TAX_RATES_BY_COUNTRY: Record<string, TaxRateOption[]> = {
  // DE: Quelle § 12 UStG; seit 2026-01-01 Speisen in der Gastronomie dauerhaft
  // 7 %, Getraenke 19 %
  DE: [
    { rate: 19, labelKey: 'standard' },
    { rate: 7, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // AT: Quelle TEDB;
  // https://www.usp.gv.at/aktuelles/newsliste/neuer_ustsatz.html. 10: Speisen
  // (auch vor Ort), Wasser/Milchgetraenke; 20: sonstige Getraenke vor Ort,
  // Alkohol, Merch. Nicht aufgenommen: 13 (Kultur, Ab-Hof-Wein), 4,9 (ab
  // 2026-07 nur gelistete Grundnahrungsmittel im Handel)
  AT: [
    { rate: 20, labelKey: 'standard' },
    { rate: 10, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // BE: Quelle TEDB; EY Tax Alert 2026-02-24 (geplante Aenderungen
  // zurueckgenommen). 12: Speisen in Gastronomie/Catering ohne Getraenke; 21:
  // Getraenke vor Ort, Alkohol, Merch; 6: Speisen und alkoholfreie Getraenke
  // zum Mitnehmen. Eine Reform (0/9/22) wird diskutiert, ist aber nicht
  // beschlossen
  BE: [
    { rate: 21, labelKey: 'standard' },
    { rate: 12, labelKey: 'reduced' },
    { rate: 6, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // BG: Quelle TEDB. Einheitlich 20 (Gastronomie-Satz 9 seit 2024 entfallen)
  BG: [
    { rate: 20, labelKey: 'standard' },
    { rate: 0, labelKey: 'zero' },
  ],
  // CH: Quelle ESTV https://www.estv.admin.ch/de/mwst-steuersaetze-schweiz (CH
  // ist nicht in der TEDB). 8,1: Konsum vor Ort, Alkohol, Merch; 2,6: Speisen
  // und alkoholfreie Getraenke zum Mitnehmen. Nicht aufgenommen: 3,8
  // (Beherbergung)
  CH: [
    { rate: 8.1, labelKey: 'standard' },
    { rate: 2.6, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // CZ: Quelle TEDB; dauc.cz (Sekundaerquelle zu 2027). 12: Speisen (Handel
  // und Gastronomie); 21: Getraenke (ausser Leitungswasser/Milchgetraenke),
  // Bier, Alkohol, Merch. Ab 2027-01-01 alkoholfreie Getraenke in der
  // Gastronomie 12 (dann pruefen)
  CZ: [
    { rate: 21, labelKey: 'standard' },
    { rate: 12, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // DK: Quelle TEDB. Einheitlich 25
  DK: [
    { rate: 25, labelKey: 'standard' },
    { rate: 0, labelKey: 'zero' },
  ],
  // EE: Quelle TEDB. Regelsatz 24 seit 2025-07-01; kein ermaessigter Satz fuer
  // Speisen/Getraenke
  EE: [
    { rate: 24, labelKey: 'standard' },
    { rate: 0, labelKey: 'zero' },
  ],
  // ES: Quelle TEDB. 10: Hosteleria (Speisen und Getraenke zum Verzehr, auch
  // Alkohol); 21: Alkohol im Handel, Merch. Nicht aufgenommen: 4
  // (Grundnahrungsmittel im Handel); Kanaren: IGIC statt MwSt
  ES: [
    { rate: 21, labelKey: 'standard' },
    { rate: 10, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // FI: Quelle TEDB;
  // https://vero.fi/yritykset-ja-yhteisot/verot-ja-maksut/arvonlisaverotus/arvonlisaveroprosentit/.
  // 13,5 (seit 2026-01-01): Lebensmittel, alkoholfreie Getraenke, Gastronomie;
  // 25,5: Alkohol, Merch
  FI: [
    { rate: 25.5, labelKey: 'standard' },
    { rate: 13.5, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // FR: Quelle TEDB. 10: Verzehr vor Ort und zum sofortigen Verzehr; 20:
  // Alkohol, Merch; 5,5: verpackte Lebensmittel/Getraenke zum spaeteren
  // Verzehr
  FR: [
    { rate: 20, labelKey: 'standard' },
    { rate: 10, labelKey: 'reduced' },
    { rate: 5.5, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // HU: Quelle TEDB. 5: Speisen und vor Ort zubereitete alkoholfreie Getraenke
  // in der Gastronomie, Grundnahrungsmittel; 18:
  // Milch-/Back-/Getreideprodukte; 27: Alkohol, verpackte Softdrinks, Merch
  HU: [
    { rate: 27, labelKey: 'standard' },
    { rate: 18, labelKey: 'reduced' },
    { rate: 5, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // IT: Quelle TEDB. 10: Somministrazione (Speisen und Getraenke vor Ort, auch
  // Alkohol); 22: Getraenke im Handel, Merch. Nicht aufgenommen: 4/5
  // (Grundnahrungsmittel im Handel)
  IT: [
    { rate: 22, labelKey: 'standard' },
    { rate: 10, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // LT: Quelle TEDB. Kein ermaessigter Satz fuer Speisen/Getraenke
  LT: [
    { rate: 21, labelKey: 'standard' },
    { rate: 0, labelKey: 'zero' },
  ],
  // LU: Quelle TEDB. 3: Lebensmittel, alkoholfreie Getraenke, Gastronomie ohne
  // Alkohol; 17: Alkohol, Merch. Nicht aufgenommen: 14 (Flaschenwein), 8
  LU: [
    { rate: 17, labelKey: 'standard' },
    { rate: 3, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // NL: Quelle TEDB. 9: Speisen und alkoholfreie Getraenke (vor Ort und zum
  // Mitnehmen, auch Vereinskantinen); 21: Alkohol, Merch
  NL: [
    { rate: 21, labelKey: 'standard' },
    { rate: 9, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // PL: Quelle TEDB. 8: Gastronomie (PKWiU 56) ausser Kaffee, Tee, Softdrinks,
  // Wasser, Alkohol (23); 23: Merch. Nicht aufgenommen: 5 (Lebensmittel im
  // Handel)
  PL: [
    { rate: 23, labelKey: 'standard' },
    { rate: 8, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // SE: Quelle TEDB; https://data.riksdagen.se/dokument/HD0355.html (Prop.
  // 2025/26:55). 12: Gastronomie vor Ort; 6 (befristet 2026-04-01 bis
  // 2027-12-31): Lebensmittel und alkoholfreie Getraenke als Ware, auch zum
  // Mitnehmen; 25: Alkohol, Merch
  SE: [
    { rate: 25, labelKey: 'standard' },
    { rate: 12, labelKey: 'reduced' },
    { rate: 6, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // SI: Quelle TEDB. 9,5: Speisen, Lebensmittel; 22: Getraenke vor Ort,
  // Alkohol, Merch
  SI: [
    { rate: 22, labelKey: 'standard' },
    { rate: 9.5, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
  // SK: Quelle TEDB. 5: Speisen in der Gastronomie, Grundnahrungsmittel; 19:
  // alkoholfreie Getraenke vor Ort, sonstige Lebensmittel; 23: Alkohol, Merch
  SK: [
    { rate: 23, labelKey: 'standard' },
    { rate: 19, labelKey: 'reduced' },
    { rate: 5, labelKey: 'reduced' },
    { rate: 0, labelKey: 'zero' },
  ],
};

/** Der einzige Satz, der fuer eine steuerbefreite Organisation infrage kommt. */
export const TAX_RATE_EXEMPT: TaxRateOption[] = [{ rate: 0, labelKey: 'zero' }];

/** Saetze eines Landes ohne Blick auf `vatExempt`; `undefined` = nicht hinterlegt. */
export function countryTaxRates(
  country: string | null | undefined,
): TaxRateOption[] | undefined {
  return TAX_RATES_BY_COUNTRY[(country || '').toUpperCase()];
}

/**
 * Welche Saetze darf diese Organisation waehlen?
 *
 * Ist sie steuerbefreit, bleibt es bei 0 — unabhaengig vom Land. Kennen
 * wir das Land nicht, gilt dasselbe: lieber keine Auswahl anbieten als
 * eine falsche.
 */
export function taxRatesFor(
  country: string | undefined,
  vatExempt: boolean | undefined,
): TaxRateOption[] {
  if (vatExempt !== false) return TAX_RATE_EXEMPT;
  return countryTaxRates(country) ?? TAX_RATE_EXEMPT;
}

/** Regelsatz des Landes; `undefined`, wenn wir das Land nicht kennen. */
export function standardTaxRateFor(
  country: string | null | undefined,
): number | undefined {
  return countryTaxRates(country)?.find((o) => o.labelKey === 'standard')?.rate;
}

/**
 * Saetze, die eine Pfandart haben darf: alle Saetze des Landes (der Satz
 * wird auch bei steuerbefreiten Organisationen festgehalten, wirkt dort
 * aber nicht). Unbekanntes Land: nur 0.
 */
export function pfandVatRatesFor(country: string | null | undefined): number[] {
  return (countryTaxRates(country) ?? TAX_RATE_EXEMPT).map((o) => o.rate);
}

/** Voreingestellter Pfandsatz: Regelsatz des Landes, sonst 0. */
export function defaultPfandVatRateFor(
  country: string | null | undefined,
): number {
  return standardTaxRateFor(country) ?? 0;
}

/**
 * Einen deutschen Satz (Demo-Inhalte, Speisekarten-Vorschlag: 19 / 7 / 0)
 * auf die Auswahl `options` abbilden: steht er dort, bleibt er; sonst
 * 19 → Regelsatz, 7 → erster ermaessigter Satz (ohne einen: Regelsatz),
 * alles andere → 0. Nur ein Vorschlag, den der Verein prueft.
 */
export function mapGermanTaxRate(
  rate: number,
  options: TaxRateOption[],
): number {
  if (options.some((o) => o.rate === rate)) return rate;
  const standard = options.find((o) => o.labelKey === 'standard')?.rate;
  const reduced = options.find((o) => o.labelKey === 'reduced')?.rate;
  if (rate === 19) return standard ?? 0;
  if (rate === 7) return reduced ?? standard ?? 0;
  return 0;
}
