import { Logger } from '@nestjs/common';

import { AdminAction } from '../../database/entities/admin-audit-log.entity';
import type { TseUnit } from '../../database/entities/tse-unit.entity';
import type { User } from '../../database/entities/user.entity';
import {
  TseProviderRequestError,
  TseProviderUnavailableError,
} from './provider/tse-provider.errors';
import { berlinTime } from './tse-dates';
import { TseUnitService } from './tse-unit.service';

const ORG = '7d0c7a52-4f43-4a3e-9f8e-0f2b8f3f1a99';
const admin = { id: 'user-1', isSuperAdmin: false } as User;
const superAdmin = { id: 'root', isSuperAdmin: true } as User;

beforeAll(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});

interface Fixture {
  country?: string;
  integration?: boolean;
  events?: Array<{
    id: string;
    name: string;
    startDate: Date;
    endDate: Date | null;
  }>;
  mode?: string;
  /**
   * false = ohne Steuernummer/Anschrift (DSFinV-K-Stammdaten);
   * 'vatIdOnly' = Anschrift und nur USt-IdNr., keine Steuernummer.
   */
  masterData?: boolean | 'vatIdOnly';
  /** Eigene Installation (keine Abrechnung). */
  selfHosted?: boolean;
  /**
   * Storno-Regel des Veranstaltungsmoduls: Fristende je Veranstaltung, die
   * sich noch kostenlos stornieren laesst (fehlt = kein Modul).
   */
  freeCancellation?: jest.Mock;
}

function chain(result: () => unknown) {
  const qb: Record<string, unknown> = {};
  for (const name of [
    'select',
    'addSelect',
    'where',
    'andWhere',
    'orderBy',
    'innerJoin',
    'leftJoinAndSelect',
  ]) {
    qb[name] = jest.fn(() => qb);
  }
  qb.getOne = jest.fn(() => {
    const value = result();
    return Promise.resolve(Array.isArray(value) ? (value[0] ?? null) : value);
  });
  qb.getMany = jest.fn(() => {
    const value = result();
    return Promise.resolve(Array.isArray(value) ? value : value ? [value] : []);
  });
  return qb;
}

