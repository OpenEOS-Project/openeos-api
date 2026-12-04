/**
 * Monatsdeckel fuer die Freischaltung (Entscheidung 2026-12-04): der
 * Tagespreis (25 € je Veranstaltungstag) kostet je Organisation und
 * Kalendermonat hoechstens `BILLING_MONTHLY_CAP_EUR` (149 €; 0 = kein
 * Deckel).
 *
 * Gerechnet wird je Monat mit dem, was andere, noch gueltige
 * Freischaltungen derselben Organisation in diesem Monat schon verbraucht
 * haben (bezahlt oder auf Rechnung; erlassene, Demo- und stornierte zaehlen
 * nicht). Alle Betraege hier sind *vor* einem Nachlass: der Deckel gilt
 * fuer den Tagespreis, der Erstveranstaltungs- bzw. Organisationsnachlass
 * kommt danach auf den gedeckelten Betrag, ein Cloud-TSE-Zuschlag je
 * Veranstaltung daneben (beides in EventBillingService).
 *
 * Reine Funktionen — die Datenbank fragt MonthlyPriceCapService ab.
 */

/** Ein Monat einer Freischaltung. */
export interface MonthCharge {
  /** Kalendermonat der Geschaeftstage, 'YYYY-MM' (Zeitzone der Organisation). */
  month: string;
  /** Abgerechnete Veranstaltungstage in diesem Monat. */
  days: number;
  /** Tage × Tagespreis, ohne Deckel und Nachlass. */
  base: number;
  /**
   * Was diese Freischaltung in diesem Monat auf den Deckel anrechnet
   * (vor Nachlass) — also der Monatspreis nach Deckel.
   */
  charged: number;
}

/** Festgehalten beim Freischalten (`events.billing_breakdown`). */
export interface BillingBreakdown {
  pricePerDay: number;
  /** Deckel je Monat beim Freischalten; 0 = keiner. */
  monthlyCap: number;
  months: MonthCharge[];
}

/** Andere gueltige Freischaltungen der Organisation in einem Monat. */
export interface MonthUsage {
  /** Summe ihrer Tage × Tagespreis. */
  base: number;
  /** Summe dessen, was sie auf den Deckel angerechnet haben. */
  charged: number;
  events: { id: string; name: string; base: number; charged: number }[];
}

export const EMPTY_MONTH_USAGE: MonthUsage = {
  base: 0,
  charged: 0,
  events: [],
};

/** Cent-Toleranz beim Vergleichen. */
const EPSILON = 0.005;

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Gueltiger Deckel: endliche Zahl > 0, sonst 0 (= kein Deckel). */
export function normalizeMonthlyCap(value: unknown): number {
  const n = typeof value === 'string' ? parseFloat(value) : Number(value);
  return Number.isFinite(n) && n > 0 ? round2(n) : 0;
}

/**
 * Was in einem Monat insgesamt faellig ist: Tage × Tagespreis aller
 * Freischaltungen, hoechstens der Deckel.
 */
function dueInMonth(monthlyCap: number, base: number): number {
  return monthlyCap > 0 ? Math.min(monthlyCap, base) : base;
}

/**
 * Preis je Monat fuer eine neue Freischaltung: was der Monat mit ihr
 * insgesamt kostet, abzueglich dessen, was andere Freischaltungen dort
 * schon angerechnet haben — nie weniger als 0, nie mehr als Tage ×
 * Tagespreis.
 */
export function allocateMonthlyCap(params: {
  monthDays: readonly { month: string; days: number }[];
  pricePerDay: number;
  monthlyCap: number;
  usage?: ReadonlyMap<string, MonthUsage>;
}): MonthCharge[] {
  const { monthDays, pricePerDay, monthlyCap, usage } = params;
  return monthDays.map(({ month, days }) => {
    const base = round2(days * pricePerDay);
    if (!(monthlyCap > 0)) return { month, days, base, charged: base };
    const others = usage?.get(month) ?? EMPTY_MONTH_USAGE;
    const due = dueInMonth(monthlyCap, others.base + base) - others.charged;
    const charged = round2(Math.min(base, Math.max(0, due)));
    return { month, days, base, charged };
  });
}

