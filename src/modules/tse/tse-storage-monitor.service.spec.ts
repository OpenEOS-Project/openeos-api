import { Logger } from '@nestjs/common';

import type { TseUnit } from '../../database/entities/tse-unit.entity';
import type { CronLockService } from '../../common/redis/cron-lock.service';
import { parseStorageThresholds, type TseConfig } from './tse.config';
import type { TseCryptoService } from './tse-crypto.service';
import type { TseExportService } from './tse-export.service';
import type { TseNotifyService } from './tse-notify.service';
import type { TseProvider } from './provider/tse-provider';
import { TseStorageMonitorService } from './tse-storage-monitor.service';

beforeAll(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});

const CAPACITY = 26_214_400;

function unit(metadata: Record<string, unknown> = {}): TseUnit {
  return {
    id: 'unit-1',
    organizationId: 'org-1',
    state: 'active',
    serialNumber: 'ff00aa11',
    accessTokenEnc: 'enc:token',
    metadata,
  } as unknown as TseUnit;
}

function setup(options: {
  percent: number | null;
  recentExports?: number;
  thresholds?: { warnPercent: number; exportPercent: number };
  units?: TseUnit[];
}) {
  const queries: unknown[][] = [];
  const unitRepository = {
    query: jest.fn((...args: unknown[]) => {
      queries.push(args);
      return Promise.resolve([]);
    }),
    createQueryBuilder: jest.fn(() => {
      const qb = {
        addSelect: () => qb,
        where: () => qb,
        andWhere: () => qb,
        getMany: () => Promise.resolve(options.units ?? [unit()]),
      };
      return qb;
    }),
  };
  const exportRepository = {
    count: jest.fn(() => Promise.resolve(options.recentExports ?? 0)),
  };
  const provider = {
    info: jest.fn(() =>
      Promise.resolve({
        value: {
          storageUsed:
            options.percent === null
              ? null
              : Math.round((CAPACITY * options.percent) / 100),
          storageCapacity: CAPACITY,
        },
        requestId: 'r',
        durationMs: 1,
      }),
    ),
  };
  const exports = {
    collect: jest.fn(() => Promise.resolve([{ id: 'e1' }])),
  };
  const notify = {
    notifyAdmins: jest.fn(() => Promise.resolve()),
    notifyPlatformAdmins: jest.fn(() => Promise.resolve(true)),
  };
  const config = {
    enabled: true,
    settings: {
      storage: options.thresholds ?? { warnPercent: 60, exportPercent: 75 },
    },
  } as unknown as TseConfig;
  const service = new TseStorageMonitorService(
    unitRepository as never,
    exportRepository as never,
    config,
    provider as unknown as TseProvider,
    { decrypt: (v: string) => v.replace('enc:', '') } as TseCryptoService,
    exports as unknown as TseExportService,
    notify as unknown as TseNotifyService,
    {
      runExclusive: async (_n: string, job: () => Promise<void>) => {
        await job();
        return true;
      },
    } as unknown as CronLockService,
  );
  return {
    service,
    provider,
    exports,
    notify,
    exportRepository,
    queries,
  };
}

