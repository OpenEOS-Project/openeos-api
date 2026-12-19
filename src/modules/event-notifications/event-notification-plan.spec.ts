import {
  DEFAULT_EVENT_PHASE_SETTINGS,
  salesWindow,
  type SalesWindow,
} from '../../common/utils/event-phase.util';
import {
  dueReminders,
  isEligible,
  planReminder,
  type PlanEvent,
} from './event-notification-plan';
import {
  normalizeEventReminderSettings,
  remindersFromLegacyNotificationSwitches,
  userWantsEventReminder,
} from './event-notification-settings';

const TZ = 'Europe/Berlin';
const WINDOW = salesWindow(
  {
    startDate: '2026-11-15T23:00:00.000Z',
    endDate: '2026-11-16T23:00:00.000Z',
  },
  { timezone: TZ },
  DEFAULT_EVENT_PHASE_SETTINGS,
) as SalesWindow;

const NOT_BOOKED = new Date('2026-11-06T09:00:00Z'); // 10 Uhr MEZ
const WEEK_BEFORE = new Date('2026-11-09T09:00:00Z'); // 10 Uhr MEZ
const DAY_BEFORE = new Date('2026-11-15T09:00:00Z');
const AFTER = new Date('2026-11-18T12:00:00Z');

function event(overrides: Partial<PlanEvent> = {}): PlanEvent {
  return {
    status: 'active',
    billingStatus: 'paid',
    createdAt: new Date('2026-10-01T10:00:00Z'),
    hadCancellation: false,
    ...overrides,
  };
}

function kinds(e: PlanEvent, now: Date, billingEnabled = true) {
  return dueReminders(e, WINDOW, {
    billingEnabled,
    timeZone: TZ,
    now,
  }).map((s) => s.kind);
}

describe('isEligible', () => {
  it('gebucht: Woche, Vortag, Rueckblick — nicht „noch nicht freigeschaltet“', () => {
    for (const billing of ['paid', 'invoice', 'waived']) {
      const e = event({ billingStatus: billing });
      expect(isEligible('week_before', e, true)).toBe(true);
      expect(isEligible('day_before', e, true)).toBe(true);
      expect(isEligible('after_event', e, true)).toBe(true);
      expect(isEligible('not_booked', e, true)).toBe(false);
    }
  });

  it('gebucht, aber noch im Testmodus: Checkliste ja (sagt „aktivieren“)', () => {
    const e = event({ status: 'test', billingStatus: 'paid' });
    expect(isEligible('week_before', e, true)).toBe(true);
  });

  it('inaktiv: keine Erinnerung vor dem Fest', () => {
    const e = event({ status: 'inactive' });
    expect(isEligible('week_before', e, true)).toBe(false);
    expect(isEligible('day_before', e, true)).toBe(false);
  });

  it('Testmodus ohne Buchung: nur „noch nicht freigeschaltet“', () => {
    const e = event({ status: 'test', billingStatus: 'none' });
    expect(isEligible('not_booked', e, true)).toBe(true);
    expect(isEligible('week_before', e, true)).toBe(false);
    expect(isEligible('day_before', e, true)).toBe(false);
    expect(isEligible('after_event', e, true)).toBe(false);
  });

  it('Zahlung laeuft oder schon einmal storniert: keine Mahnung', () => {
    expect(
      isEligible(
        'not_booked',
        event({ status: 'test', billingStatus: 'pending' }),
        true,
      ),
    ).toBe(false);
    expect(
      isEligible(
        'not_booked',
        event({ status: 'test', billingStatus: 'none', hadCancellation: true }),
        true,
      ),
    ).toBe(false);
  });

  it('eigene Installation: Mails 1–3 fuer aktive Veranstaltungen, nie Mail 4', () => {
    const active = event({ billingStatus: 'none' });
    expect(isEligible('week_before', active, false)).toBe(true);
    expect(isEligible('day_before', active, false)).toBe(true);
    expect(isEligible('after_event', active, false)).toBe(true);
    const test = event({ status: 'test', billingStatus: 'none' });
    expect(isEligible('not_booked', test, false)).toBe(false);
    expect(isEligible('week_before', test, false)).toBe(false);
    expect(isEligible('after_event', test, false)).toBe(false);
  });
});

