import { parseGermanTaxNumber } from '../../common/utils/german-tax-number';

/** Was der Vergleich von einer Organisation braucht. */
export interface ComparableOrganization {
  id: string;
  name: string;
  legalName?: string | null;
  taxNumber?: string | null;
  taxState?: string | null;
  /** Postleitzahlen und Orte aus Kontakt- und Rechnungsanschrift. */
  zips?: (string | null | undefined)[];
  cities?: (string | null | undefined)[];
}

export type DuplicateReason = 'tax_number' | 'name_and_place';

/** Rechtsformen und Fuellwoerter, die beim Namen nichts unterscheiden. */
const NOISE = new Set(
  'ev e v eingetragener verein ggmbh gmbh ug mbh haftungsbeschraenkt der die das des und fuer von in im am'.split(
    ' ',
  ),
);

function fold(value: string): string {
  return value
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function nameTokens(value: string): string[] {
  return [
    ...new Set(
      fold(value)
        .split(' ')
        .filter((t) => t && !NOISE.has(t)),
    ),
  ];
}

/** Hoechstens ein Zeichen anders, zu viel oder zu wenig? */
function nearlyEqual(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1)
    return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  return endA - start <= 1 && endB - start <= 1;
}

/**
 * Sehr aehnlich: jedes Wort des kuerzeren Namens kommt im laengeren vor
 * (ein Zeichen Abweichung erlaubt). Damit passt auch eine Abteilung zum
 * Hauptverein, „FC Musterdorf“ aber nicht zu „TSV Musterdorf“. Ein
 * einzelnes Wort reicht nur, wenn beide Namen daraus bestehen.
 */
export function similarNames(a: string, b: string): boolean {
  const [short, long] = [nameTokens(a), nameTokens(b)].sort(
    (x, y) => x.length - y.length,
  );
  if (short.length === 0) return false;
  if (short.length === 1 && long.length > 1) return false;
  return short.every((token) =>
    long.some((other) => nearlyEqual(token, other)),
  );
}

interface TaxKey {
  federal: string | null;
  plain: string;
}

function taxKey(org: ComparableOrganization): TaxKey | null {
  const plain = (org.taxNumber ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (plain.length < 5) return null;
  return {
    federal: parseGermanTaxNumber(org.taxNumber, org.taxState).federal,
    plain,
  };
}

/** Mit Bundesland zaehlt das ELSTER-Format, sonst die nackten Ziffern. */
function sameTaxNumber(a: TaxKey | null, b: TaxKey | null): boolean {
  if (!a || !b) return false;
  if (a.federal && b.federal) return a.federal === b.federal;
  return a.plain === b.plain;
}

function overlap(
  a: (string | null | undefined)[] | undefined,
  b: (string | null | undefined)[] | undefined,
): boolean {
  const keys = new Set((a ?? []).map((v) => fold(v ?? '')).filter(Boolean));
  return (b ?? []).some((v) => keys.has(fold(v ?? '')));
}

export function duplicateReason(
  a: ComparableOrganization,
  b: ComparableOrganization,
): DuplicateReason | null {
  if (a.id === b.id) return null;
  if (sameTaxNumber(taxKey(a), taxKey(b))) return 'tax_number';
  if (!overlap(a.zips, b.zips) && !overlap(a.cities, b.cities)) return null;
  const names = (o: ComparableOrganization) =>
    [o.name, o.legalName].filter((n): n is string => !!n);
  return names(a).some((x) => names(b).some((y) => similarNames(x, y)))
    ? 'name_and_place'
    : null;
}