describe('TseStorageMonitorService', () => {
  it('does nothing below the warning threshold', async () => {
    const t = setup({ percent: 30 });
    const [result] = await t.service.checkAll();
    expect(result).toMatchObject({ action: 'ok', percent: 30 });
    expect(t.provider.info).toHaveBeenCalledWith({
      serialNumber: 'ff00aa11',
      accessToken: 'token',
    });
    expect(t.notify.notifyAdmins).not.toHaveBeenCalled();
    expect(t.exports.collect).not.toHaveBeenCalled();
    expect(t.queries).toHaveLength(0);
  });

  it('warns club and platform once per filling', async () => {
    const t = setup({ percent: 62 });
    expect(await t.service.check(unit())).toMatchObject({ action: 'warned' });
    expect(t.notify.notifyAdmins).toHaveBeenCalledWith(
      'org-1',
      'storage_high',
      expect.arrayContaining([['Belegt', '62 %']]),
    );
    expect(t.notify.notifyPlatformAdmins).toHaveBeenCalledTimes(1);
    // Merker atomar in metadata gesetzt
    expect(String(t.queries[0][0])).toContain('jsonb_build_object');
    expect(t.queries[0][1]).toEqual([
      'unit-1',
      'storageWarnedAt',
      expect.any(String),
    ]);
    expect(t.exports.collect).not.toHaveBeenCalled();

    // Schon gewarnt: kein zweiter Hinweis
    const again = setup({ percent: 65 });
    expect(
      await again.service.check(unit({ storageWarnedAt: '2026-12-18' })),
    ).toMatchObject({ action: 'ok' });
    expect(again.notify.notifyAdmins).not.toHaveBeenCalled();
  });

  it('clears the warning once the storage is free again', async () => {
    const t = setup({ percent: 5 });
    await t.service.check(unit({ storageWarnedAt: '2026-12-18' }));
    expect(String(t.queries[0][0])).toContain('- $2::text');
  });

  it('starts an early export through the normal export flow', async () => {
    const t = setup({ percent: 80 });
    const result = await t.service.check(unit({ storageWarnedAt: 'x' }));
    expect(result).toMatchObject({
      action: 'export_started',
      exported: 1,
      percent: 80,
    });
    expect(t.exports.collect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'unit-1' }),
      { startNew: true, trigger: 'scheduled', waitMs: 300_000 },
    );
  });

  it('warns and exports in one run when jumping past both thresholds', async () => {
    const t = setup({ percent: 90 });
    expect(await t.service.check(unit())).toMatchObject({
      action: 'export_started',
    });
    expect(t.notify.notifyAdmins).toHaveBeenCalledTimes(1);
    expect(t.exports.collect).toHaveBeenCalledTimes(1);
  });

  it('does not start another export within 30 minutes of one', async () => {
    const t = setup({ percent: 85, recentExports: 1 });
    expect(await t.service.check(unit({ storageWarnedAt: 'x' }))).toMatchObject(
      { action: 'export_skipped_recent' },
    );
    expect(t.exports.collect).not.toHaveBeenCalled();
  });

  it('respects disabled steps', async () => {
    const t = setup({
      percent: 90,
      thresholds: { warnPercent: 0, exportPercent: 75 },
    });
    await t.service.check(unit());
    expect(t.notify.notifyAdmins).not.toHaveBeenCalled();
    expect(t.exports.collect).toHaveBeenCalled();

    const off = setup({
      percent: 90,
      thresholds: { warnPercent: 0, exportPercent: 0 },
    });
    await off.service.cronJob();
    expect(off.provider.info).not.toHaveBeenCalled();
  });

  it('ignores missing storage figures and provider errors', async () => {
    const t = setup({ percent: null });
    expect(await t.service.check(unit())).toMatchObject({ action: 'unknown' });
    t.provider.info.mockRejectedValueOnce(new Error('timeout'));
    expect(await t.service.checkAll()).toEqual([
      { unitId: 'unit-1', percent: null, action: 'unknown' },
    ]);
  });
});

describe('parseStorageThresholds', () => {
  it('reads env with defaults and bounds', () => {
    expect(parseStorageThresholds({})).toEqual({
      warnPercent: 60,
      exportPercent: 75,
    });
    expect(
      parseStorageThresholds({
        TSE_STORAGE_WARN_PERCENT: '50',
        TSE_STORAGE_EXPORT_PERCENT: '0',
      }),
    ).toEqual({ warnPercent: 50, exportPercent: 0 });
    expect(
      parseStorageThresholds({
        TSE_STORAGE_WARN_PERCENT: '150',
        TSE_STORAGE_EXPORT_PERCENT: 'x',
      }),
    ).toEqual({ warnPercent: 60, exportPercent: 75 });
  });
});