describe('dueReminders', () => {
  it('liefert je Zeitpunkt genau die faellige Mail', () => {
    expect(kinds(event(), NOT_BOOKED)).toEqual([]);
    expect(kinds(event(), WEEK_BEFORE)).toEqual(['week_before']);
    expect(kinds(event(), DAY_BEFORE)).toEqual(['day_before']);
    expect(kinds(event(), AFTER)).toEqual(['after_event']);
    expect(kinds(event(), new Date('2026-11-12T09:00:00Z'))).toEqual([]);
  });

  it('Testmodus: „noch nicht freigeschaltet“ zehn Tage vorher, nicht mehr zur Woche vorher', () => {
    const e = event({ status: 'test', billingStatus: 'none' });
    expect(kinds(e, NOT_BOOKED)).toEqual(['not_booked']);
    expect(kinds(e, WEEK_BEFORE)).toEqual([]);
    expect(kinds(e, DAY_BEFORE)).toEqual([]);
  });

  it('erst nach dem Faelligkeitstag angelegt: keine sofortige Mahnung', () => {
    const e = event({
      status: 'test',
      billingStatus: 'none',
      createdAt: new Date('2026-11-06T08:30:00Z'),
    });
    expect(
      planReminder('not_booked', e, WINDOW, {
        billingEnabled: true,
        timeZone: TZ,
        now: NOT_BOOKED,
      }).skip,
    ).toBe('not_eligible');
  });

  it('alte Schalter der Organisation zaehlen nicht mehr (persoenlich je Admin)', () => {
    expect(kinds(event(), WEEK_BEFORE, true)).toEqual(['week_before']);
  });
});

describe('Einstellungen', () => {
  it('normalizeEventReminderSettings behaelt nur bekannte Wahrheitswerte', () => {
    expect(
      normalizeEventReminderSettings({
        weekBefore: false,
        dayBefore: 'nein',
        afterEvent: true,
        other: false,
      }),
    ).toEqual({ weekBefore: false, afterEvent: true });
    expect(normalizeEventReminderSettings(null)).toEqual({});
  });

  it('userWantsEventReminder: Schalter je Mail, Standard an', () => {
    expect(userWantsEventReminder(null, 'week_before')).toBe(true);
    expect(
      userWantsEventReminder(
        { notifications: { email: true, push: false } },
        'after_event',
      ),
    ).toBe(true);
    const prefs = {
      notifications: { reminders: { weekBefore: false, dayBefore: true } },
    };
    expect(userWantsEventReminder(prefs, 'week_before')).toBe(false);
    expect(userWantsEventReminder(prefs, 'day_before')).toBe(true);
    expect(userWantsEventReminder(prefs, 'after_event')).toBe(true);
    expect(userWantsEventReminder(prefs, 'not_booked')).toBe(true);
  });

  it('userWantsEventReminder: alte Hauptschalter liest nur noch die Migration', () => {
    expect(
      userWantsEventReminder({ notifications: { email: false } }, 'day_before'),
    ).toBe(true);
  });

  it('remindersFromLegacyNotificationSwitches: alter Schalter gilt fuer alle Mails', () => {
    expect(remindersFromLegacyNotificationSwitches({})).toBeNull();
    expect(remindersFromLegacyNotificationSwitches({ email: false })).toEqual({
      weekBefore: false,
      dayBefore: false,
      afterEvent: false,
      notBooked: false,
    });
    expect(
      remindersFromLegacyNotificationSwitches({
        email: true,
        eventReminders: true,
      }),
    ).toEqual({
      weekBefore: true,
      dayBefore: true,
      afterEvent: true,
      notBooked: true,
    });
    expect(
      remindersFromLegacyNotificationSwitches({
        email: true,
        eventReminders: false,
      })?.weekBefore,
    ).toBe(false);
  });
});
