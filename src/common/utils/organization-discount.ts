import { toDateKey } from './event-schedule.util';

const DEFAULT_TIME_ZONE = 'Europe/Berlin';

/** Felder einer Organisation, aus denen sich der Nachlass ergibt. */
export interface DiscountFields {
  discountPercent: number | string | null;
  /** Spalte vom Typ `date`: kommt als 'JJJJ-MM-TT' aus der Datenbank. */
  discountValidUntil: Date | string | null;
  settings?: { timezone?: string } | null;
}

export interface ActiveDiscount {
  percent: number;
  /** Letzter Tag, an dem er gilt (JJJJ-MM-TT); `null` = unbefristet. */
  validUntil: string | null;
}

export function discountDateKey(value: Date | string | null): string | null {
  if (!value) return null;
  return (typeof value === 'string' ? value : value.toISOString()).slice(0, 10);
}

/** Heutiger Kalendertag in der Zeitzone der Organisation. */
export function organizationToday(
  settings: { timezone?: string } | null | undefined,
  now: Date = new Date(),
): string {
  return toDateKey(now, settings?.timezone || DEFAULT_TIME_ZONE);
}

/**
 * Der gerade geltende Nachlass der Organisation, sonst `null`. „Gültig bis“
 * schliesst den genannten Tag ein (Zeitzone der Organisation).
 */
export function activeOrganizationDiscount(
  organization: DiscountFields,
  now: Date = new Date(),
): ActiveDiscount | null {
  const percent = Number(organization.discountPercent ?? 0);
  if (!(percent > 0)) return null;
  const validUntil = discountDateKey(organization.discountValidUntil);
  if (validUntil && validUntil < organizationToday(organization.settings, now))
    return null;
  return { percent, validUntil };
}

/**
 * Datum plus Kalendermonate; gibt es den Tag im Zielmonat nicht, gilt
 * dessen letzter Tag (29.02. + 12 Monate = 28.02.).
 */
export function addCalendarMonths(dateKey: string, months: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

/**
 * Darf ein neuer Nachlass den bestehenden ersetzen? Nur, wenn dabei weder
 * der Prozentsatz sinkt noch die Laufzeit kuerzer wird.
 */
export function improvesDiscount(
  current: ActiveDiscount | null,
  next: { percent: number; validUntil: string },
): boolean {
  if (!current) return true;
  if (current.validUntil === null) return false;
  if (next.percent < current.percent) return false;
  if (next.validUntil < current.validUntil) return false;
  return next.percent > current.percent || next.validUntil > current.validUntil;
}
