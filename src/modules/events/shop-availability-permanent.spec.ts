import { Event } from '../../database/entities/event.entity';
import {
  DEFAULT_EVENT_PHASE_SETTINGS,
  resolveEventPhase,
} from '../../common/utils/event-phase.util';
import { rollingDayKeys, shopAvailability } from './shop-availability';

/** Shop im Dauerbetrieb: die Oeffnungszeiten rollen jeden Tag mit. */
const TZ = 'Europe/Berlin';
const SELF_HOSTED = { ...DEFAULT_EVENT_PHASE_SETTINGS, billingEnabled: false };

function kiosk(shop: Record<string, unknown>): Event {
  return {
    id: 'e1',
    organizationId: 'o1',
    status: 'active',
    billingStatus: 'none',
    startDate: new Date('2026-11-15T23:00:00Z'), // 16.11.
    endDate: null,
    isPermanent: true,
    settings: { shop: { enabled: true, ...shop } },
  } as unknown as Event;
}

function availability(event: Event, now: Date) {
  const info = resolveEventPhase(event, { timezone: TZ }, SELF_HOSTED, now);
  return shopAvailability(event, TZ, info, now);
}

const WEEKLY = {
  hoursMode: 'weekly',
  openingHours: {
    mon: { start: '11:00', end: '22:00' },
    tue: { start: '11:00', end: '22:00' },
    wed: { start: '11:00', end: '22:00' },
    thu: { start: '11:00', end: '22:00' },
    fri: { start: '11:00', end: '23:00' },
  },
};

describe('shop availability – permanent events', () => {
  it('rolls 31 calendar days from yesterday, never before the start', () => {
    const keys = rollingDayKeys(
      new Date('2026-11-15T23:00:00Z'),
      TZ,
      new Date('2027-03-10T12:00:00Z'),
    );
    expect(keys).toHaveLength(31);
    expect(keys[0]).toBe('2027-03-09');
    expect(keys[30]).toBe('2027-04-08');
    expect(
      rollingDayKeys(
        new Date('2026-11-15T23:00:00Z'),
        TZ,
        new Date('2026-11-16T10:00:00Z'),
      )[0],
    ).toBe('2026-11-16');
  });

  it('opens by the weekly table months after the start', () => {
    // Mittwoch, 10.3.2027 13 Uhr — offen; Sonntag 14.3. — zu.
    const wednesday = availability(
      kiosk(WEEKLY),
      new Date('2027-03-10T12:00:00Z'),
    );
    expect(wednesday.state).toBe('open');
    expect(wednesday.isOpenNow).toBe(true);
    const sunday = availability(
      kiosk(WEEKLY),
      new Date('2027-03-14T12:00:00Z'),
    );
    expect(sunday.state).toBe('closed');
    // Naechste Oeffnung: Montag 11 Uhr.
    expect(sunday.nextOpening).toBe('2027-03-15T10:00:00.000Z');
  });

  it('is open around the clock without day windows', () => {
    const night = availability(
      kiosk({ hoursMode: 'event' }),
      new Date('2027-05-02T01:30:00Z'),
    );
    expect(night.state).toBe('open');
  });

  it('closes after the permanent event was ended', () => {
    const ended = {
      ...kiosk(WEEKLY),
      endDate: new Date('2026-12-30T23:00:00Z'),
    } as Event;
    expect(availability(ended, new Date('2027-03-10T12:00:00Z')).state).toBe(
      'ended',
    );
  });
});
