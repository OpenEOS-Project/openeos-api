import {
  DEFAULT_EVENT_PHASE_SETTINGS,
  EventPhaseSettings,
  isOpenEnded,
  orderModeFor,
  resolveEventPhase,
  salesWindow,
} from './event-phase.util';
import { businessDayAt, businessDaysRange } from './event-schedule.util';
import { businessDayBounds } from './date-range.util';

/**
 * Dauerbetrieb (eigene Installation, 2026-12-03): eine Veranstaltung ohne
 * Ende. Beginn 16.11.2026 (reine Daten, Berlin), Tageswechsel 6 Uhr.
 */
const TZ = 'Europe/Berlin';
const SELF_HOSTED: EventPhaseSettings = {
  ...DEFAULT_EVENT_PHASE_SETTINGS,
  billingEnabled: false,
};
const ORG = { timezone: TZ, usesCloudTse: false };
const START = new Date('2026-11-15T23:00:00.000Z'); // 16.11. 00:00

const permanent = (extra: Record<string, unknown> = {}) => ({
  status: 'active',
  billingStatus: 'none',
  startDate: START,
  endDate: null as Date | null,
  isPermanent: true,
  settings: {},
  ...extra,
});

describe('permanent events – phase and sales window', () => {
  it('has an open end: no realSalesUntil, never ended', () => {
    const info = resolveEventPhase(
      permanent(),
      ORG,
      SELF_HOSTED,
      new Date('2029-06-01T12:00:00.000Z'),
    );
    expect(info.phase).toBe('active');
    expect(info.datePhases).toBe(true);
    expect(info.permanent).toBe(true);
    expect(info.openEnded).toBe(true);
    expect(info.realSalesUntil).toBeNull();
    expect(info.businessDaysUntil).toBeNull();
    expect(orderModeFor(info, 'pos')).toBe('real');
    expect(orderModeFor(info, 'shop')).toBe('real');
  });

  it('keeps the early start: planned before, real sales from the evening before', () => {
    const window = salesWindow(permanent(), ORG, SELF_HOSTED);
    // Vorlauf 12 h vor dem ersten Geschaeftstag (16.11. 6 Uhr) = 15.11. 18 Uhr.
    expect(window?.realSalesFrom.toISOString()).toBe(
      '2026-11-15T17:00:00.000Z',
    );
    expect(window?.businessDaysFrom.toISOString()).toBe(
      '2026-11-16T05:00:00.000Z',
    );
    expect(window?.realSalesUntil).toBeNull();
    expect(
      resolveEventPhase(
        permanent(),
        ORG,
        SELF_HOSTED,
        new Date('2026-11-15T12:00:00.000Z'),
      ).phase,
    ).toBe('planned');
  });

  it('ends like a normal event once an end date is set', () => {
    // „Dauerbetrieb beenden“ am 31.12.2026 (reines Datum).
    const ended = permanent({ endDate: new Date('2026-12-30T23:00:00.000Z') });
    expect(isOpenEnded(ended)).toBe(false);
    const during = resolveEventPhase(
      ended,
      ORG,
      SELF_HOSTED,
      new Date('2026-12-31T20:00:00.000Z'),
    );
    expect(during.phase).toBe('active');
    expect(during.permanent).toBe(true);
    expect(during.openEnded).toBe(false);
    // Letzter Geschaeftstag endet 1.1. 6 Uhr, Kulanz bis 12 Uhr.
    expect(during.realSalesUntil).toBe('2027-01-01T11:00:00.000Z');
    expect(
      resolveEventPhase(
        ended,
        ORG,
        SELF_HOSTED,
        new Date('2027-01-01T11:00:00.000Z'),
      ).phase,
    ).toBe('ended');
  });

  it('treats a missing end without the flag as a one-day event (unchanged)', () => {
    const legacy = permanent({ isPermanent: false });
    expect(isOpenEnded(legacy)).toBe(false);
    expect(
      resolveEventPhase(
        legacy,
        ORG,
        SELF_HOSTED,
        new Date('2026-11-20T12:00:00.000Z'),
      ).phase,
    ).toBe('ended');
  });

  it('reports the current business day (before 6 am = previous day)', () => {
    const info = resolveEventPhase(
      permanent(),
      ORG,
      SELF_HOSTED,
      new Date('2026-12-03T02:30:00.000Z'), // 3.12. 03:30
    );
    expect(info.dayStartHour).toBe(6);
    expect(info.timeZone).toBe(TZ);
    expect(info.currentBusinessDay).toEqual({
      date: '2026-12-02',
      from: '2026-12-02T05:00:00.000Z',
      to: '2026-12-03T05:00:00.000Z',
    });
  });
});