function setup(fixture: Fixture = {}) {
  const units = new Map<string, TseUnit>();
  const audit: Array<{ action: string; details: unknown }> = [];
  const sql: string[] = [];
  const organization = {
    id: ORG,
    country: fixture.country ?? 'DE',
    settings: {
      integrations: { tse: { enabled: fixture.integration ?? true } },
      ...(fixture.masterData === false
        ? {}
        : fixture.masterData === 'vatIdOnly'
          ? {
              vatId: 'DE123456789',
              contact: {
                address: 'Sportplatzweg 1',
                zipCode: '12345',
                city: 'Musterdorf',
              },
            }
          : {
              taxNumber: '12/345/67890',
              contact: {
                address: 'Sportplatzweg 1',
                zipCode: '12345',
                city: 'Musterdorf',
              },
            }),
    },
    operatingMode: fixture.mode ?? 'cashless',
  };
  let seq = 0;
  /** Zeilen fuer die Entprell-Abfrage der Betreiber-Warnung. */
  const earlierFailures: Array<{ id: string }> = [];
  const current = () => [...units.values()][0] ?? null;
  const merge = (id: string, patch: Partial<TseUnit>) => {
    units.set(id, { ...units.get(id)!, ...patch });
  };
  const unitRepository = {
    create: jest.fn((data: Partial<TseUnit>) => ({ ...data })),
    save: jest.fn((data: TseUnit) => {
      const defaults: Partial<TseUnit> = {
        attempts: 0,
        createdAt: new Date(),
        clientRegisteredAt: null,
        serialNumber: null,
        accessTokenEnc: null,
        creationId: null,
        activatedAt: null,
      };
      const unit = Object.assign(defaults, data, {
        id: data.id ?? `unit-${++seq}`,
      }) as TseUnit;
      units.set(unit.id, unit);
      return Promise.resolve(unit);
    }),
    update: jest.fn((id: string, patch: Partial<TseUnit>) => {
      merge(id, patch);
      return Promise.resolve();
    }),
    findOne: jest.fn(() => {
      const unit = current();
      return Promise.resolve(
        unit && ['creating', 'active'].includes(unit.state) ? unit : unit,
      );
    }),
    find: jest.fn(() => Promise.resolve([...units.values()])),
    query: jest.fn((text: string, params: unknown[]) => {
      sql.push(text);
      if (text.includes('job_locked_until = now()')) {
        const unit = units.get(params[0] as string);
        return Promise.resolve(
          unit?.state === 'creating' ? [[{ id: unit.id }], 1] : [[], 0],
        );
      }
      if (text.includes('last_error_code = $2')) {
        return Promise.resolve(earlierFailures.splice(0));
      }
      return Promise.resolve([[], 0]);
    }),
    createQueryBuilder: jest.fn(() => chain(current)),
  };
  const manager = {
    update: jest.fn((_entity: unknown, id: string, patch: Partial<TseUnit>) => {
      merge(id, patch);
      return Promise.resolve();
    }),
    query: jest.fn((text: string) => {
      sql.push(text);
      if (text.includes("operating_mode = 'cashless'")) {
        return Promise.resolve(
          organization.operatingMode === 'cashless'
            ? [[{ id: ORG }], 1]
            : [[], 0],
        );
      }
      return Promise.resolve([[], 0]);
    }),
    insert: jest.fn(() => Promise.resolve()),
  };
  const dataSource = {
    transaction: jest.fn((cb: (m: typeof manager) => unknown) =>
      Promise.resolve(cb(manager)),
    ),
    getRepository: jest.fn(() => ({
      create: (x: { action: string; details: unknown }) => x,
      save: (x: { action: string; details: unknown }) => {
        audit.push(x);
        return Promise.resolve(x);
      },
    })),
    query: jest.fn(() => Promise.resolve([])),
  };
  const client = {
    name: 'test-provider',
    createTse: jest.fn(() =>
      Promise.resolve({
        value: { creationId: 'job-1', productType: '850007' },
        requestId: 'r',
        durationMs: 1,
      }),
    ),
    creationStatus: jest
      .fn()
      .mockResolvedValueOnce({
        value: {
          status: 'pending',
          serialNumber: null,
          accessToken: null,
        },
        requestId: 'r',
        durationMs: 1,
      })
      .mockResolvedValue({
        value: {
          status: 'success',
          serialNumber: 'ff00',
          accessToken: 'plain-token',
          errorCode: null,
          errorMessage: null,
        },
        requestId: 'r',
        durationMs: 1,
      }),
    info: jest.fn(() =>
      Promise.resolve({
        value: {
          serialNumber: 'ff00',
          publicKey: 'PK',
          signatureAlgorithm: 'ecdsa-plain-SHA256',
          logTimeFormat: 'unixTime',
          certificationId: 'BSI-K-TR-0000',
          certificateExpirationDate: 2046124799,
        },
        requestId: 'r',
        durationMs: 1,
      }),
    ),
    registerClient: jest.fn(() =>
      Promise.resolve({ value: null, requestId: 'r', durationMs: 1 }),
    ),
    disable: jest.fn(() =>
      Promise.resolve({ value: null, requestId: 'r', durationMs: 1 }),
    ),
  };
  const notify = {
    notifyAdmins: jest.fn(() => Promise.resolve()),
    notifyPlatformAdmins: jest.fn(() => Promise.resolve(true)),
    statusChanged: jest.fn(),
    settingsChanged: jest.fn(),
  };
  const cache = { invalidate: jest.fn() };
  const eventRepository = {
    createQueryBuilder: jest.fn(() => chain(() => fixture.events ?? [])),
  };
  const service = new TseUnitService(
    unitRepository as never,
    { findOne: jest.fn(() => Promise.resolve(organization)) } as never,
    { findOne: jest.fn(() => Promise.resolve({ role: 'admin' })) } as never,
    eventRepository as never,
    { query: jest.fn(() => Promise.resolve([])) } as never,
    dataSource as never,
    {
      enabled: true,
      lifecycle: 'persistent',
      settings: { timeouts: {} },
    } as never,
    client as never,
    {
      encrypt: (s: string) => `enc:${s}`,
      decrypt: (s: string) => s.replace(/^enc:/, ''),
    } as never,
    cache as never,
    notify as never,
    {} as never,
    { runExclusive: jest.fn() } as never,
    { isSelfHosted: fixture.selfHosted ?? false } as never,
    undefined,
    (fixture.freeCancellation
      ? {
          get: jest.fn(() => ({
            freeCancellationDeadlines: fixture.freeCancellation,
          })),
        }
      : undefined) as never,
  );
  service.pollDelays = { firstMs: 0, nextMs: 0 };
  // Anlage im Hintergrund in Tests ausdruecklich anstossen.
  const advance = jest.spyOn(service, 'advance');
  currentAdvance = advance;
  return {
    service,
    units,
    audit,
    sql,
    client,
    notify,
    cache,
    organization,
    advance,
    manager,
    earlierFailures,
    eventRepository,
    dataSource,
    unitRepository,
  };
}

