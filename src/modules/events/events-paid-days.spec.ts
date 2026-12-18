import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { EventsService } from './events.service';
import { Event } from '../../database/entities/event.entity';
import { Organization } from '../../database/entities/organization.entity';
import { DeploymentService } from '../../common/services/deployment.service';
import { GatewayService } from '../gateway/gateway.service';
import { TestOrderCleanupService } from './test-order-cleanup.service';
import { MonthlyPriceCapService } from './monthly-price-cap.service';
import type { BillingBreakdown } from './monthly-price-cap';

/**
 * Eine bezahlte Veranstaltung darf nicht laenger werden als bezahlt —
 * gezaehlt nach Geschaeftstagen, gemessen an den beim Freischalten
 * festgehaltenen Tagen.
 */
describe('EventsService – bezahlte Dauer', () => {
  function setup(event: Partial<Event>) {
    const organizationRepository = {
      findOne: jest
        .fn()
        .mockResolvedValue({ settings: { timezone: 'Europe/Berlin' } }),
    } as unknown as Repository<Organization>;
    const unused = {} as never;
    const service = new EventsService(
      unused,
      organizationRepository,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused as unknown as GatewayService,
      { billingEnabled: true } as unknown as DeploymentService,
      unused as unknown as TestOrderCleanupService,
      { get: () => undefined } as unknown as ConfigService,
    );
    const check = (start: string, end: string) =>
      (
        service as unknown as {
          assertPaidDurationNotExtended: (
            e: Event,
            s: Date,
            n: Date,
          ) => Promise<void>;
        }
      ).assertPaidDurationNotExtended(
        {
          organizationId: 'org-1',
          billingStatus: 'paid',
          billedDays: null,
          ...event,
        } as Event,
        new Date(start),
        new Date(end),
      );
    return { check };
  }

  it('ein bezahlter Tag laesst sich bis 6 Uhr morgens verlaengern', async () => {
    const { check } = setup({
      startDate: new Date('2026-10-17T20:00+02:00'),
      endDate: new Date('2026-10-17T23:00+02:00'),
      billedDays: 1,
    });
    await expect(
      check('2026-10-17T20:00+02:00', '2026-10-18T06:00+02:00'),
    ).resolves.toBeNull();
    await expect(
      check('2026-10-17T20:00+02:00', '2026-10-18T12:00+02:00'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('nach Kalendertagen bezahlte Tage bleiben nutzbar', async () => {
    // Bezahlt als zwei Kalendertage, nach neuer Regel nur einer.
    const { check } = setup({
      startDate: new Date('2026-10-17T20:00+02:00'),
      endDate: new Date('2026-10-18T02:00+02:00'),
      billedDays: 2,
    });
    await expect(
      check('2026-10-17T20:00+02:00', '2026-10-18T18:00+02:00'),
    ).resolves.toBeNull();
  });

  it('eine unveraenderte Veranstaltung wird nie als verlaengert abgelehnt', async () => {
    // Nach Kalendertagen ein Tag bezahlt, nach Geschaeftstagen zwei.
    const { check } = setup({
      startDate: new Date('2026-10-17T03:00+02:00'),
      endDate: new Date('2026-10-17T23:00+02:00'),
      billedDays: 1,
    });
    await expect(
      check('2026-10-17T03:00+02:00', '2026-10-17T23:00+02:00'),
    ).resolves.toBeNull();
  });

  it('ohne festgehaltene Tage zaehlt der bisherige Zeitraum', async () => {
    const { check } = setup({
      startDate: new Date('2026-10-16T00:00+02:00'),
      endDate: new Date('2026-10-18T00:00+02:00'),
    });
    await expect(
      check('2026-10-16T00:00+02:00', '2026-10-18T00:00+02:00'),
    ).resolves.toBeNull();
    await expect(
      check('2026-10-16T00:00+02:00', '2026-10-19T00:00+02:00'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

/**
 * Mit Monatsdeckel zaehlt beim Verschieben/Verlaengern einer bezahlten
 * Veranstaltung das Geld: was der neue Zeitraum mit dem Deckel kostet,
 * darf nicht ueber dem Bezahlten liegen.
 */
describe('EventsService – bezahlter Zeitraum mit Monatsdeckel', () => {
  function day(key: string): Date {
    return new Date(`${key}T00:00+01:00`);
  }

  function setup(event: Partial<Event>, others: Partial<Event>[] = []) {
    const organization = {
      id: 'org-1',
      eventPriceOverride: null,
      settings: { timezone: 'Europe/Berlin', currency: 'EUR' },
    };
    const organizationRepository = {
      findOne: jest.fn().mockResolvedValue(organization),
    } as unknown as Repository<Organization>;
    const queryBuilder = {
      withDeleted: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      getMany: () =>
        Promise.resolve(
          others.map((o, i) => ({
            id: `other-${i}`,
            name: `Fest ${i + 1}`,
            billingStatus: 'paid',
            ...o,
          })),
        ),
    };
    const eventRepository = {
      createQueryBuilder: () => queryBuilder,
    } as unknown as Repository<Event>;
    const config: Record<string, unknown> = {
      'billing.eventPriceEur': 25,
      'billing.monthlyCapEur': 149,
    };
    const configService = {
      get: (key: string, fallback?: unknown) => config[key] ?? fallback,
    } as unknown as ConfigService;
    const unused = {} as never;
    const service = new EventsService(
      unused,
      organizationRepository,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused as unknown as GatewayService,
      { billingEnabled: true } as unknown as DeploymentService,
      unused as unknown as TestOrderCleanupService,
      configService,
      undefined,
      undefined,
      undefined,
      new MonthlyPriceCapService(eventRepository, configService),
    );
    const paid = {
      id: 'event-1',
      organizationId: 'org-1',
      billingStatus: 'paid',
      ...event,
    } as Event;
    const check = (start: string, end: string) =>
      (
        service as unknown as {
          assertPaidDurationNotExtended: (
            e: Event,
            s: Date,
            n: Date,
          ) => Promise<{
            billingBreakdown: BillingBreakdown;
            billedDays: number;
          } | null>;
        }
      ).assertPaidDurationNotExtended(paid, day(start), day(end));
    return { check };
  }

  const twelveDecember: Partial<Event> = {
    startDate: day('2026-12-01'),
    endDate: day('2026-12-12'),
    billedDays: 12,
    billingBreakdown: {
      pricePerDay: 25,
      monthlyCap: 149,
      months: [{ month: '2026-12', days: 12, base: 300, charged: 149 }],
    },
  };

  it('12 Tage im Dezember auf 20 verlaengern kostet nichts', async () => {
    const { check } = setup(twelveDecember);
    const result = await check('2026-12-01', '2026-12-20');
    expect(result?.billedDays).toBe(20);
    expect(result?.billingBreakdown.months).toEqual([
      { month: '2026-12', days: 20, base: 500, charged: 149 },
    ]);
  });

  it('3 Tage kaufen und auf 30 verlaengern geht nicht umsonst', async () => {
    const { check } = setup({
      startDate: day('2026-12-01'),
      endDate: day('2026-12-03'),
      billedDays: 3,
      billingBreakdown: {
        pricePerDay: 25,
        monthlyCap: 149,
        months: [{ month: '2026-12', days: 3, base: 75, charged: 75 }],
      },
    });
    await expect(check('2026-12-01', '2026-12-30')).rejects.toMatchObject({
      response: {
        reason: 'EVENT_PAID_PERIOD_COSTS_MORE',
        params: { extra: 74, paidDays: 3, requestedDays: 30 },
      },
    });
  });

  it('ueber den Monatswechsel hinaus kostet der neue Monat', async () => {
    const { check } = setup(twelveDecember);
    await expect(check('2026-12-01', '2027-01-02')).rejects.toMatchObject({
      response: {
        reason: 'EVENT_PAID_PERIOD_COSTS_MORE',
        params: { extra: 50 },
      },
    });
  });

  it('im Deckel kostenlos gekauft und in einen leeren Monat geschoben: abgelehnt', async () => {
    const { check } = setup({
      startDate: day('2026-12-20'),
      endDate: day('2026-12-21'),
      billedDays: 2,
      billingBreakdown: {
        pricePerDay: 25,
        monthlyCap: 149,
        months: [{ month: '2026-12', days: 2, base: 50, charged: 0 }],
      },
    });
    await expect(check('2027-01-20', '2027-01-21')).rejects.toMatchObject({
      response: {
        reason: 'EVENT_PAID_PERIOD_COSTS_MORE',
        params: { extra: 50 },
      },
    });
  });

  it('nicht aus einem Monat ziehen, in dem andere am Deckel haengen', async () => {
    const { check } = setup(twelveDecember, [
      {
        billingBreakdown: {
          pricePerDay: 25,
          monthlyCap: 149,
          months: [{ month: '2026-12', days: 2, base: 50, charged: 0 }],
        },
      },
    ]);
    await expect(check('2027-01-01', '2027-01-12')).rejects.toMatchObject({
      response: { reason: 'EVENT_PAID_PERIOD_COSTS_MORE' },
    });
  });

  it('innerhalb des Monats verschieben und verkuerzen bleibt frei', async () => {
    const { check } = setup(twelveDecember);
    await expect(check('2026-12-10', '2026-12-15')).resolves.toBeNull();
  });
});