describe('business days across daylight saving changes', () => {
  it('autumn: the business day of 24.10.2026 has 25 hours', () => {
    // 25.10. 04:30 MEZ (nach der Umstellung) gehoert noch zum 24.10.
    const day = businessDayAt(new Date('2026-10-25T03:30:00.000Z'), TZ, 6);
    expect(day.date).toBe('2026-10-24');
    expect(day.from.toISOString()).toBe('2026-10-24T04:00:00.000Z'); // 6 Uhr MESZ
    expect(day.to.toISOString()).toBe('2026-10-25T05:00:00.000Z'); // 6 Uhr MEZ
    expect(day.to.getTime() - day.from.getTime()).toBe(25 * 3600_000);
  });

  it('spring: the business day of 28.03.2026 has 23 hours', () => {
    const day = businessDayAt(new Date('2026-03-29T03:00:00.000Z'), TZ, 6); // 5 Uhr MESZ
    expect(day.date).toBe('2026-03-28');
    expect(day.from.toISOString()).toBe('2026-03-28T05:00:00.000Z'); // 6 Uhr MEZ
    expect(day.to.toISOString()).toBe('2026-03-29T04:00:00.000Z'); // 6 Uhr MESZ
    expect(day.to.getTime() - day.from.getTime()).toBe(23 * 3600_000);
  });

  it('honours another cut-off hour', () => {
    const day = businessDayAt(new Date('2026-12-03T04:30:00.000Z'), TZ, 5); // 5:30
    expect(day.date).toBe('2026-12-03');
    expect(day.from.toISOString()).toBe('2026-12-03T04:00:00.000Z');
  });

  it('builds multi-day ranges (week, month) with exclusive end', () => {
    const week = businessDaysRange('2026-10-19', '2026-10-25', TZ, 6);
    expect(week?.from.toISOString()).toBe('2026-10-19T04:00:00.000Z');
    expect(week?.to.toISOString()).toBe('2026-10-26T05:00:00.000Z');
    // Vertauschte Daten werden getauscht, Unlesbares ergibt null.
    expect(businessDaysRange('2026-10-25', '2026-10-19', TZ, 6)).toEqual(week);
    expect(businessDaysRange('gestern', '2026-10-19', TZ, 6)).toBeNull();
  });
});

describe('report ranges in business days', () => {
  it('turns plain dates into cut-off bounds (inclusive upper bound)', () => {
    expect(
      businessDayBounds(
        { startDate: '2026-10-24', endDate: '2026-10-25' },
        TZ,
        6,
      ),
    ).toEqual({
      startDate: '2026-10-24T04:00:00.000Z',
      endDate: '2026-10-26T04:59:59.999Z',
    });
  });

  it('uses the other side for a single plain date', () => {
    expect(businessDayBounds({ startDate: '2026-12-03' }, TZ, 6)).toEqual({
      startDate: '2026-12-03T05:00:00.000Z',
    });
    expect(businessDayBounds({ endDate: '2026-12-03' }, TZ, 6)).toEqual({
      endDate: '2026-12-04T04:59:59.999Z',
    });
  });

  it('leaves timestamps and empty ranges alone', () => {
    const iso = {
      startDate: '2026-12-03T10:00:00.000Z',
      endDate: '2026-12-03T12:00:00.000Z',
    };
    expect(businessDayBounds(iso, TZ, 6)).toBe(iso);
    const empty = {};
    expect(businessDayBounds(empty, TZ, 6)).toBe(empty);
  });
});