const paidEvent = (start: Date, end: Date | null = null) => ({
  id: 'event-1',
  name: 'Sommerfest',
  startDate: start,
  endDate: end ?? new Date(start.getTime() + 2 * 24 * 3600_000),
});

/** Wartet, bis alle im Hintergrund gestarteten Anlage-Schritte fertig sind. */
let currentAdvance: jest.SpyInstance | null = null;
async function flush() {
  let seen = -1;
  while (currentAdvance && seen !== currentAdvance.mock.results.length) {
    seen = currentAdvance.mock.results.length;
    await Promise.all(
      currentAdvance.mock.results.map((r) => r.value as Promise<void>),
    );
  }
}

describe('TseUnitService — Anlage (Zustandsmaschine)', () => {
  it('creating → provider done → status → client → active', async () => {
    const f = setup({ events: [paidEvent(new Date(Date.now() - 3600_000))] });
    const unit = await f.service.requestCreation(ORG, admin, {}, {});
    expect(unit.state).toBe('creating');
    expect(unit.clientId).toBe('OEOS-7D0C7A524F43');
    expect(unit.trigger).toBe('manual');
    expect(unit.triggerEventId).toBe('event-1');
    await flush();

    const stored = [...f.units.values()][0];
    expect(f.client.createTse).toHaveBeenCalledWith(
      { metadata: expect.stringContaining('"unitId"') as unknown as string },
      { idempotencyKey: stored.id },
    );
    expect(f.client.creationStatus).toHaveBeenCalledTimes(2);
    expect(stored).toMatchObject({
      state: 'active',
      provider: 'test-provider',
      productType: '850007',
      serialNumber: 'ff00',
      accessTokenEnc: 'enc:plain-token',
      publicKey: 'PK',
      signatureAlgorithm: 'ecdsa-plain-SHA256',
      logTimeFormat: 'unixTime',
    });
    expect(stored.certificateExpiresAt?.toISOString()).toBe(
      new Date(2046124799 * 1000).toISOString(),
    );
    expect(f.client.registerClient).toHaveBeenCalledWith(
      { serialNumber: 'ff00', accessToken: 'plain-token' },
      'OEOS-7D0C7A524F43',
    );
    expect(f.sql.some((q) => q.includes('SET tse_active = true'))).toBe(true);
    // „Bargeldlos“ → „Alle Funktionen“, protokolliert
    expect(f.manager.insert).toHaveBeenCalled();
    expect(f.audit.map((a) => a.action)).toEqual([
      AdminAction.TSE_CREATION_REQUESTED,
      AdminAction.TSE_ACTIVATED,
    ]);
    expect(f.cache.invalidate).toHaveBeenCalledWith(ORG);
    expect(f.notify.notifyAdmins).toHaveBeenCalledWith(
      ORG,
      'activated',
      expect.any(Array),
    );
  });

  it('stores the access token before any further step (the provider returns it only once)', async () => {
    const f = setup({ events: [paidEvent(new Date())] });
    f.client.info.mockRejectedValueOnce(
      new TseProviderUnavailableError({
        operation: 'info',
        status: 503,
        errorCode: 'E_MAINTENANCE_IN_PROGRESS',
        message: '',
        requestId: 'r',
      }),
    );
    await f.service.requestCreation(ORG, admin, {}, {});
    await flush();
    const stored = [...f.units.values()][0];
    expect(stored).toMatchObject({
      state: 'creating',
      accessTokenEnc: 'enc:plain-token',
      serialNumber: 'ff00',
    });
    expect(stored.attempts).toBe(1);

    // Naechster Lauf setzt fort, ohne eine zweite TSE anzulegen.
    await f.service.advance(stored.id);
    expect(f.client.createTse).toHaveBeenCalledTimes(1);
    expect([...f.units.values()][0].state).toBe('active');
  });

  it('treats an already registered client as success', async () => {
    const f = setup({ events: [paidEvent(new Date())] });
    f.client.registerClient.mockRejectedValueOnce(
      new TseProviderRequestError({
        operation: 'registerClient',
        status: 400,
        errorCode: 'E_CLIENT_ALREADY_REGISTERED',
        message: '',
        requestId: 'r',
      }),
    );
    await f.service.requestCreation(ORG, admin, {}, {});
    await flush();
    expect([...f.units.values()][0].state).toBe('active');
  });

  it('marks the unit failed when the provider reports a failed creation', async () => {
    const f = setup({ events: [paidEvent(new Date())] });
    f.client.creationStatus.mockReset().mockResolvedValue({
      value: {
        status: 'failure',
        serialNumber: null,
        accessToken: null,
        errorCode: 'E_X',
        errorMessage: 'boom',
      },
      requestId: 'r',
      durationMs: 1,
    });
    await f.service.requestCreation(ORG, admin, {}, {});
    await flush();
    expect([...f.units.values()][0]).toMatchObject({
      state: 'failed',
      lastErrorCode: 'E_X',
    });
    expect(f.audit.map((a) => a.action)).toContain(
      AdminAction.TSE_CREATION_FAILED,
    );
    expect(f.notify.notifyAdmins).toHaveBeenCalledWith(
      ORG,
      'creation_failed',
      expect.any(Array),
    );
  });

  it('is idempotent: a second request returns the running unit', async () => {
    const f = setup({ events: [paidEvent(new Date())] });
    const first = await f.service.requestCreation(ORG, admin, {}, {});
    await flush();
    const second = await f.service.requestCreation(ORG, admin, {}, {});
    expect(second.id).toBe(first.id);
    expect(f.client.createTse).toHaveBeenCalledTimes(1);
  });
});

