import { Logger } from '@nestjs/common';

import { TseCreditMonitorService } from './tse-credit-monitor.service';
import { parseLowCreditThreshold } from './tse.config';

beforeAll(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});

function setup(
  options: {
    remaining?: number | null;
    capabilities?: string[];
    threshold?: number;
    enabled?: boolean;
  } = {},
) {
  const store = new Map<string, string>();
  const redis = {
    get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    set: jest.fn((key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve('OK');
    }),
    del: jest.fn((key: string) => {
      store.delete(key);
      return Promise.resolve(1);
    }),
  };
  const credit = {
    remaining: 'remaining' in options ? (options.remaining ?? null) : 3,
  };
  const provider = {
    capabilities: jest.fn(() =>
      Promise.resolve(new Set(options.capabilities ?? ['credit_info'])),
    ),
    creditInfo: jest.fn(() =>
      Promise.resolve({
        value: {
          state: 'active',
          remainingTses: credit.remaining,
          validProductTypes: [],
        },
        requestId: 'r',
        durationMs: 1,
      }),
    ),
  };
  const notify = { notifyPlatformAdmins: jest.fn(() => Promise.resolve(true)) };
  const service = new TseCreditMonitorService(
    {
      enabled: options.enabled ?? true,
      lowCreditThreshold: options.threshold ?? 5,
    } as never,
    provider as never,
    notify as never,
    { runExclusive: jest.fn() } as never,
    redis as never,
  );
  return { service, provider, notify, redis, credit };
}

const day = (n: number) => new Date(Date.UTC(2026, 11, 17 + n, 7));

describe('TseCreditMonitorService — low provider credit', () => {
  it('warns the platform operator at or below the threshold', async () => {
    const f = setup({ remaining: 5 });
    await expect(f.service.check(day(0))).resolves.toBe('warned');
    expect(f.notify.notifyPlatformAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Cloud-TSE: nur noch 5 TSE-Anlagen möglich',
      }),
    );
  });

  it('says so plainly when the credit is used up', async () => {
    const f = setup({ remaining: 0 });
    await f.service.check(day(0));
    expect(f.notify.notifyPlatformAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Cloud-TSE: Guthaben beim Anbieter aufgebraucht',
      }),
    );
  });

  it('no warning above the threshold, unknown or unlimited credit', async () => {
    for (const remaining of [6, null, -1]) {
      const f = setup({ remaining });
      await f.service.check(day(0));
      expect(f.notify.notifyPlatformAdmins).not.toHaveBeenCalled();
    }
  });

  it('does not repeat every day; again when it drops further or after 7 days', async () => {
    const f = setup({ remaining: 2 });
    await expect(f.service.check(day(0))).resolves.toBe('warned');
    await expect(f.service.check(day(1))).resolves.toBe('already_warned');
    f.credit.remaining = 1;
    await expect(f.service.check(day(2))).resolves.toBe('warned');
    await expect(f.service.check(day(8))).resolves.toBe('already_warned');
    await expect(f.service.check(day(9))).resolves.toBe('warned');
    expect(f.notify.notifyPlatformAdmins).toHaveBeenCalledTimes(3);
  });

  it('after a top-up it starts over', async () => {
    const f = setup({ remaining: 2 });
    await f.service.check(day(0));
    f.credit.remaining = 50;
    await expect(f.service.check(day(1))).resolves.toBe('ok');
    f.credit.remaining = 4;
    await expect(f.service.check(day(2))).resolves.toBe('warned');
  });

  it('respects a configured threshold', async () => {
    const f = setup({ remaining: 3, threshold: 2 });
    await expect(f.service.check(day(0))).resolves.toBe('ok');
  });

  it('plugins without credit_info are not asked', async () => {
    const f = setup({ capabilities: ['usage_report'] });
    await expect(f.service.check(day(0))).resolves.toBe('unsupported');
    expect(f.provider.creditInfo).not.toHaveBeenCalled();
  });

  it('a failing plugin is logged, never thrown', async () => {
    const f = setup();
    f.provider.creditInfo.mockRejectedValueOnce(new Error('down'));
    await expect(f.service.check(day(0))).resolves.toBe('failed');
  });

  it('TSE_LOW_CREDIT_THRESHOLD: integer >= 0, default 5', () => {
    expect(parseLowCreditThreshold(undefined)).toBe(5);
    expect(parseLowCreditThreshold('')).toBe(5);
    expect(parseLowCreditThreshold('0')).toBe(0);
    expect(parseLowCreditThreshold('12')).toBe(12);
    expect(parseLowCreditThreshold('-1')).toBe(5);
    expect(parseLowCreditThreshold('abc')).toBe(5);
  });
});
