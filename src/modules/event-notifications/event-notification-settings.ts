import type { EventNotificationKind } from '../../database/entities/event-notification.entity';

/**
 * Schalter „Erinnerungen zu Veranstaltungen“, je Mail einer. Seit Ende 2026
 * persoenlich je Admin (`users.preferences.notifications.reminders`); die
 * fruehere Ablage in `organizations.settings.eventReminders` wird nicht mehr
 * gelesen. Fehlt ein Wert, ist die Mail an.
 */
export interface EventReminderSettings {
  /** „Dein Fest rückt näher“ mit Checkliste, 7 Tage vorher. */
  weekBefore?: boolean;
  /** „Morgen geht's los“, am Tag vor dem Verkaufsstart. */
  dayBefore?: boolean;
  /** „Danke! So lief dein Fest“, nach dem Fest. */
  afterEvent?: boolean;
  /** „Noch nicht freigeschaltet“, 10 Tage vorher (nur mit Abrechnung). */
  notBooked?: boolean;
}

export const EVENT_REMINDER_SETTING_KEYS: Record<
  EventNotificationKind,
  keyof EventReminderSettings
> = {
  week_before: 'weekBefore',
  day_before: 'dayBefore',
  after_event: 'afterEvent',
  not_booked: 'notBooked',
};

const KEYS = Object.values(EVENT_REMINDER_SETTING_KEYS);

/** Nur die bekannten Schalter, nur echte Wahrheitswerte. */
export function normalizeEventReminderSettings(
  value: unknown,
): EventReminderSettings {
  const result: EventReminderSettings = {};
  if (!value || typeof value !== 'object') return result;
  for (const key of KEYS) {
    const raw = (value as Record<string, unknown>)[key];
    if (typeof raw === 'boolean') result[key] = raw;
  }
  return result;
}

/**
 * Will dieser Admin die Mail persoenlich? Jede Erinnerung hat einen eigenen
 * Schalter unter `preferences.notifications.reminders` (Einstellungen →
 * Benachrichtigungen). Fehlt der Wert, ist die Mail an.
 *
 * Frueher gab es dafuer Schalter der Organisation
 * (`organizations.settings.eventReminders`) und die beiden persoenlichen
 * Hauptschalter `notifications.email` / `notifications.eventReminders`.
 * Die Migration MoveEventRemindersToUserPreferences hat beides in die
 * Schalter je Mail uebertragen; gelesen wird hier nur noch `reminders`.
 */
export function userWantsEventReminder(
  preferences: { notifications?: Record<string, unknown> | null } | null,
  kind: EventNotificationKind,
): boolean {
  const reminders = preferences?.notifications?.reminders;
  if (!reminders || typeof reminders !== 'object') return true;
  return (
    (reminders as Record<string, unknown>)[
      EVENT_REMINDER_SETTING_KEYS[kind]
    ] !== false
  );
}

/**
 * Aeltere Oberflaechen schicken noch die Hauptschalter `email` bzw.
 * `eventReminders`. Beide haben nur die Erinnerungen gesteuert — deshalb
 * gilt ein solcher Wert jetzt fuer alle Erinnerungs-Mails, statt still
 * ignoriert zu werden.
 */
export function remindersFromLegacyNotificationSwitches(notifications: {
  email?: boolean;
  eventReminders?: boolean;
}): EventReminderSettings | null {
  const values = [notifications.email, notifications.eventReminders].filter(
    (v): v is boolean => typeof v === 'boolean',
  );
  if (values.length === 0) return null;
  // Ein „aus“ gewinnt: wer einen der beiden Schalter ausmacht, will keine Mails.
  const on = values.every(Boolean);
  return Object.fromEntries(KEYS.map((key) => [key, on]));
}
