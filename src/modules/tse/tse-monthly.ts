/**
 * Lebenszyklus `monthly` (Entscheidung 2026-11-04, Cloud-TSE-Plan
 * §8.3): Eine TSE laeuft fuer den Kalendermonat ihrer Veranstaltung und
 * wird zum Monatsende automatisch abgemeldet. Der TSE-Anbieter berechnet volle
 * Monate; abgemeldet werden muss deshalb sicher **vor** dem Monatswechsel.
 *
 * Reine Zeitregeln (Europe/Berlin) — ohne Datenbank, gut testbar.
 */
import {
  TSE_TIME_ZONE,
  berlinTime,
  businessDayEnd,
  localParts,
} from './tse-dates';
import { eventBusinessSpan } from '../../common/utils/event-schedule.util';

/** Geplante Abmeldung: letzter Tag des Monats um 20:00 Uhr (Berlin). */
export const DEACTIVATION_HOUR = 20;
/** Ab hier (18:00) bereitet der Lauf die Abmeldung vor (Abschlussexport). */
export const PREPARE_BEFORE_MS = 2 * 3600_000;
/**
 * Ab hier (21:00) wird auch ohne fertigen Abschlussexport abgemeldet —
 * Der Anbieter exportiert den Rest bei der Abmeldung selbst, die Abmeldung vor
 * dem Monatswechsel hat Vorrang.
 */
export const EXPORT_GRACE_MS = 3600_000;
/** Ab hier (22:00) ist die Abmeldung ueberfaellig: Warnung an den Betreiber. */
export const ALERT_AFTER_MS = 2 * 3600_000;

/** Wartezeit nach dem n-ten gescheiterten Abmeldeversuch (Backoff). */
const BACKOFF_MS = [5, 10, 15, 30, 60].map((m) => m * 60_000);

export function backoffMs(attempts: number): number {
  const index = Math.max(0, Math.min(attempts - 1, BACKOFF_MS.length - 1));
  return BACKOFF_MS[index];
}

/** Anzahl Tage im Monat (`month` 1..12). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Geplante Abmeldung fuer den Kalendermonat (Berlin), in dem `at` liegt. */
export function plannedDeactivationFor(at: Date): Date {
  const p = localParts(at);
  return berlinTime(
    p.year,
    p.month,
    daysInMonth(p.year, p.month),
    DEACTIVATION_HOUR,
  );
}

/** Geplante Abmeldung am Ende des Folgemonats von `at`. */
export function plannedDeactivationOfNextMonth(at: Date): Date {
  const p = localParts(at);
  const year = p.month === 12 ? p.year + 1 : p.year;
  const month = p.month === 12 ? 1 : p.month + 1;
  return berlinTime(year, month, daysInMonth(year, month), DEACTIVATION_HOUR);
}

/**
 * Neuer Termin, wenn die Abmeldung um `at` nicht stattfinden darf: das
 * Ende des Monats von `at`, falls das noch bevorsteht, sonst das Ende des
 * Folgemonats.
 */
export function postponedDeactivation(at: Date): Date {
  const sameMonth = plannedDeactivationFor(at);
  return sameMonth.getTime() > at.getTime()
    ? sameMonth
    : plannedDeactivationOfNextMonth(at);
}

/** Beginn (00:00 Berlin) des Kalendermonats von `at` und des Folgemonats. */
export function localMonthRange(at: Date): { from: Date; to: Date } {
  const p = localParts(at);
  const year = p.month === 12 ? p.year + 1 : p.year;
  const month = p.month === 12 ? 1 : p.month + 1;
  return {
    from: berlinTime(p.year, p.month, 1),
    to: berlinTime(year, month, 1),
  };
}

/** `YYYY-MM` (Berlin). */
export function monthKey(at: Date): string {
  const p = localParts(at);
  return `${p.year}-${String(p.month).padStart(2, '0')}`;
}

/** Beginn des Geschaeftstags (`startHour` Uhr), in dem `at` liegt. */
export function businessDayStart(at: Date, startHour = 6): Date {
  const p = localParts(at);
  const sameDay = berlinTime(p.year, p.month, p.day, startHour);
  if (sameDay.getTime() <= at.getTime()) return sameDay;
  const previous = new Date(
    berlinTime(p.year, p.month, p.day, 12).getTime() - 24 * 3600_000,
  );
  const q = localParts(previous);
  return berlinTime(q.year, q.month, q.day, startHour);
}

