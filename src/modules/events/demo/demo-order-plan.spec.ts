import {
  DEMO_OPEN_KITCHEN_ORDERS,
  DEMO_OPEN_TABLE_ORDERS,
  demoOrderWindow,
  demoTip,
  hasKitchenLine,
  planDemoOrders,
} from './demo-order-plan';
import { demoContent } from './demo-event-content';

const HOUR = 3_600_000;

describe('planDemoOrders', () => {
  const now = new Date('2026-12-02T15:30:00Z');
  const dayStart = new Date('2026-12-01T23:00:00Z'); // Mitternacht Berlin

  it('plans 30 chronological orders within the last four hours of today', () => {
    const plans = planDemoOrders({ now, dayStart, mode: 'full' });
    expect(plans).toHaveLength(30);
    for (let i = 1; i < plans.length; i += 1) {
      expect(plans[i].at.getTime()).toBeGreaterThan(plans[i - 1].at.getTime());
    }
    expect(plans[0].at.getTime()).toBeGreaterThanOrEqual(
      now.getTime() - 4 * HOUR - 3 * 60_000,
    );
    expect(plans[plans.length - 1].at.getTime()).toBeLessThan(now.getTime());
    expect(plans.every((p) => p.at >= dayStart)).toBe(true);
  });

  it('is deterministic', () => {
    const a = planDemoOrders({ now, dayStart, mode: 'full' });
    const b = planDemoOrders({ now, dayStart, mode: 'full' });
    expect(a).toEqual(b);
  });

  it('only uses products of the demo menu', () => {
    const keys = new Set(demoContent('de').products.map((p) => p.key));
    for (const plan of planDemoOrders({ now, dayStart, mode: 'full' })) {
      for (const line of plan.lines) {
        expect(keys.has(line.productKey)).toBe(true);
        expect(line.quantity).toBeGreaterThan(0);
      }
    }
  });

  it('leaves the newest food orders open in the kitchen', () => {
    const plans = planDemoOrders({ now, dayStart, mode: 'full' });
    const open = plans.filter((p) => p.kitchenOpen);
    expect(open).toHaveLength(DEMO_OPEN_KITCHEN_ORDERS);
    expect(open.every((p) => hasKitchenLine(p.lines))).toBe(true);
    const newestKitchen = plans
      .filter((p) => hasKitchenLine(p.lines))
      .slice(-DEMO_OPEN_KITCHEN_ORDERS);
    expect(open).toEqual(newestKitchen);
  });

  it('mixes counter and table orders with waiters and tables in range', () => {
    const plans = planDemoOrders({
      now,
      dayStart,
      mode: 'full',
      tableCount: 10,
      waiterCount: 2,
    });
    const tables = plans.filter((p) => p.channel === 'table');
    expect(tables.length).toBeGreaterThanOrEqual(8);
    for (const plan of tables) {
      expect(plan.tableIndex).toBeGreaterThanOrEqual(0);
      expect(plan.tableIndex).toBeLessThan(10);
      expect([0, 1]).toContain(plan.waiterIndex);
    }
    for (const plan of plans.filter((p) => p.channel === 'counter')) {
      expect(plan.tableIndex).toBeNull();
      expect(plan.waiterIndex).toBeNull();
    }
  });

  it('pays with test payments only and keeps two table tabs open', () => {
    const plans = planDemoOrders({ now, dayStart, mode: 'full' });
    const unpaid = plans.filter((p) => p.payment === null);
    expect(unpaid).toHaveLength(DEMO_OPEN_TABLE_ORDERS);
    expect(unpaid.every((p) => p.channel === 'table')).toBe(true);
    const methods = new Set(plans.map((p) => p.payment).filter(Boolean));
    expect(methods).toEqual(new Set(['test_cash', 'test_card']));
  });

  it('uses only test card payments in cashless mode', () => {
    const plans = planDemoOrders({ now, dayStart, mode: 'cashless' });
    const methods = new Set(plans.map((p) => p.payment).filter(Boolean));
    expect(methods).toEqual(new Set(['test_card']));
  });

  it('creates no payments in orders-only mode', () => {
    const plans = planDemoOrders({ now, dayStart, mode: 'orders_only' });
    expect(plans.every((p) => p.payment === null)).toBe(true);
  });

  it('reaches into yesterday shortly after midnight instead of squeezing all orders into minutes', () => {
    const early = new Date('2026-12-01T23:20:00Z'); // 00:20 Berlin
    const window = demoOrderWindow(early, dayStart);
    expect(window.to.getTime() - window.from.getTime()).toBe(4 * HOUR);
  });

  it('stays within today once there is at least an hour of today', () => {
    const morning = new Date('2026-12-02T01:00:00Z'); // 02:00 Berlin
    const window = demoOrderWindow(morning, dayStart);
    expect(window.from.getTime()).toBeGreaterThanOrEqual(dayStart.getTime());
  });

  it('rounds up every second paid table order as a tip', () => {
    const plans = planDemoOrders({
      now: new Date('2026-06-13T18:00:00Z'),
      dayStart: new Date('2026-06-12T22:00:00Z'),
      mode: 'full',
    });
    const tipped = plans.filter((p) => p.tip);
    expect(tipped.length).toBeGreaterThan(0);
    for (const plan of tipped) {
      expect(plan.channel).toBe('table');
      expect(plan.payment).not.toBeNull();
    }
    expect(plans.filter((p) => p.payment === null).every((p) => !p.tip)).toBe(
      true,
    );
  });

  it('gives every waiter cash, card and tips at the tables', () => {
    const plans = planDemoOrders({
      now: new Date('2026-06-13T18:00:00Z'),
      dayStart: new Date('2026-06-12T22:00:00Z'),
      mode: 'full',
    });
    for (const waiter of [0, 1]) {
      const paid = plans.filter(
        (p) => p.waiterIndex === waiter && p.payment !== null,
      );
      expect(paid.some((p) => p.payment === 'test_cash')).toBe(true);
      expect(paid.some((p) => p.payment === 'test_card')).toBe(true);
      expect(paid.some((p) => p.tip && p.payment === 'test_card')).toBe(true);
    }
  });

  it('tips up to the next full euro, at least 30 cents', () => {
    expect(demoTip(12.4)).toBe(0.6);
    expect(demoTip(12.8)).toBe(1.2);
    expect(demoTip(12)).toBe(1);
    expect(demoTip(9.75)).toBe(1.25);
  });
});
