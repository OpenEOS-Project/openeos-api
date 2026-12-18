import { Logger, ServiceUnavailableException } from '@nestjs/common';

import { AdminAction } from '../../database/entities/admin-audit-log.entity';
import type { TseUnit } from '../../database/entities/tse-unit.entity';
import { berlinTime } from './tse-dates';
import { TseMonthlyCycleService } from './tse-monthly-cycle.service';
import { TseStatusService } from './tse-status.service';
import type { PaidEventSpan } from './tse-monthly';

beforeAll(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});

const PLANNED = berlinTime(2026, 11, 30, 20);

function setup(
  options: {
    events?: PaidEventSpan[];
    exportDone?: boolean;
    lifecycle?: 'monthly' | 'persistent';
    unit?: Partial<TseUnit>;
    /** UnitService.qualifyingEvents (bezahlt, endet heute oder spaeter). */
    qualifying?: PaidEventSpan[] | Error;
  } = {},
) {
  const unit = {
    id: 'unit-1',
    organizationId: 'org-1',
    state: 'active',
    serialNumber: 'ff00',
    accessTokenEnc: 'enc:t',
    plannedDeactivationAt: PLANNED,
    deactivationAttempts: 0,
    deactivationNextAttemptAt: null,
    metadata: {},
    ...options.unit,
  } as TseUnit;
  const updates: Array<Partial<TseUnit>> = [];
  const queries: Array<{ text: string; params: unknown[] }> = [];
  const unitRepository = {
    query: jest.fn((text: string, params: unknown[]) => {
      queries.push({ text, params });
      if (text.includes('SET job_locked_until = now()')) {
        return Promise.resolve([[{ id: unit.id }], 1]);
      }
      return Promise.resolve([[], 0]);
    }),
    update: jest.fn((_id: string, patch: Partial<TseUnit>) => {
      updates.push(patch);
      return Promise.resolve();
    }),
    find: jest.fn(() => Promise.resolve([])),
    createQueryBuilder: jest.fn(() => {
      const qb: Record<string, unknown> = {};
      for (const m of ['addSelect', 'where', 'andWhere', 'orderBy'])
        qb[m] = jest.fn(() => qb);
      qb.getMany = jest.fn(() => Promise.resolve([unit]));
      qb.getOne = jest.fn(() =>
        Promise.resolve(
          ['creating', 'active'].includes(unit.state) ? unit : null,
        ),
      );
      return qb;
    }),
  };
  let exportDone = options.exportDone ?? true;
  const exportRepository = {
    count: jest.fn(() => Promise.resolve(exportDone ? 1 : 0)),
  };
  let events = options.events ?? [];
  const units = {
    paidEventsAround: jest.fn(() => Promise.resolve(events)),
    deactivate: jest.fn(() => Promise.resolve(unit)),
    audit: jest.fn(() => Promise.resolve()),
    qualifyingEvents: jest.fn(() =>
      options.qualifying instanceof Error
        ? Promise.reject(options.qualifying)
        : Promise.resolve(options.qualifying ?? []),
    ),
    findLive: jest.fn(() =>
      Promise.resolve(
        ['creating', 'active'].includes(unit.state) ? unit : null,
      ),
    ),
  };
  const exports = { collect: jest.fn(() => Promise.resolve([])) };
  const notify = { notifyPlatformAdmins: jest.fn(() => Promise.resolve(true)) };
  const service = new TseMonthlyCycleService(
    unitRepository as never,
    exportRepository as never,
    {} as never,
    {
      enabled: true,
      lifecycle: options.lifecycle ?? 'monthly',
    } as never,
    units as never,
    exports as never,
    notify as never,
    {
      runExclusive: jest.fn((_n: string, job: () => Promise<void>) => job()),
    } as never,
    { get: jest.fn(() => null) } as never,
  );
  service.retryDelaysMs = [0, 0];
  return {
    service,
    unit,
    units,
    exports,
    notify,
    updates,
    queries,
    setExportDone: (v: boolean) => (exportDone = v),
    setEvents: (v: PaidEventSpan[]) => (events = v),
  };
}