describe('TseUnitService — Kostenregeln vor der Anlage', () => {
  it('only for Germany', async () => {
    const f = setup({ country: 'AT', events: [paidEvent(new Date())] });
    await expect(
      f.service.requestCreation(ORG, admin, {}, {}),
    ).rejects.toMatchObject({
      response: { code: 'TSE_COUNTRY_NOT_SUPPORTED' },
    });
  });

  it('only with the integration switched on', async () => {
    const f = setup({ integration: false, events: [paidEvent(new Date())] });
    await expect(
      f.service.requestCreation(ORG, admin, {}, {}),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_DISABLED' },
    });
  });

  it('needs the tax number and address for the DSFinV-K first', async () => {
    const f = setup({ masterData: false });
    await expect(
      f.service.requestCreation(ORG, admin, {}, {}),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'TSE_MASTER_DATA_REQUIRED',
        params: { missing: 'taxNumber,street,zip,city' },
      },
    });
    expect(f.units.size).toBe(0);
  });

  it('a VAT ID alone does not replace the German tax number', async () => {
    const f = setup({ masterData: 'vatIdOnly' });
    await expect(
      f.service.requestCreation(ORG, admin, {}, {}),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'TSE_MASTER_DATA_REQUIRED',
        params: { missing: 'taxNumber' },
      },
    });
    expect(f.units.size).toBe(0);
  });

  it('needs a paid event that has not ended', async () => {
    const f = setup({ events: [] });
    await expect(
      f.service.requestCreation(ORG, admin, {}, {}),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'TSE_REQUIRES_PAID_EVENT' },
    });
    expect(f.units.size).toBe(0);
  });

  it('not before the calendar month of the event (no empty month billed)', async () => {
    const now = new Date();
    const inTwoMonths = berlinTime(
      now.getUTCFullYear() + (now.getUTCMonth() >= 10 ? 1 : 0),
      ((now.getUTCMonth() + 2) % 12) + 1,
      14,
      18,
    );
    const f = setup({ events: [paidEvent(inTwoMonths)] });
    const error = await f.service
      .requestCreation(ORG, admin, {}, {})
      .catch((e: unknown) => e);
    expect(error).toMatchObject({
      status: 409,
      response: { code: 'TSE_TOO_EARLY' },
    });
    const params = (
      error as { response: { params: { availableFrom: string } } }
    ).response.params;
    expect(params.availableFrom).toMatch(/^\d{4}-\d{2}-01$/);
  });

  it('super admins may override with a reason (audited, trigger super_admin)', async () => {
    const f = setup({ events: [] });
    await expect(
      f.service.requestCreation(ORG, superAdmin, { override: true }, {}),
    ).rejects.toMatchObject({
      response: { code: 'TSE_OVERRIDE_REASON_REQUIRED' },
    });
    const unit = await f.service.requestCreation(
      ORG,
      superAdmin,
      { override: true, reason: 'Pilot' },
      {},
    );
    expect(unit).toMatchObject({
      trigger: 'super_admin',
      overrideReason: 'Pilot',
    });
  });

  it('an org admin cannot override', async () => {
    const f = setup({ events: [] });
    await expect(
      f.service.requestCreation(
        ORG,
        admin,
        { override: true, reason: 'bitte' },
        {},
      ),
    ).rejects.toMatchObject({ response: { code: 'TSE_REQUIRES_PAID_EVENT' } });
  });
});

