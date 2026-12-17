import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { AdminAction } from '../../database/entities/admin-audit-log.entity';
import { TseAutoActivationService } from './tse-auto-activation.service';
import type { QualifyingEvent } from './tse-unit.service';

/**
 * Kostenloser Storno der Freischaltung, die die Cloud-TSE-Integration
 * automatisch eingeschaltet hat (Staging-Befund 2026-12-17): Integration
 * wieder aus, Hinweis „Automatisch eingeschaltet …“ weg bzw. auf die
 * naechste Veranstaltung mit Cloud-TSE.
 */

const ORG = '00000000-0000-4000-8000-0000000000a1';
const CANCELLED = '00000000-0000-4000-8000-0000000000e1';
const OTHER = '00000000-0000-4000-8000-0000000000e2';

beforeAll(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});

function setup(
  options: {
    auto?: Record<string, unknown> | null;
    enabled?: boolean;
    remaining?: QualifyingEvent[];
    live?: boolean;
    tseActive?: boolean;
    tseAvailable?: boolean;
  } = {},
) {
  const settings: Record<string, unknown> = {
    integrations: {
      tse: {
        enabled: options.enabled ?? true,
        ...(options.auto === null
          ? {}
          : {
              auto: options.auto ?? {
                source: 'purchase',
                eventId: CANCELLED,
                eventName: 'Sommerfest',
                path: 'checkout',
                at: '2026-12-17T10:00:00.000Z',
              },
            }),
      },
    },
  };
  const updates: Array<{ sql: string; params: unknown[] }> = [];
  const audit: Array<Record<string, unknown>> = [];
  const manager = {
    query: jest.fn((sql: string, params: unknown[]) => {
      if (sql.includes('FOR UPDATE')) {
        return Promise.resolve([
          {
            country: 'DE',
            operating_mode: 'full',
            operating_mode_legacy: false,
            tse_active: options.tseActive ?? false,
            settings,
          },
        ]);
      }
      updates.push({ sql, params });
      return Promise.resolve([[{ id: ORG }], 1]);
    }),
    getRepository: jest.fn(() => ({
      create: (x: Record<string, unknown>) => x,
      save: (x: Record<string, unknown>) => {
        audit.push(x);
        return Promise.resolve(x);
      },
    })),
  };
  const dataSource = {
    transaction: jest.fn((cb: (m: typeof manager) => unknown) =>
      Promise.resolve(cb(manager)),
    ),
  };
  const units = {
    qualifyingEvents: jest.fn(() => Promise.resolve(options.remaining ?? [])),
    findLive: jest.fn(() =>
      Promise.resolve(options.live ? { id: 'unit-1', state: 'active' } : null),
    ),
  };
  const notify = { settingsChanged: jest.fn() };
  const service = new TseAutoActivationService(
    dataSource as never,
    { enabled: options.tseAvailable ?? true } as never,
    units as never,
    notify as never,
    { get: () => 0 } as unknown as ConfigService,
  );
  const run = () =>
    service.onEventUnlockCancelled({
      organizationId: ORG,
      eventId: CANCELLED,
      eventName: 'Sommerfest',
    });
  return { service, run, updates, audit, units, notify };
}

const event = (id: string, name: string): QualifyingEvent => ({
  id,
  name,
  startDate: new Date('2027-01-10T10:00:00Z'),
  endDate: new Date('2027-01-11T10:00:00Z'),
});

describe('Cloud-TSE integration after a free cancellation', () => {
  it('switches the auto-enabled integration off again (audited, hint gone)', async () => {
    const f = setup();
    await expect(f.run()).resolves.toBe('disabled');
    expect(f.units.qualifyingEvents).toHaveBeenCalledWith(
      ORG,
      expect.any(Date),
      { tseIncluded: true },
    );
    expect(f.updates).toHaveLength(1);
    expect(f.updates[0].sql).toContain("'{integrations,tse}'");
    expect(JSON.parse(f.updates[0].params[1] as string)).toMatchObject({
      enabled: false,
    });
    // ohne `auto` → kein Hinweis „Automatisch eingeschaltet …“
    const written = JSON.parse(f.updates[0].params[1] as string) as {
      auto?: unknown;
    };
    expect(written.auto).toBeUndefined();
    expect(f.audit).toEqual([
      expect.objectContaining({
        action: AdminAction.TSE_INTEGRATION_DISABLED,
        adminUserId: null,
      }),
    ]);
    expect(f.notify.settingsChanged).toHaveBeenCalledWith(ORG);
  });

  it('another event bought with Cloud-TSE remains: stays on, the hint follows that event', async () => {
    const f = setup({
      remaining: [event(CANCELLED, 'Sommerfest'), event(OTHER, 'Herbstfest')],
    });
    await expect(f.run()).resolves.toBe('retargeted');
    expect(f.updates).toHaveLength(1);
    expect(f.updates[0].sql).toContain("'{integrations,tse,auto}'");
    expect(JSON.parse(f.updates[0].params[1] as string)).toMatchObject({
      source: 'purchase',
      eventId: OTHER,
      eventName: 'Herbstfest',
    });
    expect(f.audit).toEqual([]);
  });

  it('a running TSE keeps the integration on (the monthly cycle deregisters it)', async () => {
    const live = setup({ live: true });
    await expect(live.run()).resolves.toBe('kept_tse_live');
    expect(live.updates).toEqual([]);
    const flag = setup({ tseActive: true });
    await expect(flag.run()).resolves.toBe('kept_tse_live');
    expect(flag.updates).toEqual([]);
  });

  it('leaves a manually enabled integration alone', async () => {
    const f = setup({ auto: null });
    await expect(f.run()).resolves.toBe('unchanged');
    expect(f.updates).toEqual([]);
  });

  it('leaves it alone when another purchase switched it on', async () => {
    const f = setup({
      auto: {
        source: 'purchase',
        eventId: OTHER,
        eventName: 'Herbstfest',
        path: 'checkout',
        at: '2026-12-01T10:00:00.000Z',
      },
    });
    await expect(f.run()).resolves.toBe('unchanged');
    expect(f.updates).toEqual([]);
  });

  it('also undoes an automatic switch-on from the operating-mode change for that event', async () => {
    const f = setup({
      auto: {
        source: 'operating_mode',
        eventId: CANCELLED,
        eventName: 'Sommerfest',
        path: null,
        at: '2026-12-01T10:00:00.000Z',
      },
    });
    await expect(f.run()).resolves.toBe('disabled');
  });

  it('server without Cloud-TSE: nothing to do', async () => {
    const f = setup({ tseAvailable: false });
    await expect(f.run()).resolves.toBe('not_applicable');
    expect(f.units.qualifyingEvents).not.toHaveBeenCalled();
  });

  it('never throws (the refund is already booked)', async () => {
    const f = setup();
    f.units.qualifyingEvents.mockRejectedValueOnce(new Error('db down'));
    await expect(f.run()).resolves.toBe('unchanged');
  });
});
