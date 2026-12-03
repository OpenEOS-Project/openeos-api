import {
  DEFAULT_EVENT_PHASE_SETTINGS,
  salesWindow,
  type SalesWindow,
} from '../../common/utils/event-phase.util';
import { planReminder, REMINDER_KINDS } from './event-notification-plan';
import { scheduleFor } from './event-notification-schedule';

/** Dauerbetrieb: keine „morgen geht es los“- und keine Rueckblick-Mails. */
const TZ = 'Europe/Berlin';
const SELF_HOSTED = { ...DEFAULT_EVENT_PHASE_SETTINGS, billingEnabled: false };
const OPEN = salesWindow(
  {
    startDate: '2026-11-15T23:00:00.000Z',
    endDate: null,
    isPermanent: true,
  },
  { timezone: TZ },
  SELF_HOSTED,
) as SalesWindow;
const ENDED = salesWindow(
  {
    startDate: '2026-11-15T23:00:00.000Z',
    endDate: '2026-11-30T23:00:00.000Z',
    isPermanent: true,
  },
  { timezone: TZ },
  SELF_HOSTED,
) as SalesWindow;

const permanent = {
  status: 'active',
  billingStatus: 'none',
  createdAt: new Date('2026-10-01T10:00:00Z'),
  hadCancellation: false,
  isPermanent: true,
};

describe('event reminders – permanent events', () => {
  it('has no after-event schedule without an end', () => {
    expect(OPEN.realSalesUntil).toBeNull();
    expect(scheduleFor('after_event', OPEN, TZ)).toBeNull();
  });

  it.each([
    ['day before', new Date('2026-11-15T09:00:00Z'), OPEN],
    ['week before', new Date('2026-11-09T09:00:00Z'), OPEN],
    ['after the end', new Date('2026-12-02T12:00:00Z'), ENDED],
  ])('sends nothing (%s)', (_label, now, window) => {
    for (const kind of REMINDER_KINDS) {
      const plan = planReminder(kind, permanent, window, {
        billingEnabled: false,
        timeZone: TZ,
        organizationSettings: {},
        now,
      });
      expect(plan.schedule).toBeNull();
      expect(plan.skip).toBe('not_eligible');
    }
  });

  it('still reminds the same event without the flag', () => {
    const plan = planReminder(
      'after_event',
      { ...permanent, isPermanent: false },
      ENDED,
      {
        billingEnabled: false,
        timeZone: TZ,
        organizationSettings: {},
        now: new Date('2026-12-02T12:00:00Z'),
      },
    );
    expect(plan.skip).toBeNull();
    expect(plan.schedule?.kind).toBe('after_event');
  });
});
