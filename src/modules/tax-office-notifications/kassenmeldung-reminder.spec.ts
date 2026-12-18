import {
  missingLabels,
  REMINDER_INTERVAL_MS,
  reminderDue,
} from './kassenmeldung-reminder.service';

describe('Kassenmeldung reminder rules', () => {
  const now = new Date('2026-12-18T10:00:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);

  it('is due right after a notification gets blocked', () => {
    expect(reminderDue([{ remindedAt: null }], now)).toBe(true);
  });

  it('nothing blocked: nothing to remind', () => {
    expect(reminderDue([], now)).toBe(false);
  });

  it('waits three days after the last reminder of the organization', () => {
    expect(
      reminderDue([{ remindedAt: ago(REMINDER_INTERVAL_MS - 60_000) }], now),
    ).toBe(false);
    expect(reminderDue([{ remindedAt: ago(REMINDER_INTERVAL_MS) }], now)).toBe(
      true,
    );
  });

  it('a newly blocked notification does not shorten the interval', () => {
    expect(
      reminderDue(
        [{ remindedAt: null }, { remindedAt: ago(24 * 60 * 60_000) }],
        now,
      ),
    ).toBe(false);
  });

  it('labels the missing data once (address instead of street/zip/city)', () => {
    expect(
      missingLabels(['street', 'zip', 'city', 'legalForm', 'notices']),
    ).toEqual([
      'Anschrift der Organisation',
      'Rechtsform',
      'Bestätigung der Datenschutzhinweise der Steuerverwaltung (ELSTER)',
    ]);
  });
});
