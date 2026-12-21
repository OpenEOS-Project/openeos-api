import {
  activeOrganizationDiscount,
  addCalendarMonths,
  improvesDiscount,
} from './organization-discount';

describe('organization discount', () => {
  it('adds calendar months and clamps to the last day', () => {
    expect(addCalendarMonths('2026-12-22', 12)).toBe('2027-12-22');
    expect(addCalendarMonths('2028-02-29', 12)).toBe('2029-02-28');
    expect(addCalendarMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addCalendarMonths('2026-12-31', 1)).toBe('2027-01-31');
  });

  it('includes the last day in the time zone of the organization', () => {
    const org = { discountPercent: '30.00', discountValidUntil: '2027-12-22' };
    const active = (iso: string) =>
      activeOrganizationDiscount(org, new Date(iso));
    expect(active('2027-12-22T22:59:00Z')).toEqual({
      percent: 30,
      validUntil: '2027-12-22',
    });
    // 23:00 UTC ist in Berlin schon der 23.12.
    expect(active('2027-12-22T23:00:00Z')).toBeNull();
  });

  it('has no discount without a percentage, and no end without a date', () => {
    const none = { discountPercent: 0, discountValidUntil: null };
    expect(activeOrganizationDiscount(none)).toBeNull();
    expect(
      activeOrganizationDiscount({ ...none, discountPercent: 10 }),
    ).toEqual({ percent: 10, validUntil: null });
  });

  it.each([
    ['none', null, true],
    ['lower and shorter', { percent: 20, validUntil: '2027-01-31' }, true],
    ['same rate, shorter', { percent: 30, validUntil: '2027-01-31' }, true],
    ['identical', { percent: 30, validUntil: '2027-12-22' }, false],
    ['higher but shorter', { percent: 50, validUntil: '2027-01-31' }, false],
    ['lower but longer', { percent: 10, validUntil: '2028-12-31' }, false],
    ['lower without end', { percent: 10, validUntil: null }, false],
  ])('replaces an existing discount (%s): %p → %p', (_n, current, expected) => {
    expect(
      improvesDiscount(current, { percent: 30, validUntil: '2027-12-22' }),
    ).toBe(expected);
  });
});