export interface PaidEventSpan {
  id: string;
  name: string;
  startDate: Date;
  endDate: Date | null;
  /**
   * Dauerbetrieb (eigene Installation): ohne `endDate` reichen die
   * Geschaeftstage bis `OPEN_END` — die Veranstaltung laeuft an jedem
   * Monatsende noch und haelt die TSE damit aktiv.
   */
  isPermanent?: boolean;
}

/** Ende eines Dauerbetriebs ohne Ende: weit hinter jedem Monatswechsel. */
export const OPEN_END = new Date('9999-12-31T00:00:00.000Z');

/**
 * Geschaeftstage einer Veranstaltung: vom Beginn des Geschaeftstags ihres
 * Starts bis zum Ende des Geschaeftstags ihres Endes (6–6 Uhr).
 *
 * Reine Daten (Beginn und Ende auf Mitternacht, wie das Formular sie
 * schickt) sind die Kalendertage selbst — dieselbe Lesart wie die Phasen
 * der Veranstaltung (`eventBusinessSpan`, 2026-11-08). Vorher lag ein Fest
 * „30.–31.“ fuer die TSE auf dem 29. und 30. (Ende am 31. um 6 Uhr) und
 * waere am Abend des 31. um 20 Uhr abgemeldet worden; ein Fest am 1.
 * zaehlte als laufend am Monatsletzten.
 */
export function businessSpan(
  event: Pick<PaidEventSpan, 'startDate' | 'endDate' | 'isPermanent'>,
  startHour = 6,
): { from: Date; to: Date } {
  if (event.isPermanent && !event.endDate) {
    const first = eventBusinessSpan(
      event.startDate,
      event.startDate,
      TSE_TIME_ZONE,
      startHour,
    );
    return {
      from: first?.from ?? businessDayStart(event.startDate, startHour),
      to: OPEN_END,
    };
  }
  const span = eventBusinessSpan(
    event.startDate,
    event.endDate,
    TSE_TIME_ZONE,
    startHour,
  );
  if (span) return { from: span.from, to: span.to };
  return {
    from: businessDayStart(event.startDate, startHour),
    to: businessDayEnd(event.endDate ?? event.startDate, startHour),
  };
}

/**
 * Veranstaltungen, die eine Abmeldung um `at` verhindern: ihre
 * Geschaeftstage laufen zu diesem Zeitpunkt (und gehen damit ggf. in den
 * naechsten Monat weiter).
 */
export function blockingEvents<T extends PaidEventSpan>(
  events: readonly T[],
  at: Date,
  startHour = 6,
): T[] {
  return events.filter((event) => {
    const span = businessSpan(event, startHour);
    return (
      span.from.getTime() <= at.getTime() && span.to.getTime() > at.getTime()
    );
  });
}

/** Veranstaltungen, deren Geschaeftstage den Kalendermonat von `at` beruehren. */
export function eventsInMonth<T extends PaidEventSpan>(
  events: readonly T[],
  at: Date,
  startHour = 6,
): T[] {
  const month = localMonthRange(at);
  return events.filter((event) => {
    const span = businessSpan(event, startHour);
    return (
      span.from.getTime() < month.to.getTime() &&
      span.to.getTime() > month.from.getTime()
    );
  });
}

/** Phase einer aktiven TSE im Monatslauf. */
export type MonthlyPhase = 'idle' | 'prepare' | 'deactivate';

export function monthlyPhase(planned: Date | null, now: Date): MonthlyPhase {
  if (!planned) return 'idle';
  if (now.getTime() >= planned.getTime()) return 'deactivate';
  if (now.getTime() >= planned.getTime() - PREPARE_BEFORE_MS) return 'prepare';
  return 'idle';
}

/** Ist die Abmeldung ueberfaellig (geplant + 2 h, also nach 22:00)? */
export function isDeactivationOverdue(
  planned: Date | null,
  now: Date,
): boolean {
  return !!planned && now.getTime() >= planned.getTime() + ALERT_AFTER_MS;
}

// ------------------------------------------------ Folgemonat (2026-11-06)
// ------------------------------- Fenster von 3 Monaten (2026-11-30)