/** Summen einer Aufteilung. */
export function totalsOf(months: readonly MonthCharge[]): {
  days: number;
  base: number;
  charged: number;
} {
  return months.reduce(
    (sum, m) => ({
      days: sum.days + m.days,
      base: round2(sum.base + m.base),
      charged: round2(sum.charged + m.charged),
    }),
    { days: 0, base: 0, charged: 0 },
  );
}

/**
 * Was in einem Monat fehlt, wenn eine Freischaltung wegfaellt: die
 * uebrigen schulden zusammen `min(Deckel, Tage × Preis)`, angerechnet haben
 * sie `charged`. > 0 heisst: die uebrigen sind nur wegen der wegfallenden
 * so billig gewesen.
 */
export function shortfallWithout(
  monthlyCap: number,
  others: MonthUsage,
): number {
  return round2(
    Math.max(0, dueInMonth(monthlyCap, others.base) - others.charged),
  );
}

/**
 * Welche anderen Freischaltungen haengen am Deckel einer Freischaltung, die
 * storniert werden soll? Je Monat mit Fehlbetrag die Veranstaltungen, die
 * weniger als Tage × Preis angerechnet haben.
 */
export function capDependents(
  breakdown: BillingBreakdown,
  usage: ReadonlyMap<string, MonthUsage>,
): {
  month: string;
  shortfall: number;
  events: { id: string; name: string }[];
}[] {
  const monthlyCap = breakdown.monthlyCap;
  if (!(monthlyCap > 0)) return [];
  const result: {
    month: string;
    shortfall: number;
    events: { id: string; name: string }[];
  }[] = [];
  for (const own of breakdown.months) {
    const others = usage.get(own.month);
    if (!others) continue;
    const shortfall = shortfallWithout(monthlyCap, others);
    if (shortfall <= EPSILON) continue;
    result.push({
      month: own.month,
      shortfall,
      events: others.events
        .filter((e) => e.charged + EPSILON < e.base)
        .map(({ id, name }) => ({ id, name })),
    });
  }
  return result;
}

export interface Reallocation {
  /** Neue Aufteilung fuer die neuen Daten (nur Monate mit Tagen). */
  months: MonthCharge[];
  /** Was der neue Zeitraum mehr kosten wuerde (vor Nachlass); 0 = passt. */
  extra: number;
  /**
   * Monate, aus denen die Veranstaltung herausfiele, obwohl andere
   * Freischaltungen dort an ihrem Deckel haengen.
   */
  stranded: { month: string; shortfall: number }[];
}

/**
 * Datum einer bezahlten Veranstaltung aendern: passt der neue Zeitraum in
 * das, was bezahlt ist?
 *
 * Je Monat des neuen Zeitraums ist faellig, was der Monat mit ihr kostet,
 * abzueglich dessen, was andere dort angerechnet haben. Monate, die sie
 * verlaesst, duerfen die anderen nicht teurer machen (sonst liesse sich
 * eine im Deckel kostenlose Veranstaltung erst kaufen und dann in einen
 * leeren Monat schieben). Reicht das Bezahlte (`paid`, vor Nachlass), ist
 * die Aenderung erlaubt; ein Rest bleibt als Guthaben bei ihren Monaten
 * stehen (verkuerzen erstattet nichts, wie bisher).
 */
