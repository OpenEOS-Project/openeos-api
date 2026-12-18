import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import {
  Event,
  EVENT_PAID_BILLING_STATUSES,
} from '../../database/entities/event.entity';
import {
  countBillableDaysByMonth,
  normalizeBusinessDayStartHour,
} from '../../common/utils/event-schedule.util';
import {
  allocateMonthlyCap,
  capRetention,
  normalizeMonthlyCap,
  parseBillingBreakdown,
  round2,
  type BillingBreakdown,
  type CapRetention,
  type MonthUsage,
} from './monthly-price-cap';

/** Was fuer die Rechnung von einer Organisation gebraucht wird. */
export interface CapOrganization {
  id: string;
  settings?: { timezone?: string } | null;
  eventPriceOverride?: number | string | null;
}

/**
 * Monatsdeckel: Verbrauch der Organisation je Monat lesen und Kaeufe einer
 * Organisation nacheinander abwickeln. Die Rechnung selbst steht in
 * monthly-price-cap.ts.
 */
@Injectable()
export class MonthlyPriceCapService {
  private readonly logger = new Logger(MonthlyPriceCapService.name);

  constructor(
    @InjectRepository(Event)
    private readonly eventRepository: Repository<Event>,
    private readonly configService: ConfigService,
  ) {}

  /** `BILLING_MONTHLY_CAP_EUR`; 0 = kein Deckel. */
  get monthlyCap(): number {
    return normalizeMonthlyCap(
      this.configService.get<number>('billing.monthlyCapEur', 149),
    );
  }

  /** Tagespreis der Organisation (Sonderpreis oder EVENT_PRICE_EUR). */
  dayPriceOf(organization: CapOrganization): number {
    const override = organization.eventPriceOverride;
    return override !== null && override !== undefined
      ? Number(override)
      : this.configService.get<number>('billing.eventPriceEur', 25);
  }

  /**
   * Anteilige Erstattung beim Storno dieser Freischaltung (siehe
   * capRetention). Ohne Deckel beim Kauf: alles erstattbar.
   */
  async retentionOf(
    event: Pick<
      Event,
      | 'id'
      | 'billingBreakdown'
      | 'startDate'
      | 'endDate'
      | 'priceCharged'
      | 'tseSurcharge'
    >,
    organization: CapOrganization,
    manager?: EntityManager,
  ): Promise<CapRetention> {
    const paid = Number(event.priceCharged ?? 0);
    const pricePerDay = this.dayPriceOf(organization);
    const breakdown = this.breakdownOf(event, organization, pricePerDay);
    if (!(breakdown.monthlyCap > 0) || breakdown.months.length === 0) {
      return { retained: 0, refund: round2(Math.max(0, paid)), months: [] };
    }
    const usage = await this.usage(
      organization,
      breakdown.months.map((m) => m.month),
      { excludeEventId: event.id, pricePerDay, manager },
    );
    return capRetention({
      breakdown,
      usage,
      paid,
      surcharge: Number(event.tseSurcharge ?? 0),
    });
  }

  /**
   * Nach dem Storno: den einbehaltenen Anteil den uebrigen Freischaltungen
   * auf den Deckel anrechnen (ihre bezahlten Betraege bleiben). Altfaelle
   * ohne Aufteilung bekommen dabei ihre abgeleitete Aufteilung gespeichert.
   */
  async applyTransfers(
    retention: CapRetention,
    organization: CapOrganization,
    manager: EntityManager,
  ): Promise<void> {
    const adds = new Map<string, Map<string, number>>();
    for (const m of retention.months) {
      for (const t of m.transfers) {
        const perMonth = adds.get(t.id) ?? new Map<string, number>();
        perMonth.set(m.month, round2((perMonth.get(m.month) ?? 0) + t.add));
        adds.set(t.id, perMonth);
      }
    }
    if (adds.size === 0) return;
    const repository = manager.getRepository(Event);
    const pricePerDay = this.dayPriceOf(organization);
    for (const [id, perMonth] of adds) {
      const other = await repository.findOne({
        where: { id },
        withDeleted: true,
      });
      if (!other) continue;
      const breakdown = this.breakdownOf(other, organization, pricePerDay);
      const months = breakdown.months.map((m) => ({
        ...m,
        charged: round2(m.charged + (perMonth.get(m.month) ?? 0)),
      }));
      await repository.update(
        { id },
        { billingBreakdown: { ...breakdown, months } },
      );
    }
  }

  private get businessDayStartHour(): number {
    return normalizeBusinessDayStartHour(
      this.configService.get<number>('billing.businessDayStartHour'),
    );
  }

  private timeZoneOf(organization: CapOrganization): string {
    return organization.settings?.timezone || 'Europe/Berlin';
  }

  /** Tage je Monat eines Zeitraums (Geschaeftstage, Zeitzone der Organisation). */
  monthDaysOf(
    organization: CapOrganization,
    startDate: Date | string | null,
    endDate: Date | string | null,
  ): { month: string; days: number }[] {
    return countBillableDaysByMonth(
      startDate,
      endDate,
      this.timeZoneOf(organization),
      this.businessDayStartHour,
    );
  }