/**
 * Standard fuer `TSE_KEEP_WINDOW_MONTHS` (Entscheidung 2026-11-30):
 * Tarif S des Anbieters kostet 10 € Aktivierung je TSE und 3,90 € je aktivem
 * Monat. Ein Leerlaufmonat ist also billiger als eine neue TSE, bis zu
 * zwei Leerlaufmonate (7,80 €) auch — drei (11,70 €) nicht mehr. Deshalb
 * bleibt die TSE, wenn die naechste bezahlte Veranstaltung in einem der
 * naechsten **3** Kalendermonate beginnt (M+1, M+2 oder M+3).
 */
export const DEFAULT_KEEP_WINDOW_MONTHS = 3;
/** Obergrenze fuer `TSE_KEEP_WINDOW_MONTHS` (Prognose rechnet so weit). */
export const MAX_KEEP_WINDOW_MONTHS = 12;

/**
 * Beginn (`startHour` Uhr Berlin) des ersten Geschaeftstags im Monat
 * `offset` Monate nach dem Monat von `at` (offset 1 = Folgemonat).
 */
function monthBusinessStart(at: Date, offset: number, startHour: number): Date {
  const p = localParts(at);
  const index = p.year * 12 + (p.month - 1) + offset;
  return berlinTime(Math.floor(index / 12), (index % 12) + 1, 1, startHour);
}

/** Veranstaltungen mit einem Geschaeftstag, der in [from, to) beginnt. */
function eventsWithBusinessDayIn<T extends PaidEventSpan>(
  events: readonly T[],
  range: { from: Date; to: Date },
  startHour: number,
): T[] {
  return events.filter((event) => {
    const span = businessSpan(event, startHour);
    return (
      span.from.getTime() < range.to.getTime() &&
      span.to.getTime() > range.from.getTime()
    );
  });
}

/**
 * Bezahlte Veranstaltungen mit mindestens einem Geschaeftstag (6–6 Uhr),
 * der im **Folgemonat** von `at` beginnt (Entscheidung 2026-11-06: dann
 * bleibt die TSE statt abgemeldet und neu angelegt zu werden — spart die
 * Aktivierung und eine Mitteilung ans Finanzamt).
 *
 * Nicht dazu zaehlt der Ueberhang bis 6 Uhr am 1. (Fest am Monatsletzten,
 * Party nach Mitternacht): das ist die Ausnahme „laeuft zum Termin“
 * (`blockingEvents`), deren Zusatzmonat OpenEOS traegt.
 */
export function nextMonthEvents<T extends PaidEventSpan>(
  events: readonly T[],
  at: Date,
  startHour = 6,
): T[] {
  return eventsWithBusinessDayIn(
    events,
    {
      from: monthBusinessStart(at, 1, startHour),
      to: monthBusinessStart(at, 2, startHour),
    },
    startHour,
  );
}

/** Naechste bezahlte Veranstaltung(en) im Fenster und ihr Abstand. */
export interface UpcomingEvents<T extends PaidEventSpan = PaidEventSpan> {
  /** Veranstaltungen im naechstgelegenen Monat mit Geschaeftstag. */
  events: T[];
  /** Abstand in Kalendermonaten zum Monat von `at` (1 = Folgemonat). */
  monthsAhead: number;
  /** Monat der Veranstaltung (`YYYY-MM`). */
  eventMonth: string;
}

/**
 * Verallgemeinerung von `nextMonthEvents` (Entscheidung 2026-11-30): die
 * naechste bezahlte Veranstaltung, deren erster Geschaeftstag in einem der
 * `windowMonths` Monate nach dem Monat von `at` beginnt (M+1 … M+window).
 * `null`, wenn im Fenster nichts gebucht ist (oder `windowMonths` = 0).
 * Wie beim Folgemonat zaehlt der Ueberhang bis 6 Uhr am 1. nicht.
 */
export function upcomingEvents<T extends PaidEventSpan>(
  events: readonly T[],
  at: Date,
  windowMonths: number = DEFAULT_KEEP_WINDOW_MONTHS,
  startHour = 6,
): UpcomingEvents<T> | null {
  for (let offset = 1; offset <= windowMonths; offset++) {
    const from = monthBusinessStart(at, offset, startHour);
    const found = eventsWithBusinessDayIn(
      events,
      { from, to: monthBusinessStart(at, offset + 1, startHour) },
      startHour,
    );
    if (found.length > 0) {
      return { events: found, monthsAhead: offset, eventMonth: monthKey(from) };
    }
  }
  return null;
}

