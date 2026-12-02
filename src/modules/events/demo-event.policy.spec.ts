import { BadRequestException } from '@nestjs/common';
import {
  DEMO_EVENT_SEED_ORDERS,
  assertNotDemoEvent,
  testOrderLimitFor,
} from './demo-event.policy';

describe('demo event policy', () => {
  it('rejects billing and activation for demo events only', () => {
    expect(() => assertNotDemoEvent({ isDemo: true })).toThrow(
      BadRequestException,
    );
    try {
      assertNotDemoEvent({ isDemo: true });
    } catch (error) {
      expect((error as BadRequestException).getResponse()).toMatchObject({
        reason: 'DEMO_EVENT_NOT_BILLABLE',
      });
    }
    expect(() => assertNotDemoEvent({ isDemo: false })).not.toThrow();
    expect(() => assertNotDemoEvent(null)).not.toThrow();
  });

  it('does not count the seeded sample orders against the test limit', () => {
    expect(testOrderLimitFor({ isDemo: false }, 25)).toBe(25);
    expect(testOrderLimitFor({ isDemo: true }, 25)).toBe(
      25 + DEMO_EVENT_SEED_ORDERS,
    );
    expect(testOrderLimitFor({ isDemo: true }, Number.MAX_SAFE_INTEGER)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(testOrderLimitFor(undefined, 25)).toBe(25);
  });
});