  /**
   * Die festgehaltene Aufteilung einer freigeschalteten Veranstaltung. Bei
   * Altfaellen ohne Aufteilung: Tage je Monat aus dem Zeitraum, voller
   * Tagespreis (vor dem Deckel gab es keinen) — `pricePerDay` ist dann der
   * heutige Tagespreis der Organisation.
   */
  breakdownOf(
    event: Pick<Event, 'billingBreakdown' | 'startDate' | 'endDate'>,
    organization: CapOrganization,
    pricePerDay: number,
  ): BillingBreakdown {
    const stored = parseBillingBreakdown(event.billingBreakdown);
    if (stored) return stored;
    return {
      pricePerDay,
      monthlyCap: 0,
      months: allocateMonthlyCap({
        monthDays: this.monthDaysOf(
          organization,
          event.startDate,
          event.endDate,
        ),
        pricePerDay,
        monthlyCap: 0,
      }),
    };
  }

  /**
   * Was andere, noch gueltige Freischaltungen der Organisation in diesen
   * Monaten angerechnet haben. Gueltig = bezahlt oder auf Rechnung
   * (EVENT_PAID_BILLING_STATUSES), auch geloeschte Veranstaltungen (das
   * Geld ist geflossen). Erlassene, Demo- und stornierte (Status wieder
   * `none`) zaehlen nicht. `excludeEventId`: die Veranstaltung selbst.
   */
  async usage(
    organization: CapOrganization,
    months: readonly string[],
    options: {
      excludeEventId?: string | null;
      pricePerDay: number;
      manager?: EntityManager;
    },
  ): Promise<Map<string, MonthUsage>> {
    const result = new Map<string, MonthUsage>();
    if (months.length === 0) return result;
    const sorted = [...months].sort();
    const [fy, fm] = sorted[0].split('-').map(Number);
    const [ly, lm] = sorted[sorted.length - 1].split('-').map(Number);
    // Grosszuegig eingrenzen (Zeitzonen, 6-Uhr-Grenze), genau zaehlt die Aufteilung.
    const from = new Date(Date.UTC(fy, fm - 1, 1) - 2 * 86_400_000);
    const until = new Date(Date.UTC(ly, lm, 1) + 2 * 86_400_000);

    const repository = options.manager
      ? options.manager.getRepository(Event)
      : this.eventRepository;
    const query = repository
      .createQueryBuilder('event')
      .withDeleted()
      .where('event.organizationId = :organizationId', {
        organizationId: organization.id,
      })
      .andWhere('event.billingStatus IN (:...statuses)', {
        statuses: [...EVENT_PAID_BILLING_STATUSES],
      })
      .andWhere('event.startDate < :until', { until })
      .andWhere('COALESCE(event.endDate, event.startDate) >= :from', { from });
    if (options.excludeEventId) {
      query.andWhere('event.id != :excludeEventId', {
        excludeEventId: options.excludeEventId,
      });
    }
    const events = await query.getMany();

    const wanted = new Set(months);
    for (const event of events) {
      const breakdown = this.breakdownOf(
        event,
        organization,
        options.pricePerDay,
      );
      for (const m of breakdown.months) {
        if (!wanted.has(m.month)) continue;
        const usage = result.get(m.month) ?? {
          base: 0,
          charged: 0,
          events: [],
        };
        usage.base = round2(usage.base + m.base);
        usage.charged = round2(usage.charged + m.charged);
        usage.events.push({
          id: event.id,
          name: event.name,
          base: m.base,
          charged: m.charged,
        });
        result.set(m.month, usage);
      }
    }
    return result;
  }

  /**
   * Kaeufe einer Organisation nacheinander: zwei gleichzeitige Kaeufe im
   * selben Monat saehen sonst beide den vollen Deckel. Postgres-Advisory-
   * Lock je Organisation auf einer eigenen Verbindung; dieselbe Sperre
   * nimmt der Storno in seiner Transaktion (`lockInTransaction`).
   */
  async withOrganizationLock<T>(
    organizationId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const dataSource = this.eventRepository.manager?.connection;
    if (!dataSource || typeof dataSource.createQueryRunner !== 'function') {
      return work();
    }
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    try {
      await runner.query(
        `SELECT pg_advisory_lock(hashtext('openeos-billing:' || $1))`,
        [organizationId],
      );
      try {
        return await work();
      } finally {
        await runner
          .query(
            `SELECT pg_advisory_unlock(hashtext('openeos-billing:' || $1))`,
            [organizationId],
          )
          .catch((error: Error) =>
            this.logger.warn(
              `Abrechnungssperre für ${organizationId} nicht gelöst: ${error.message}`,
            ),
          );
      }
    } finally {
      await runner.release();
    }
  }

  /** Dieselbe Sperre innerhalb einer Transaktion (bis zu deren Ende). */
  static async lockInTransaction(
    manager: EntityManager,
    organizationId: string,
  ): Promise<void> {
    await manager.query(
      `SELECT pg_advisory_xact_lock(hashtext('openeos-billing:' || $1))`,
      [organizationId],
    );
  }
}