describe('TseUnitService — nicht in der kostenlosen Stornofrist', () => {
  // Fest am Sonntag, 20.12.2026, 18:00 Berlin; kostenlos stornierbar bis
  // Sonntag, 13.12.2026, 18:00 (= 17:00 UTC).
  const start = berlinTime(2026, 12, 20, 18);
  const deadline = berlinTime(2026, 12, 13, 18);
  const tenDaysBefore = new Date(start.getTime() - 10 * 24 * 3600_000);
  /** Wie EventUnlockCancellationService: Frist nur, solange sie laeuft. */
  const policy = (cancellableIds: string[] = ['event-1']) =>
    jest.fn((_org: string, ids: string[], now: Date) =>
      Promise.resolve(
        new Map(
          ids
            .filter((id) => cancellableIds.includes(id))
            .filter(() => now.getTime() < deadline.getTime())
            .map((id) => [id, deadline] as [string, Date]),
        ),
      ),
    );

  it('bought 10 days before: blocked until the free-cancellation deadline', async () => {
    const freeCancellation = policy();
    const f = setup({ events: [paidEvent(start)], freeCancellation });
    const result = await f.service.eligibility(f.organization, tenDaysBefore);
    expect(result).toMatchObject({
      ok: false,
      reason: 'TSE_TOO_EARLY',
      availableFrom: '2026-12-13',
      availableAt: deadline.toISOString(),
      tooEarlyReason: 'cancellation_window',
      event: { id: 'event-1', name: 'Sommerfest' },
    });
    expect(freeCancellation).toHaveBeenCalledWith(
      ORG,
      ['event-1'],
      tenDaysBefore,
    );
    // Eine Minute vor Fristende noch gesperrt, mit Fristende frei.
    await expect(
      f.service.eligibility(
        f.organization,
        new Date(deadline.getTime() - 60_000),
      ),
    ).resolves.toMatchObject({ ok: false, reason: 'TSE_TOO_EARLY' });
    await expect(
      f.service.eligibility(f.organization, deadline),
    ).resolves.toMatchObject({ ok: true, event: { id: 'event-1' } });
  });

  it('the 409 says when and why (cancellation still free)', async () => {
    jest.useFakeTimers({
      now: tenDaysBefore,
      doNotFake: [
        'setTimeout',
        'clearTimeout',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'nextTick',
        'queueMicrotask',
      ],
    });
    try {
      const f = setup({
        events: [paidEvent(start)],
        freeCancellation: policy(),
      });
      const error = await f.service
        .requestCreation(ORG, admin, {}, {})
        .catch((e: unknown) => e);
      expect(error).toMatchObject({
        status: 409,
        response: {
          code: 'TSE_TOO_EARLY',
          message:
            'Die Cloud-TSE kannst du ab dem 13.12.2026 um 18:00 Uhr anlegen. Bis dahin kannst du die Veranstaltung „Sommerfest“ noch kostenlos stornieren.',
          params: {
            availableFrom: '2026-12-13',
            availableAt: deadline.toISOString(),
            reason: 'cancellation_window',
            eventId: 'event-1',
          },
        },
      });
      expect(f.units.size).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('bought within 7 days (no free cancellation): allowed right away', async () => {
    const f = setup({
      events: [paidEvent(start)],
      freeCancellation: policy([]),
    });
    await expect(
      f.service.eligibility(
        f.organization,
        new Date(start.getTime() - 5 * 24 * 3600_000),
      ),
    ).resolves.toMatchObject({ ok: true, reason: null });
  });

  it('waived unlock (not cancellable): the month rule as before', async () => {
    const f = setup({
      events: [paidEvent(start)],
      freeCancellation: policy([]),
    });
    await expect(
      f.service.eligibility(f.organization, berlinTime(2026, 11, 25, 12)),
    ).resolves.toMatchObject({
      ok: false,
      availableFrom: '2026-12-01',
      tooEarlyReason: 'month',
    });
    await expect(
      f.service.eligibility(f.organization, tenDaysBefore),
    ).resolves.toMatchObject({ ok: true });
  });

  it('deadline before the event month: the month still wins', async () => {
    // Fest am 3.12.: Frist 26.11., Monatsbeginn 1.12.
    const early = berlinTime(2026, 12, 3, 18);
    const f = setup({
      events: [paidEvent(early)],
      freeCancellation: jest.fn(() =>
        Promise.resolve(new Map([['event-1', berlinTime(2026, 11, 26, 18)]])),
      ),
    });
    await expect(
      f.service.eligibility(f.organization, berlinTime(2026, 11, 20, 12)),
    ).resolves.toMatchObject({
      ok: false,
      availableFrom: '2026-12-01',
      tooEarlyReason: 'month',
    });
  });

  it('another, non-cancellable event in the same month allows it', async () => {
    const f = setup({
      events: [
        paidEvent(start),
        {
          id: 'event-2',
          name: 'Weihnachtsmarkt',
          startDate: berlinTime(2026, 12, 27, 14),
          endDate: berlinTime(2026, 12, 27, 22),
        },
      ],
      freeCancellation: policy(['event-1']),
    });
    await expect(
      f.service.eligibility(f.organization, tenDaysBefore),
    ).resolves.toMatchObject({ ok: true, event: { id: 'event-2' } });
  });

  it('self-hosted (no billing): the old rule, the policy is not asked', async () => {
    const freeCancellation = policy();
    const f = setup({
      events: [paidEvent(start)],
      freeCancellation,
      selfHosted: true,
    });
    await expect(
      f.service.eligibility(f.organization, tenDaysBefore),
    ).resolves.toMatchObject({ ok: true });
    expect(freeCancellation).not.toHaveBeenCalled();
  });

  it('super admins can still override with a reason', async () => {
    jest.useFakeTimers({
      now: tenDaysBefore,
      doNotFake: [
        'setTimeout',
        'clearTimeout',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'nextTick',
        'queueMicrotask',
      ],
    });
    try {
      const f = setup({
        events: [paidEvent(start)],
        freeCancellation: policy(),
      });
      const unit = await f.service.requestCreation(
        ORG,
        superAdmin,
        { override: true, reason: 'Verein will testen' },
        {},
      );
      expect(unit).toMatchObject({
        state: 'creating',
        trigger: 'super_admin',
        overrideReason: 'Verein will testen',
        triggerEventId: 'event-1',
      });
      await flush();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('TseUnitService — Deaktivieren', () => {
  it('requires an explicit confirm', async () => {
    const f = setup({ events: [paidEvent(new Date())] });
    await expect(
      f.service.deactivateByUser(ORG, admin, {}, {}),
    ).rejects.toMatchObject({
      response: { code: 'TSE_DEACTIVATION_CONFIRM_REQUIRED' },
    });
  });

  it('disables the secure element, flips tse_active off and switches the integration off', async () => {
    const f = setup({ events: [paidEvent(new Date())] });
    await f.service.requestCreation(ORG, admin, {}, {});
    await flush();
    await f.service.deactivateByUser(
      ORG,
      admin,
      { confirm: true, confirmRunningEvent: true, reason: 'Verein aufgelöst' },
      {},
    );
    expect(f.client.disable).toHaveBeenCalledWith({
      serialNumber: 'ff00',
      accessToken: 'plain-token',
    });
    expect([...f.units.values()][0]).toMatchObject({
      state: 'deactivated',
      deactivationReason: 'Verein aufgelöst',
    });
    expect(f.sql.some((q) => q.includes('SET tse_active = false'))).toBe(true);
    expect(f.sql.some((q) => q.includes("'{integrations,tse}'"))).toBe(true);
    expect(f.audit.map((a) => a.action)).toContain(AdminAction.TSE_DEACTIVATED);
  });

  it('asks for a second confirmation while an event with Cloud-TSE runs', async () => {
    const f = setup({ events: [paidEvent(new Date(Date.now() - 3600_000))] });
    await f.service.requestCreation(ORG, admin, {}, {});
    await flush();
    await expect(
      f.service.deactivateByUser(ORG, admin, { confirm: true }, {}),
    ).rejects.toMatchObject({
      response: {
        code: 'TSE_DEACTIVATION_EVENT_RUNNING',
        params: { events: [{ id: 'event-1' }] },
      },
    });
    expect(f.client.disable).not.toHaveBeenCalled();
    await f.service.deactivateByUser(
      ORG,
      admin,
      { confirm: true, confirmRunningEvent: true },
      {},
    );
    expect(f.client.disable).toHaveBeenCalled();
  });

  it('needs no second confirmation when the event has not started yet', async () => {
    const fixture = { events: [paidEvent(new Date(Date.now() - 3600_000))] };
    const f = setup(fixture);
    await f.service.requestCreation(ORG, admin, {}, {});
    await flush();
    // Next event in five days, nothing runs now.
    fixture.events = [paidEvent(new Date(Date.now() + 5 * 86_400_000))];
    await f.service.deactivateByUser(ORG, admin, { confirm: true }, {});
    expect(f.client.disable).toHaveBeenCalled();
  });

  it('after a cancelled unlock: system actor, audit details, own notice, integration stays on', async () => {
    const f = setup({ events: [paidEvent(new Date())] });
    await f.service.requestCreation(ORG, admin, {}, {});
    await flush();
    const unit = [...f.units.values()][0];
    await f.service.deactivate(unit, {
      reason: 'event_unlock_cancelled',
      userId: null,
      disableIntegration: false,
      details: { eventId: 'event-1', eventName: 'Sommerfest' },
    });
    expect([...f.units.values()][0]).toMatchObject({
      state: 'deactivated',
      deactivatedByUserId: null,
      deactivationReason: 'event_unlock_cancelled',
    });
    expect(f.sql.some((q) => q.includes("'{integrations,tse}'"))).toBe(false);
    const entry = f.audit.find(
      (a) => a.action === (AdminAction.TSE_DEACTIVATED as string),
    ) as unknown as {
      adminUserId: string | null;
      reason: string;
      details: Record<string, unknown>;
    };
    expect(entry).toMatchObject({
      adminUserId: null,
      reason: 'event_unlock_cancelled',
      details: { eventId: 'event-1', eventName: 'Sommerfest' },
    });
    expect(f.notify.notifyAdmins).toHaveBeenCalledWith(
      ORG,
      'cancellation_deactivated',
      expect.arrayContaining([
        [
          'Grund',
          'Freischaltung storniert („Sommerfest“) – automatisch abgemeldet',
        ],
      ]),
    );
  });
});

describe('TseUnitService — Staging-Befunde 2026-12-17', () => {
  const creditExhausted = () =>
    new TseProviderRequestError({
      operation: 'createTse',
      status: 400,
      errorCode: 'E_CREDIT_TOKEN_TSE_LIMIT_REACHED',
      message:
        'Please ask your vendor to replenish the credit token [request abc]',
      requestId: 'abc',
    });

  it('a final failure also alerts the platform operator, not only the club', async () => {
    const f = setup({ events: [paidEvent(new Date())] });
    f.client.createTse.mockRejectedValueOnce(creditExhausted());
    await f.service.requestCreation(ORG, admin, {}, {});
    await flush();
    await new Promise((resolve) => setImmediate(resolve));
    expect([...f.units.values()][0]).toMatchObject({
      state: 'failed',
      lastErrorCode: 'E_CREDIT_TOKEN_TSE_LIMIT_REACHED',
    });
    expect(f.notify.notifyAdmins).toHaveBeenCalledWith(
      ORG,
      'creation_failed',
      expect.any(Array),
    );
    expect(f.notify.notifyPlatformAdmins).toHaveBeenCalledTimes(1);
    expect(f.notify.notifyPlatformAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: expect.stringContaining('Guthaben') as unknown as string,
      }),
    );
    // Guthabenfehler: plattformweit entprellt (keine Organisation im Filter).
    const dedupe = f.unitRepository.query.mock.calls.find(([text]) =>
      text.includes('last_error_code = $2'),
    );
    expect(dedupe?.[1]).toEqual([
      expect.any(String),
      'E_CREDIT_TOKEN_TSE_LIMIT_REACHED',
      null,
    ]);
  });

  it('does not alert the operator again for the same failure within 24 h', async () => {
    const f = setup({ events: [paidEvent(new Date())] });
    f.earlierFailures.push({ id: 'unit-earlier' });
    f.client.createTse.mockRejectedValueOnce(creditExhausted());
    await f.service.requestCreation(ORG, admin, {}, {});
    await flush();
    await new Promise((resolve) => setImmediate(resolve));
    expect([...f.units.values()][0].state).toBe('failed');
    expect(f.notify.notifyAdmins).toHaveBeenCalled();
    expect(f.notify.notifyPlatformAdmins).not.toHaveBeenCalled();
  });

  it('other final failures are de-duplicated per organization', async () => {
    const f = setup({ events: [paidEvent(new Date())] });
    f.client.creationStatus.mockReset().mockResolvedValue({
      value: {
        status: 'failure',
        serialNumber: null,
        accessToken: null,
        errorCode: 'E_X',
        errorMessage: 'boom',
      },
      requestId: 'r',
      durationMs: 1,
    });
    await f.service.requestCreation(ORG, admin, {}, {});
    await flush();
    await new Promise((resolve) => setImmediate(resolve));
    const dedupe = f.unitRepository.query.mock.calls.find(([text]) =>
      text.includes('last_error_code = $2'),
    );
    expect(dedupe?.[1]).toEqual([expect.any(String), 'E_X', ORG]);
    expect(f.notify.notifyPlatformAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'Cloud-TSE: Anlage endgültig gescheitert',
      }),
    );
  });

  it('eligibility only counts events bought with Cloud-TSE', async () => {
    const f = setup({ events: [paidEvent(new Date())] });
    await f.service.eligibility(f.organization as never);
    const qb = f.eventRepository.createQueryBuilder.mock.results[0].value as {
      andWhere: jest.Mock;
    };
    expect(qb.andWhere).toHaveBeenCalledWith('event.tseIncluded = true');
  });

  it('automatic creation skips events bought without Cloud-TSE', async () => {
    const f = setup();
    await f.service.autoCreate(new Date());
    const [text] = f.dataSource.query.mock.calls[0] as unknown as [string];
    expect(text).toContain('e.tse_included IS TRUE');
  });
});