/**
 * Warum die TSE ueber einen Monatswechsel hinaus aktiv bleibt:
 * - `paid_event_next_month`: bezahlte Veranstaltung im Folgemonat,
 * - `paid_event_within_window`: naechste bezahlte Veranstaltung erst in 2
 *   bis `TSE_KEEP_WINDOW_MONTHS` Monaten (Leerlaufmonat billiger als eine
 *   neue TSE; die Zwischenmonate traegt OpenEOS),
 * - `paid_event_running`: Veranstaltung laeuft zum Termin.
 */
export type KeepReason =
  | 'paid_event_next_month'
  | 'paid_event_within_window'
  | 'paid_event_running';

/** Grund fuer eine Behalten-Entscheidung nach Abstand zur Veranstaltung. */
export function keepReasonFor(
  monthsAhead: number,
): 'paid_event_next_month' | 'paid_event_within_window' {
  return monthsAhead <= 1
    ? 'paid_event_next_month'
    : 'paid_event_within_window';
}

export interface OutlookMonth<T extends PaidEventSpan = PaidEventSpan> {
  /** Monat, in dem die TSE zusaetzlich aktiv bleibt (`YYYY-MM`). */
  month: string;
  reason: KeepReason;
  events: T[];
  /**
   * Bei `paid_event_next_month`/`paid_event_within_window`: Abstand der
   * Veranstaltung in Monaten ab dem Monat vor `month` (1 = in `month`)
   * und ihr Monat.
   */
  monthsAhead?: number;
  eventMonth?: string;
}

/**
 * Voraussichtliche Abmeldung ab dem Termin `planned` nach den Regeln des
 * Monatslaufs: laeuft zum Termin eine bezahlte Veranstaltung oder beginnt
 * die naechste innerhalb von `windowMonths` Monaten, bleibt die TSE einen
 * Monat laenger — so lange, bis ein Monatsende keinen Grund mehr hat
 * (hoechstens `maxMonths` Monate).
 */
export function deactivationOutlook<T extends PaidEventSpan>(
  events: readonly T[],
  planned: Date,
  startHour = 6,
  maxMonths = 24,
  windowMonths: number = DEFAULT_KEEP_WINDOW_MONTHS,
): { at: Date; months: OutlookMonth<T>[] } {
  const months: OutlookMonth<T>[] = [];
  let current = planned;
  for (let i = 0; i < maxMonths; i++) {
    const running = blockingEvents(events, current, startHour);
    const upcoming = running.length
      ? null
      : upcomingEvents(events, current, windowMonths, startHour);
    if (running.length === 0 && !upcoming) break;
    current = plannedDeactivationOfNextMonth(current);
    months.push(
      upcoming
        ? {
            month: monthKey(current),
            reason: keepReasonFor(upcoming.monthsAhead),
            events: upcoming.events,
            monthsAhead: upcoming.monthsAhead,
            eventMonth: upcoming.eventMonth,
          }
        : {
            month: monthKey(current),
            reason: 'paid_event_running',
            events: running,
          },
    );
  }
  return { at: current, months };
}

/**
 * Eintrag in `tse_units.metadata.keeps` (Entscheidung 2026-11-06, Fenster
 * 2026-11-30): die TSE bleibt zum Monatsende, weil der Verein im Folgemonat
 * oder innerhalb von `TSE_KEEP_WINDOW_MONTHS` Monaten schon eine bezahlte
 * Veranstaltung hat. Bis `recheckUntil` (Monatswechsel) prueft jeder Lauf
 * nach; ist die Veranstaltung bis dahin storniert/erstattet, wird der
 * Eintrag widerrufen (`revokedAt`) und die TSE doch abgemeldet.
 */