export function reallocateForNewDates(params: {
  previous: BillingBreakdown;
  monthDays: readonly { month: string; days: number }[];
  usage: ReadonlyMap<string, MonthUsage>;
}): Reallocation {
  const { previous, monthDays, usage } = params;
  const { pricePerDay, monthlyCap } = previous;
  const paid = totalsOf(previous.months).charged;

  const months = allocateMonthlyCap({
    monthDays,
    pricePerDay,
    monthlyCap,
    usage,
  });
  const newMonths = new Set(months.map((m) => m.month));
  const stranded: { month: string; shortfall: number }[] = [];
  for (const old of previous.months) {
    if (newMonths.has(old.month)) continue;
    const shortfall = Math.min(
      old.charged,
      shortfallWithout(monthlyCap, usage.get(old.month) ?? EMPTY_MONTH_USAGE),
    );
    if (shortfall > EPSILON) stranded.push({ month: old.month, shortfall });
  }
  const strandedTotal = stranded.reduce((s, m) => s + m.shortfall, 0);
  const needed = round2(totalsOf(months).charged + strandedTotal);
  const extra = round2(Math.max(0, needed - paid));
  if (extra > EPSILON || stranded.length > 0) {
    return { months, extra: extra > EPSILON ? extra : 0, stranded };
  }

  // Rest als Guthaben: erst bis Tage × Preis auffuellen, dann der letzte Monat.
  let leftover = round2(paid - needed);
  const result = months.map((m) => ({ ...m }));
  for (const m of result) {
    if (leftover <= EPSILON) break;
    const room = round2(m.base - m.charged);
    const add = Math.min(room, leftover);
    m.charged = round2(m.charged + add);
    leftover = round2(leftover - add);
  }
  if (leftover > EPSILON && result.length > 0) {
    const last = result[result.length - 1];
    last.charged = round2(last.charged + leftover);
  }
  return { months: result, extra: 0, stranded: [] };
}

/** `events.billing_breakdown` lesen; null bei fehlenden/kaputten Daten. */
export function parseBillingBreakdown(raw: unknown): BillingBreakdown | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<BillingBreakdown>;
  if (!Array.isArray(value.months)) return null;
  const months: MonthCharge[] = [];
  for (const m of value.months) {
    if (
      !m ||
      typeof m.month !== 'string' ||
      !/^\d{4}-\d{2}$/.test(m.month) ||
      !Number.isFinite(Number(m.days)) ||
      !Number.isFinite(Number(m.base)) ||
      !Number.isFinite(Number(m.charged))
    ) {
      return null;
    }
    months.push({
      month: m.month,
      days: Number(m.days),
      base: Number(m.base),
      charged: Number(m.charged),
    });
  }
  return {
    pricePerDay: Number(value.pricePerDay) || 0,
    monthlyCap: normalizeMonthlyCap(value.monthlyCap),
    months,
  };
}

/**
 * Kompakt fuer Stripe-Metadaten (max. 500 Zeichen):
 * `2026-12:12:300:149;2027-01:3:75:75` (Monat:Tage:Basis:angerechnet).
 */
export function encodeMonths(months: readonly MonthCharge[]): string {
  return months
    .map((m) => `${m.month}:${m.days}:${m.base}:${m.charged}`)
    .join(';');
}

export function decodeMonths(
  value: string | undefined | null,
): MonthCharge[] | null {
  if (!value) return null;
  const months: MonthCharge[] = [];
  for (const part of value.split(';')) {
    const [month, days, base, charged] = part.split(':');
    if (!/^\d{4}-\d{2}$/.test(month ?? '')) return null;
    const m = {
      month,
      days: Number(days),
      base: Number(base),
      charged: Number(charged),
    };
    if (![m.days, m.base, m.charged].every(Number.isFinite)) return null;
    months.push(m);
  }
  return months;
}

const MONTH_NAMES_DE = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

/** 'YYYY-MM' → „Dezember 2026“ (Rechnungspositionen, Stripe). */
export function monthLabelDe(month: string): string {
  const [year, mm] = month.split('-');
  const name = MONTH_NAMES_DE[Number(mm) - 1];
  return name ? `${name} ${year}` : month;
}
