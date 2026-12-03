import { berlinTime } from './tse-dates';
import {
  OPEN_END,
  blockingEvents,
  businessSpan,
  eventsInMonth,
  plannedDeactivationFor,
  upcomingEvents,
} from './tse-monthly';

/**
 * Dauerbetrieb und Lebenszyklus `monthly`: ein laufender Dauerbetrieb
 * laeuft an jedem Monatsende noch — die Abmeldung wird verschoben, die
 * TSE bleibt aktiv. Erst nach „Dauerbetrieb beenden“ gilt wieder der
 * normale Monatslauf.
 */
const START = berlinTime(2026, 11, 16); // reines Datum 16.11.2026

const kiosk = (endDate: Date | null = null) => ({
  id: 'kiosk',
  name: 'Kiosk',
  startDate: START,
  endDate,
  isPermanent: true,
});

describe('TSE monthly lifecycle – permanent events', () => {
  it('spans from the first business day to an open end', () => {
    const span = businessSpan(kiosk());
    expect(span.from).toEqual(berlinTime(2026, 11, 16, 6));
    expect(span.to).toEqual(OPEN_END);
  });

  it.each([
    [2026, 11],
    [2026, 12],
    [2027, 3], // Monat mit Zeitumstellung
    [2027, 10],
  ])('blocks the month-end deactivation of %i-%i', (year, month) => {
    const planned = plannedDeactivationFor(berlinTime(year, month, 10));
    expect(blockingEvents([kiosk()], planned).map((e) => e.id)).toEqual([
      'kiosk',
    ]);
    expect(eventsInMonth([kiosk()], planned)).toHaveLength(1);
  });

  it('counts as upcoming even with TSE_KEEP_WINDOW_MONTHS = 1', () => {
    const planned = plannedDeactivationFor(berlinTime(2027, 2, 10));
    expect(upcomingEvents([kiosk()], planned, 1)?.monthsAhead).toBe(1);
  });

  it('stops blocking after the permanent event was ended', () => {
    // Beendet zum 31.12.2026: Ende Januar laeuft nichts mehr.
    const ended = kiosk(berlinTime(2026, 12, 31));
    const january = plannedDeactivationFor(berlinTime(2027, 1, 10));
    expect(blockingEvents([ended], january)).toEqual([]);
    const february = plannedDeactivationFor(berlinTime(2027, 2, 10));
    expect(eventsInMonth([ended], february)).toEqual([]);
  });

  it('keeps the old one-day reading for a missing end without the flag', () => {
    const legacy = { ...kiosk(), isPermanent: false };
    const planned = plannedDeactivationFor(berlinTime(2026, 12, 10));
    expect(blockingEvents([legacy], planned)).toEqual([]);
  });
});