const ev = (id: string, start: Date, end: Date | null): PaidEventSpan => ({
  id,
  name: id,
  startDate: start,
  endDate: end,
});

describe('TseMonthlyCycleService', () => {
  it('does nothing with TSE_LIFECYCLE=persistent', async () => {
    const f = setup({ lifecycle: 'persistent' });
    await f.service.cycleJob();
    expect(f.units.deactivate).not.toHaveBeenCalled();
    expect(f.service.active).toBe(false);
  });

  it('runs the final export in the preparation window (18:00) without deactivating', async () => {
    const f = setup({ exportDone: false });
    const outcome = await f.service.processUnit(
      f.unit,
      berlinTime(2026, 11, 30, 18),
    );
    expect(outcome).toBe('prepared');
    expect(f.exports.collect).toHaveBeenCalledWith(
      f.unit,
      expect.objectContaining({ startNew: true, trigger: 'final' }),
    );
    expect(f.units.deactivate).not.toHaveBeenCalled();
  });

  it('deactivates at 20:00 with reason monthly_cycle and keeps the integration on', async () => {
    const f = setup();
    const outcome = await f.service.processUnit(f.unit, PLANNED);
    expect(outcome).toBe('deactivated');
    expect(f.units.deactivate).toHaveBeenCalledWith(f.unit, {
      reason: 'monthly_cycle',
      userId: null,
      disableIntegration: false,
    });
  });

  it('postpones when a paid event runs at the planned time (event on the last day past midnight)', async () => {
    const f = setup({
      events: [
        ev('party', berlinTime(2026, 11, 30, 18), berlinTime(2026, 12, 1, 2)),
      ],
    });
    const outcome = await f.service.processUnit(
      f.unit,
      berlinTime(2026, 11, 30, 18),
    );
    expect(outcome).toBe('postponed');
    expect(f.units.deactivate).not.toHaveBeenCalled();
    const update = f.queries.find((q) =>
      q.text.includes('planned_deactivation_at = $2'),
    );
    expect((update?.params[1] as Date).toISOString()).toBe(
      '2026-12-31T19:00:00.000Z',
    );
    expect(f.units.audit).toHaveBeenCalledWith(
      AdminAction.TSE_DEACTIVATION_POSTPONED,
      'org-1',
      'unit-1',
      expect.objectContaining({
        details: expect.objectContaining({
          extraMonth: '2026-12',
          costNote: expect.stringContaining('weiteren Monat') as unknown,
        }) as unknown,
      }),
    );
  });

  it('audits a running permanent event only on its first postponement', async () => {
    const kiosk: PaidEventSpan = {
      ...ev('kiosk', berlinTime(2026, 10, 1), null),
      isPermanent: true,
    };
    const f = setup({ events: [kiosk] });
    const warn = jest.spyOn(Logger.prototype, 'warn');
    warn.mockClear();

    // November: erste Verschiebung — Audit und Warnung.
    expect(await f.service.processUnit(f.unit, PLANNED)).toBe('postponed');
    expect(f.units.audit).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(f.unit.metadata.permanentPostponementsAnnounced).toEqual(['kiosk']);

    // Dezember und Januar: still verschoben, kein weiteres Audit.
    for (const planned of [
      berlinTime(2026, 12, 31, 20),
      berlinTime(2027, 1, 31, 20),
    ]) {
      f.unit.plannedDeactivationAt = planned;
      expect(await f.service.processUnit(f.unit, planned)).toBe('postponed');
    }
    expect(f.units.audit).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(f.unit.metadata.postponements).toHaveLength(3);

    // Laeuft zusaetzlich ein normales Fest ueber den Monatswechsel: wieder Audit.
    f.setEvents([
      kiosk,
      ev('silvester', berlinTime(2027, 2, 28, 18), berlinTime(2027, 3, 1, 2)),
    ]);
    const february = berlinTime(2027, 2, 28, 20);
    f.unit.plannedDeactivationAt = february;
    expect(await f.service.processUnit(f.unit, february)).toBe('postponed');
    expect(f.units.audit).toHaveBeenCalledTimes(2);
  });

  it('audits again for a new permanent event', async () => {
    const f = setup({
      events: [
        { ...ev('kiosk-2', berlinTime(2026, 11, 2), null), isPermanent: true },
      ],
      unit: { metadata: { permanentPostponementsAnnounced: ['kiosk'] } },
    });
    expect(await f.service.processUnit(f.unit, PLANNED)).toBe('postponed');
    expect(f.units.audit).toHaveBeenCalledTimes(1);
    expect(f.unit.metadata.permanentPostponementsAnnounced).toEqual([
      'kiosk',
      'kiosk-2',
    ]);
  });

  it('does not postpone for an event in the middle of the month', async () => {
    const f = setup({
      events: [
        ev('mid', berlinTime(2026, 11, 14, 14), berlinTime(2026, 11, 15, 2)),
      ],
    });
    expect(await f.service.processUnit(f.unit, PLANNED)).toBe('deactivated');
  });

  it('waits for the final export until 21:00, then deactivates anyway', async () => {
    const f = setup({ exportDone: false });
    expect(
      await f.service.processUnit(f.unit, berlinTime(2026, 11, 30, 20, 30)),
    ).toBe('waiting_for_export');
    expect(
      await f.service.processUnit(f.unit, berlinTime(2026, 11, 30, 21)),
    ).toBe('deactivated');
  });

  it('records a failed attempt with backoff and the provider error code', async () => {
    const f = setup();
    f.units.deactivate.mockRejectedValue(
      new ServiceUnavailableException({
        code: 'TSE_PROVIDER_ERROR',
        message: 'down',
        params: { requestId: 'r', errorCode: 'E_MAINTENANCE_IN_PROGRESS' },
      }),
    );
    const outcome = await f.service.processUnit(f.unit, PLANNED);
    expect(outcome).toBe('failed');
    expect(f.units.deactivate).toHaveBeenCalledTimes(3);
    expect(f.updates[0]).toMatchObject({
      deactivationAttempts: 1,
      lastErrorCode: 'E_MAINTENANCE_IN_PROGRESS',
      deactivationNextAttemptAt: new Date(PLANNED.getTime() + 5 * 60_000),
    });
  });

  it('respects the backoff before the next attempt', async () => {
    const f = setup({
      unit: {
        deactivationAttempts: 2,
        deactivationNextAttemptAt: new Date(PLANNED.getTime() + 10 * 60_000),
      },
    });
    expect(
      await f.service.processUnit(f.unit, new Date(PLANNED.getTime() + 60_000)),
    ).toBe('backoff');
    expect(f.units.deactivate).not.toHaveBeenCalled();
  });

  it('is idle outside the window', async () => {
    const f = setup();
    expect(
      await f.service.processUnit(f.unit, berlinTime(2026, 11, 30, 17, 59)),
    ).toBe('idle');
  });

  describe('paid event already booked next month (decision 2026-11-06)', () => {
    const dec = () =>
      ev(
        'Weihnachtsmarkt',
        berlinTime(2026, 12, 12, 15),
        berlinTime(2026, 12, 12, 23),
      );
    const plannedUpdate = (f: ReturnType<typeof setup>) =>
      f.queries.find((q) => q.text.includes('planned_deactivation_at = $2'));

    it('18:00: closings only, no final export and no decision yet', async () => {
      const f = setup({ events: [dec()], exportDone: false });
      expect(
        await f.service.processUnit(f.unit, berlinTime(2026, 11, 30, 18)),
      ).toBe('keeping');
      expect(f.exports.collect).not.toHaveBeenCalled();
      expect(plannedUpdate(f)).toBeUndefined();
      expect(f.units.audit).not.toHaveBeenCalled();
    });

    it('20:00: keeps the TSE until the end of the next month with an audit entry (no mail, no export)', async () => {
      const f = setup({ events: [dec()], exportDone: false });
      expect(await f.service.processUnit(f.unit, PLANNED)).toBe('kept');
      expect(f.units.deactivate).not.toHaveBeenCalled();
      expect(f.exports.collect).not.toHaveBeenCalled();
      expect(f.notify.notifyPlatformAdmins).not.toHaveBeenCalled();
      const update = plannedUpdate(f);
      expect((update?.params[1] as Date).toISOString()).toBe(
        '2026-12-31T19:00:00.000Z',
      );
      expect(update?.params[3]).toBe('{keeps}');
      expect(JSON.parse(update?.params[2] as string)).toEqual([
        expect.objectContaining({
          reason: 'paid_event_next_month',
          month: '2026-12',
          from: PLANNED.toISOString(),
          recheckUntil: berlinTime(2026, 12, 1).toISOString(),
          events: [expect.objectContaining({ id: 'Weihnachtsmarkt' })],
        }),
      ]);
      expect(f.units.audit).toHaveBeenCalledWith(
        AdminAction.TSE_KEPT_FOR_NEXT_MONTH,
        'org-1',
        'unit-1',
        expect.objectContaining({
          details: expect.objectContaining({
            eventId: 'Weihnachtsmarkt',
            month: '2026-12',
          }) as unknown,
        }),
      );
    });

    it('event refunded between 18:00 and 20:00: deactivates normally', async () => {
      const f = setup({ events: [dec()] });
      expect(
        await f.service.processUnit(f.unit, berlinTime(2026, 11, 30, 18)),
      ).toBe('keeping');
      f.setEvents([]);
      expect(await f.service.processUnit(f.unit, PLANNED)).toBe('deactivated');
      expect(f.units.audit).not.toHaveBeenCalledWith(
        AdminAction.TSE_KEPT_FOR_NEXT_MONTH,
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });

    it('event booked late on the last day (after the final export started): still kept at 20:00', async () => {
      const f = setup({ exportDone: false });
      expect(
        await f.service.processUnit(f.unit, berlinTime(2026, 11, 30, 18)),
      ).toBe('prepared');
      f.setEvents([dec()]);
      expect(
        await f.service.processUnit(f.unit, berlinTime(2026, 11, 30, 20, 15)),
      ).toBe('kept');
      expect(f.units.deactivate).not.toHaveBeenCalled();
    });

    it('keeps even when the last attempt failed (backoff) – the decision comes first', async () => {
      const f = setup({
        events: [dec()],
        unit: {
          deactivationAttempts: 2,
          deactivationNextAttemptAt: new Date(PLANNED.getTime() + 60 * 60_000),
        },
      });
      expect(
        await f.service.processUnit(
          f.unit,
          new Date(PLANNED.getTime() + 30 * 60_000),
        ),
      ).toBe('kept');
      expect(f.unit.deactivationAttempts).toBe(0);
    });

    it('an event running over the month end stays a postponement (OpenEOS bears the extra month)', async () => {
      const f = setup({
        events: [
          ev('party', berlinTime(2026, 11, 30, 18), berlinTime(2026, 12, 1, 2)),
          dec(),
        ],
      });
      expect(await f.service.processUnit(f.unit, PLANNED)).toBe('postponed');
    });

    it('recheck after the decision: revokes and deactivates when the event is gone before the month change', async () => {
      const kept = berlinTime(2026, 12, 31, 20);
      const f = setup({
        events: [],
        unit: {
          plannedDeactivationAt: kept,
          metadata: {
            keeps: [
              {
                at: PLANNED.toISOString(),
                from: PLANNED.toISOString(),
                to: kept.toISOString(),
                reason: 'paid_event_next_month',
                month: '2026-12',
                events: [
                  {
                    id: 'Weihnachtsmarkt',
                    name: 'Weihnachtsmarkt',
                    startDate: '',
                    endDate: null,
                  },
                ],
                recheckUntil: berlinTime(2026, 12, 1).toISOString(),
                revokedAt: null,
              },
            ],
          },
        },
      });
      expect(
        await f.service.recheckKeep(f.unit, berlinTime(2026, 11, 30, 21, 30)),
      ).toBe('deactivated');
      expect(f.units.audit).toHaveBeenCalledWith(
        AdminAction.TSE_KEEP_REVOKED,
        'org-1',
        'unit-1',
        expect.anything(),
      );
      expect(f.unit.plannedDeactivationAt).toEqual(PLANNED);
    });

    it('recheck with the event still booked: nothing changes', async () => {
      const kept = berlinTime(2026, 12, 31, 20);
      const f = setup({
        events: [dec()],
        unit: {
          plannedDeactivationAt: kept,
          metadata: {
            keeps: [
              {
                at: PLANNED.toISOString(),
                from: PLANNED.toISOString(),
                to: kept.toISOString(),
                reason: 'paid_event_next_month',
                month: '2026-12',
                events: [],
                recheckUntil: berlinTime(2026, 12, 1).toISOString(),
              },
            ],
          },
        },
      });
      expect(
        await f.service.recheckKeep(f.unit, berlinTime(2026, 11, 30, 23)),
      ).toBe('kept');
      expect(f.units.deactivate).not.toHaveBeenCalled();
      expect(
        f.queries.some((q) => q.text.includes('planned_deactivation_at = $2')),
      ).toBe(false);
    });
  });

  describe('TSE_LIFECYCLE=persistent is unaffected', () => {
    const statusService = (lifecycle: 'monthly' | 'persistent') => {
      const units = {
        paidEventsAround: jest.fn(() =>
          Promise.resolve([
            ev(
              'dec',
              berlinTime(2026, 12, 12, 15),
              berlinTime(2026, 12, 12, 23),
            ),
          ]),
        ),
      };
      const service = new TseStatusService(
        {} as never,
        {} as never,
        { enabled: true, lifecycle } as never,
        units as never,
        {} as never,
        {} as never,
        {} as never,
      );
      return { service, units };
    };
    const activeUnit = {
      id: 'unit-1',
      organizationId: 'org-1',
      state: 'active',
      plannedDeactivationAt: PLANNED,
      metadata: {},
    } as unknown as TseUnit;

    it('no keep decision and no deactivation with a booked next month', async () => {
      const f = setup({
        lifecycle: 'persistent',
        events: [ev('dec', berlinTime(2026, 12, 12, 15), null)],
      });
      await f.service.cycleJob();
      expect(await f.service.healthCheck(PLANNED)).toEqual([]);
      expect(f.units.paidEventsAround).not.toHaveBeenCalled();
      expect(f.units.audit).not.toHaveBeenCalled();
    });

    it('status: no deactivation outlook for persistent, outlook for monthly', async () => {
      const persistent = statusService('persistent');
      expect(await persistent.service.lifecycleOutlook(activeUnit)).toBeNull();
      expect(persistent.units.paidEventsAround).not.toHaveBeenCalled();
      const monthly = statusService('monthly');
      expect(await monthly.service.lifecycleOutlook(activeUnit)).toMatchObject({
        expectedDeactivationAt: '2026-12-31T19:00:00.000Z',
        months: [
          { month: '2026-12', reason: 'paid_event_next_month', decided: false },
        ],
      });
      expect(
        await monthly.service.lifecycleOutlook({
          ...activeUnit,
          state: 'deactivated',
        } as TseUnit),
      ).toBeNull();
    });
  });
});

describe('TseMonthlyCycleService — Storno einer Freischaltung', () => {
  // Mittwoch, 2.12.2026 mittags; die TSE laeuft bis Monatsende.
  const NOW = berlinTime(2026, 12, 2, 12);
  const DEC_END = berlinTime(2026, 12, 31, 20);
  const cancelled = {
    organizationId: 'org-1',
    eventId: 'fest',
    eventName: 'Sommerfest',
    cancellationId: 'cancel-1',
  };
  const activeUnit = { plannedDeactivationAt: DEC_END };

  /** Wartet auf den im Hintergrund angestossenen Lauf. */
  async function until(done: () => boolean) {
    for (let i = 0; i < 200 && !done(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  it('no other event needs the TSE: deactivates it right away (export first, system actor)', async () => {
    const f = setup({ unit: activeUnit });
    await expect(
      f.service.onEventUnlockCancelled(cancelled, NOW),
    ).resolves.toBe('deactivating');
    await until(() =>
      f.queries.some((q) =>
        q.params?.[1]?.toString().includes('"outcome":"deactivated"'),
      ),
    );

    const marked = f.queries.find((q) =>
      q.text.includes('{cancellationDeactivation}'),
    );
    expect(JSON.parse(marked?.params[1] as string)).toMatchObject({
      requestedAt: NOW.toISOString(),
      eventId: 'fest',
      cancellationId: 'cancel-1',
      previousPlannedDeactivationAt: DEC_END.toISOString(),
      resolvedAt: null,
    });
    expect(f.exports.collect).toHaveBeenCalled();
    expect(f.units.deactivate).toHaveBeenCalledWith(
      f.unit,
      expect.objectContaining({
        reason: 'event_unlock_cancelled',
        userId: null,
        disableIntegration: false,
        details: expect.objectContaining({
          eventId: 'fest',
          eventName: 'Sommerfest',
          cancellationId: 'cancel-1',
        }) as unknown,
      }),
    );
    // Danach als erledigt vermerkt.
    const resolved = f.queries
      .filter((q) => q.text.includes('{cancellationDeactivation}'))
      .map((q) => JSON.parse(q.params[1] as string) as { outcome?: string })
      .at(-1);
    expect(resolved?.outcome).toBe('deactivated');
  });

  it('keeps the TSE when another paid event runs later this month', async () => {
    const f = setup({
      unit: activeUnit,
      qualifying: [
        ev('markt', berlinTime(2026, 12, 19, 14), berlinTime(2026, 12, 19, 22)),
      ],
    });
    await expect(
      f.service.onEventUnlockCancelled(cancelled, NOW),
    ).resolves.toBe('kept');
    expect(
      f.queries.some((q) => q.text.includes('{cancellationDeactivation}')),
    ).toBe(false);
    expect(f.units.deactivate).not.toHaveBeenCalled();
  });

  it('keeps the TSE when the next paid event is within TSE_KEEP_WINDOW_MONTHS', async () => {
    const f = setup({
      unit: activeUnit,
      qualifying: [
        ev('fasching', berlinTime(2027, 2, 13, 18), berlinTime(2027, 2, 14, 2)),
      ],
    });
    await expect(
      f.service.onEventUnlockCancelled(cancelled, NOW),
    ).resolves.toBe('kept');
    expect(f.units.deactivate).not.toHaveBeenCalled();
  });

  it('ignores the cancelled event itself and events beyond the window', async () => {
    const f = setup({
      unit: activeUnit,
      qualifying: [
        ev('fest', berlinTime(2026, 12, 20, 18), berlinTime(2026, 12, 21, 2)),
        ev('maifest', berlinTime(2027, 5, 1, 10), berlinTime(2027, 5, 1, 22)),
      ],
    });
    await expect(
      f.service.onEventUnlockCancelled(cancelled, NOW),
    ).resolves.toBe('deactivating');
    await until(() => f.units.deactivate.mock.calls.length > 0);
    expect(f.units.deactivate).toHaveBeenCalled();
  });

  it('a TSE still being created is marked and deactivated by the cycle once active', async () => {
    const f = setup({
      unit: { state: 'creating', plannedDeactivationAt: null },
    });
    await expect(
      f.service.onEventUnlockCancelled(cancelled, NOW),
    ).resolves.toBe('after_creation');
    expect(
      f.queries.some((q) => q.text.includes('{cancellationDeactivation}')),
    ).toBe(true);
    expect(f.units.deactivate).not.toHaveBeenCalled();

    // Der Monatslauf zieht den Termin vorgezogener Abmeldungen vor.
    await f.service.run(NOW);
    const advance = f.queries.find((q) =>
      q.text.includes("'cancellationDeactivation' ->> 'requestedAt'"),
    );
    expect(advance?.text).toContain("state = 'active'");
    expect(advance?.text).toContain('activated_at');
  });

  it('nothing to do without a running TSE or with TSE_LIFECYCLE=persistent', async () => {
    const none = setup({ unit: { state: 'deactivated' } });
    await expect(
      none.service.onEventUnlockCancelled(cancelled, NOW),
    ).resolves.toBe('no_tse');
    const persistent = setup({ lifecycle: 'persistent', unit: activeUnit });
    await expect(
      persistent.service.onEventUnlockCancelled(cancelled, NOW),
    ).resolves.toBe('not_applicable');
    expect(persistent.units.deactivate).not.toHaveBeenCalled();
  });

  it('never throws: errors are logged and the operator is alerted', async () => {
    const f = setup({ unit: activeUnit, qualifying: new Error('db gone') });
    await expect(
      f.service.onEventUnlockCancelled(cancelled, NOW),
    ).resolves.toBe('failed');
    expect(f.notify.notifyPlatformAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Cloud-TSE: Abmeldung nach Storno nicht vorgemerkt',
      }),
    );
  });

  it('a provider failure during the deactivation leaves the retry to the cycle', async () => {
    const f = setup({ unit: activeUnit });
    f.units.deactivate.mockRejectedValue(new Error('provider down'));
    await expect(
      f.service.onEventUnlockCancelled(cancelled, NOW),
    ).resolves.toBe('deactivating');
    await until(() => f.updates.length > 0);
    expect(f.units.deactivate).toHaveBeenCalledTimes(3);
    expect(f.updates.at(-1)).toMatchObject({
      deactivationAttempts: 1,
    });
  });

  it('the cycle keeps the TSE after all if a paid event was booked meanwhile', async () => {
    const f = setup({
      unit: {
        plannedDeactivationAt: NOW,
        metadata: {
          cancellationDeactivation: {
            requestedAt: NOW.toISOString(),
            eventId: 'fest',
            eventName: 'Sommerfest',
            cancellationId: 'cancel-1',
            previousPlannedDeactivationAt: DEC_END.toISOString(),
            resolvedAt: null,
          },
        },
      },
      qualifying: [
        ev('neu', berlinTime(2026, 12, 12, 14), berlinTime(2026, 12, 12, 23)),
      ],
    });
    const later = new Date(NOW.getTime() + 15 * 60_000);
    await expect(f.service.processUnit(f.unit, later)).resolves.toBe('kept');
    expect(f.units.deactivate).not.toHaveBeenCalled();
    expect(f.updates[0]).toMatchObject({ plannedDeactivationAt: DEC_END });
    const resolved = f.queries.find((q) =>
      q.text.includes('{cancellationDeactivation}'),
    );
    expect(JSON.parse(resolved?.params[1] as string)).toMatchObject({
      outcome: 'kept',
      resolvedAt: later.toISOString(),
    });
  });

  it('tells the cancel dialog whether the TSE would be switched off', async () => {
    const off = setup({ unit: activeUnit });
    await expect(
      off.service.wouldDeactivateOnCancellation('org-1', 'fest', NOW),
    ).resolves.toBe(true);
    const kept = setup({
      unit: activeUnit,
      qualifying: [
        ev('markt', berlinTime(2026, 12, 19, 14), berlinTime(2026, 12, 19, 22)),
      ],
    });
    await expect(
      kept.service.wouldDeactivateOnCancellation('org-1', 'fest', NOW),
    ).resolves.toBe(false);
    const none = setup({ unit: { state: 'deactivated' } });
    await expect(
      none.service.wouldDeactivateOnCancellation('org-1', 'fest', NOW),
    ).resolves.toBe(false);
  });
});