export interface TseKeep {
  at: string;
  /** Termin, zu dem die TSE sonst abgemeldet worden waere. */
  from: string;
  /** Neuer Termin (Ende des Folgemonats). */
  to: string;
  reason: 'paid_event_next_month' | 'paid_event_within_window';
  /**
   * Abstand der Veranstaltung in Kalendermonaten (1 = Folgemonat, bis
   * `TSE_KEEP_WINDOW_MONTHS`) und ihr Monat (`YYYY-MM`). Fehlt bei
   * Eintraegen von vor 2026-11-30 (dann immer 1).
   */
  monthsAhead?: number;
  eventMonth?: string;
  /** `TSE_KEEP_WINDOW_MONTHS` zum Zeitpunkt der Entscheidung. */
  windowMonths?: number;
  /** Monat, in dem die TSE dadurch weiterlaeuft (`YYYY-MM`). */
  month: string;
  events: {
    id: string;
    name: string;
    startDate: string;
    endDate: string | null;
  }[];
  recheckUntil: string;
  revokedAt?: string | null;
}

export function keepsOf(unit: {
  metadata?: Record<string, unknown> | null;
}): TseKeep[] {
  const list = unit.metadata?.keeps;
  return Array.isArray(list) ? (list as TseKeep[]) : [];
}

/** Die Behalten-Entscheidung, die zum aktuellen Termin gefuehrt hat. */
export function currentKeep(unit: {
  metadata?: Record<string, unknown> | null;
  plannedDeactivationAt: Date | null;
}): TseKeep | null {
  const last = keepsOf(unit).at(-1);
  if (!last || last.revokedAt || !unit.plannedDeactivationAt) return null;
  return new Date(last.to).getTime() ===
    new Date(unit.plannedDeactivationAt).getTime()
    ? last
    : null;
}

// ------------------------------- Storno einer Freischaltung (2026-12-02)

/** Grund der Abmeldung, wenn die Freischaltung storniert wurde. */
export const EVENT_UNLOCK_CANCELLED_REASON = 'event_unlock_cancelled';

/**
 * Eintrag `tse_units.metadata.cancellationDeactivation`: die Freischaltung
 * der Veranstaltung, fuer die die TSE lief, wurde storniert und keine
 * andere bezahlte Veranstaltung braucht sie. Der Monatslauf meldet die TSE
 * dann sofort ab (Termin auf den Zeitpunkt des Stornos vorgezogen) — mit
 * Abschlussexport, Wiederholung und Warnung wie zum Monatsende. Eine TSE,
 * die noch angelegt wird, bekommt den Termin bei der Aktivierung.
 */
export interface TseCancellationDeactivation {
  requestedAt: string;
  eventId: string;
  eventName: string;
  cancellationId: string | null;
  /** Termin vor dem Vorziehen (zurueck, falls die TSE doch bleibt). */
  previousPlannedDeactivationAt: string | null;
  /** Erledigt: abgemeldet oder doch behalten (neue Veranstaltung gebucht). */
  resolvedAt?: string | null;
  outcome?: 'deactivated' | 'kept' | null;
}

/** Offene Abmeldung wegen Storno, sonst null. */
export function pendingCancellationDeactivation(unit: {
  metadata?: Record<string, unknown> | null;
}): TseCancellationDeactivation | null {
  const entry = unit.metadata?.cancellationDeactivation;
  if (!entry || typeof entry !== 'object') return null;
  const request = entry as TseCancellationDeactivation;
  return request.resolvedAt ? null : request;
}

/**
 * Bezahlte Veranstaltungen, die eine laufende TSE noch brauchen — dieselben
 * Regeln wie der Monatslauf: Geschaeftstage im laufenden Kalendermonat, die
 * noch nicht vorbei sind (auch eine gerade laufende Veranstaltung), sonst
 * die naechste Veranstaltung in den naechsten `windowMonths` Monaten
 * (`upcomingEvents`, TSE_KEEP_WINDOW_MONTHS). Leer: die TSE kann weg.
 */
export function eventsNeedingTse<T extends PaidEventSpan>(
  events: readonly T[],
  now: Date,
  windowMonths: number = DEFAULT_KEEP_WINDOW_MONTHS,
  startHour = 6,
): T[] {
  const thisMonth = eventsInMonth(events, now, startHour).filter(
    (event) => businessSpan(event, startHour).to.getTime() > now.getTime(),
  );
  if (thisMonth.length > 0) return thisMonth;
  return upcomingEvents(events, now, windowMonths, startHour)?.events ?? [];
}
