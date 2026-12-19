import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, MoreThanOrEqual, Repository } from 'typeorm';

import { CronLockService } from '../../common/redis/cron-lock.service';
import { AdminAction } from '../../database/entities/admin-audit-log.entity';
import { TseExport } from '../../database/entities/tse-export.entity';
import { TseUnit } from '../../database/entities/tse-unit.entity';
import { CashPointClosingService } from '../dsfinvk/cash-point-closing.service';
import {
  businessDateOf,
  businessDayRange,
  businessDayStartHour,
} from '../dsfinvk/dsfinvk-master';
import { errorCodeOf, errorMessageOf } from './provider/tse-provider.errors';
import { TseConfig } from './tse.config';
import { localDate, localParts } from './tse-dates';
import { TseExportService } from './tse-export.service';
import {
  EVENT_UNLOCK_CANCELLED_REASON,
  EXPORT_GRACE_MS,
  PREPARE_BEFORE_MS,
  backoffMs,
  blockingEvents,
  currentKeep,
  eventsInMonth,
  eventsNeedingTse,
  pendingCancellationDeactivation,
  isDeactivationOverdue,
  keepsOf,
  localMonthRange,
  monthKey,
  keepReasonFor,
  monthlyPhase,
  plannedDeactivationFor,
  plannedDeactivationOfNextMonth,
  postponedDeactivation,
  upcomingEvents,
  DEFAULT_KEEP_WINDOW_MONTHS,
  type PaidEventSpan,
  type TseCancellationDeactivation,
  type TseKeep,
  type UpcomingEvents,
} from './tse-monthly';
import { TseNotifyService } from './tse-notify.service';
import { rowsOf } from './tse-sql.util';
import { TseUnitService } from './tse-unit.service';

/** Eintrag in `tse_units.metadata.postponements`. */
export interface TsePostponement {
  at: string;
  from: string;
  to: string;
  reason: 'paid_event_running';
  /** Monat, den der TSE-Anbieter dadurch zusaetzlich berechnet (`YYYY-MM`). */
  extraMonth: string;
  events: {
    id: string;
    name: string;
    startDate: string;
    endDate: string | null;
  }[];
}

export type MonthlyOutcome =
  | 'idle'
  | 'locked'
  | 'postponed'
  | 'keeping'
  | 'kept'
  | 'keep_revoked'
  | 'prepared'
  | 'waiting_for_export'
  | 'backoff'
  | 'failed'
  | 'deactivated';

/** Was die Gesundheitspruefung und die Super-Admin-Liste melden. */
export interface TseHealthIssue {
  unitId: string;
  organizationId: string;
  organizationName: string | null;
  serialNumber: string | null;
  kind:
    | 'no_paid_event_this_month'
    | 'deactivation_overdue'
    | 'no_planned_deactivation';
  month: string;
  plannedDeactivationAt: string | null;
}

/** Wie viele TSEs ein Lauf gleichzeitig bearbeitet (Exporte warten). */
const CONCURRENCY = 5;
/** Je Lauf hoechstens so lange auf einen Abschlussexport warten. */
const EXPORT_WAIT_MS = 60_000;
/** Sperre je TSE (laenger als ein Lauf, kuerzer als zwei). */
const UNIT_LOCK = `interval '20 minutes'`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Lebenszyklus `monthly` (TSE_LIFECYCLE, Standard; Entscheidung
 * 2026-11-04, Cloud-TSE-Plan §8.3). Der TSE-Anbieter berechnet volle Monate:
 * eine TSE kostet jeden Monat, in dessen Vormonat sie nicht abgemeldet
 * wurde. Deshalb:
 *
 * - **Termin**: letzter Tag des Monats der Aktivierung, 20:00 Berlin
 *   (`planned_deactivation_at`, Puffer vor dem Monatswechsel auch in UTC).
 *   Weitere Veranstaltungen im selben Monat nutzen die TSE mit.
 * - **Ablauf** (alle 15 min, ab 18:00 des letzten Tages wirksam):
 *   ab 18:00 Kassenabschluesse abgelaufener Geschaeftstage und
 *   Abschlussexport (starten, abholen); ab 20:00 Abmeldung
 *   (`disableSecureElement`, Grund `monthly_cycle`, Protokolleintrag mit
 *   Zeitraum = TSE-Wechsel fuer die Verfahrensdokumentation), danach
 *   Abholen des automatischen Abmelde-Exports (taeglich bis 35 Tage,
 *   TseExportService). Ohne fertigen Abschlussexport wird ab 21:00
 *   trotzdem abgemeldet — die Abmeldung vor dem Monatswechsel hat Vorrang.
 * - **Ausnahme**: laufen zum Termin die Geschaeftstage (6–6 Uhr) einer
 *   bezahlten Veranstaltung (auch ueber den Monatswechsel), bleibt die TSE
 *   und bekommt den Termin am Ende des Folgemonats (Protokoll
 *   `tse_deactivation_postponed` mit Kostenhinweis, `metadata.postponements`).
 * - **Folgemonat** (Entscheidung 2026-11-06): hat der Verein im Folgemonat
 *   schon eine bezahlte Veranstaltung (Geschaeftstag beginnt dort), bleibt
 *   die TSE ebenfalls (spart Aktivierung und Mitteilung ans Finanzamt):
 *   ab 18:00 nur Kassenabschluesse, kein Abschlussexport; um 20:00 neuer
 *   Termin Ende des Folgemonats (`tse_kept_for_next_month`,
 *   `metadata.keeps`). Bis zum Monatswechsel prueft jeder Lauf nach — ist
 *   die Veranstaltung storniert/erstattet, wird doch abgemeldet
 *   (`tse_keep_revoked`).
 * - **Fenster** (Entscheidung 2026-11-30, Tarif S des Anbieters: 10 €
 *   Aktivierung, 3,90 € je Monat): beginnt die naechste bezahlte
 *   Veranstaltung erst in M+2 … M+`TSE_KEEP_WINDOW_MONTHS` (Standard 3),
 *   bleibt die TSE genauso — Leerlaufmonate sind billiger als eine neue
 *   TSE und gehen auf OpenEOS, nicht auf den Verein. Jeden Monat neu
 *   entschieden; ist die Luecke groesser, wird abgemeldet.
 * - **Garantie**: Fehler → Wiederholung mit Backoff; um 22:00 noch aktiv →
 *   Mail an den Betreiber (`tse_deactivation_overdue`) und roter Hinweis in
 *   der Super-Admin-Liste. Mehrere Instanzen: CronLockService je Lauf,
 *   `job_locked_until` je TSE; jeder Schritt ist wiederholbar.
 * - **Gesundheitspruefung** taeglich 07:00: aktive TSE in einem Monat ohne
 *   bezahlte Veranstaltung (darf nie vorkommen) → Mail an den Betreiber.
 */
@Injectable()
export class TseMonthlyCycleService {
  private readonly logger = new Logger(TseMonthlyCycleService.name);
  /** Wartezeiten zwischen den Abmeldeversuchen eines Laufs (Tests: 0). */
  retryDelaysMs = [2_000, 10_000];

  constructor(
    @InjectRepository(TseUnit)
    private readonly unitRepository: Repository<TseUnit>,
    @InjectRepository(TseExport)
    private readonly exportRepository: Repository<TseExport>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: TseConfig,
    private readonly units: TseUnitService,
    private readonly exports: TseExportService,
    private readonly notify: TseNotifyService,
    private readonly cronLock: CronLockService,
    private readonly moduleRef: ModuleRef,
  ) {}

  get active(): boolean {
    return this.config.enabled && this.config.lifecycle === 'monthly';
  }

  /** `TSE_KEEP_WINDOW_MONTHS` (Standard 3). */
  get keepWindowMonths(): number {
    return this.config.keepWindowMonths ?? DEFAULT_KEEP_WINDOW_MONTHS;
  }

  // ------------------------------------------------------------ Zeitplan

  /**
   * Alle 15 Minuten. Ausserhalb von 18:00–24:00 am Monatsletzten gibt es
   * in der Regel nichts zu tun (eine Abfrage); ueberfaellige Abmeldungen
   * werden aber auch danach weiter versucht.
   */
  @Cron('0 */15 * * * *', { name: 'tse-monthly-cycle' })
  async cycleJob(): Promise<void> {
    if (!this.active) return;
    await this.cronLock.runExclusive('tse-monthly-cycle', async () => {
      await this.run();
    });
  }

  /** Taeglich 07:00 (Berlin): Gesundheitspruefung. */
  @Cron('0 7 * * *', { name: 'tse-monthly-health', timeZone: 'Europe/Berlin' })
  async healthJob(): Promise<void> {
    if (!this.active) return;
    await this.cronLock.runExclusive('tse-monthly-health', async () => {
      await this.healthCheck(new Date(), { alert: true });
    });
  }

  async run(now = new Date()): Promise<Record<string, MonthlyOutcome>> {
    await this.backfillPlanned(now);
    await this.advancePlannedForCancellations();
    const due = await this.unitRepository
      .createQueryBuilder('unit')
      .addSelect('unit.accessTokenEnc')
      .where(`unit.state = 'active'`)
      .andWhere('unit.plannedDeactivationAt IS NOT NULL')
      .andWhere('unit.plannedDeactivationAt <= :horizon', {
        horizon: new Date(now.getTime() + PREPARE_BEFORE_MS),
      })
      .orderBy('unit.plannedDeactivationAt', 'ASC')
      .getMany();
    const kept = await this.keptAwaitingMonthChange(now);
    const outcomes: Record<string, MonthlyOutcome> = {};
    const work: Array<{ unit: TseUnit; recheck: boolean }> = [
      ...due.map((unit) => ({ unit, recheck: false })),
      ...kept
        .filter((unit) => !due.some((d) => d.id === unit.id))
        .map((unit) => ({ unit, recheck: true })),
    ];
    for (let i = 0; i < work.length; i += CONCURRENCY) {
      const batch = work.slice(i, i + CONCURRENCY);
      await Promise.all(
        batch.map(async ({ unit, recheck }) => {
          outcomes[unit.id] = await this.processUnitLocked(unit, now, recheck);
        }),
      );
    }
    await this.alertOverdue(now);
    const counts = Object.values(outcomes).filter((o) => o !== 'idle');
    if (counts.length) {
      this.logger.log(`Monthly TSE cycle: ${JSON.stringify(countBy(counts))}`);
    }
    return outcomes;
  }

  /**
   * Offene Abmeldung nach Storno (`metadata.cancellationDeactivation`):
   * Termin auf den Storno vorziehen — bzw. auf die Aktivierung, wenn die
   * TSE beim Storno noch angelegt wurde. Danach greift der normale Ablauf
   * (Abschlussexport, Abmeldung, Wiederholung, Warnung nach 2 h).
   */
  async advancePlannedForCancellations(): Promise<void> {
    await this.unitRepository.query(
      `UPDATE tse_units
          SET planned_deactivation_at = GREATEST(
                (metadata -> 'cancellationDeactivation' ->> 'requestedAt')::timestamptz,
                COALESCE(activated_at, '-infinity'::timestamptz)),
              deactivation_attempts = 0,
              deactivation_next_attempt_at = NULL,
              deactivation_alerted_at = NULL,
              updated_at = now()
        WHERE state = 'active'
          AND jsonb_typeof(metadata -> 'cancellationDeactivation') = 'object'
          AND (metadata -> 'cancellationDeactivation' ->> 'resolvedAt') IS NULL
          AND (planned_deactivation_at IS NULL
               OR planned_deactivation_at > GREATEST(
                    (metadata -> 'cancellationDeactivation' ->> 'requestedAt')::timestamptz,
                    COALESCE(activated_at, '-infinity'::timestamptz)))`,
    );
  }

  /** Aktive TSEs ohne Termin (vor dieser Version angelegt): Ende dieses Monats. */
  async backfillPlanned(now: Date): Promise<void> {
    await this.unitRepository.query(
      `UPDATE tse_units SET planned_deactivation_at = $1
        WHERE state = 'active' AND planned_deactivation_at IS NULL`,
      [plannedDeactivationFor(now)],
    );
  }

  /**
   * Behaltene TSEs, deren urspruenglicher Termin vorbei ist, deren Monat
   * aber noch laeuft: bis zum Monatswechsel kann eine Stornierung die
   * Entscheidung noch kippen.
   */
  private keptAwaitingMonthChange(now: Date): Promise<TseUnit[]> {
    return this.unitRepository
      .createQueryBuilder('unit')
      .addSelect('unit.accessTokenEnc')
      .where(`unit.state = 'active'`)
      .andWhere(`jsonb_typeof(unit.metadata -> 'keeps') = 'array'`)
      .andWhere(`(unit.metadata -> 'keeps' -> -1 ->> 'revokedAt') IS NULL`)
      .andWhere(
        `(unit.metadata -> 'keeps' -> -1 ->> 'from')::timestamptz <= :now`,
        { now },
      )
      .andWhere(
        `(unit.metadata -> 'keeps' -> -1 ->> 'recheckUntil')::timestamptz > :now`,
        { now },
      )
      .getMany();
  }

  // ------------------------------------------------------------ je TSE

  private async processUnitLocked(
    unit: TseUnit,
    now: Date,
    recheck = false,
  ): Promise<MonthlyOutcome> {
    const claimed = rowsOf<{ id: string }>(
      await this.unitRepository.query(
        `UPDATE tse_units SET job_locked_until = now() + ${UNIT_LOCK}
          WHERE id = $1 AND state = 'active'
            AND (job_locked_until IS NULL OR job_locked_until < now())
          RETURNING id`,
        [unit.id],
      ),
    );
    if (claimed.length === 0) return 'locked';
    try {
      return recheck
        ? await this.recheckKeep(unit, now)
        : await this.processUnit(unit, now);
    } catch (error) {
      this.logger.error(
        `Monthly cycle for TSE unit ${unit.id} failed: ${errorMessageOf(error)}`,
      );
      return 'failed';
    } finally {
      await this.unitRepository
        .query(`UPDATE tse_units SET job_locked_until = NULL WHERE id = $1`, [
          unit.id,
        ])
        .catch(() => undefined);
    }
  }

  async processUnit(unit: TseUnit, now: Date): Promise<MonthlyOutcome> {
    const planned = unit.plannedDeactivationAt
      ? new Date(unit.plannedDeactivationAt)
      : plannedDeactivationFor(now);
    const phase = monthlyPhase(planned, now);
    if (phase === 'idle') return 'idle';

    // Abmeldung nach Storno: braucht inzwischen doch eine Veranstaltung
    // die TSE (neu gebucht, Termin verschoben)? Dann bleibt sie, mit dem
    // normalen Termin zum Monatsende.
    const cancellation = pendingCancellationDeactivation(unit);
    if (cancellation) {
      const needed = await this.eventsNeedingTse(
        unit.organizationId,
        now,
        cancellation.eventId,
      );
      if (needed.length > 0) {
        await this.keepAfterCancellation(unit, cancellation, needed, now);
        return 'kept';
      }
    }

    // Ausnahme: laufen zum Termin (oder jetzt, wenn er vorbei ist) die
    // Geschaeftstage einer bezahlten Veranstaltung, bleibt die TSE.
    const at = now.getTime() > planned.getTime() ? now : planned;
    const events = await this.units.paidEventsAround(unit.organizationId, at);
    const blocking = blockingEvents(events, at, businessDayStartHour());
    if (blocking.length > 0) {
      await this.postpone(unit, planned, at, blocking);
      return 'postponed';
    }

    // Naechste bezahlte Veranstaltung im Fenster (Folgemonat bis
    // TSE_KEEP_WINDOW_MONTHS): TSE behalten. Entschieden wird erst zum
    // Termin (20:00) — bis dahin kann die Veranstaltung noch storniert oder
    // kurzfristig gebucht werden. Kein Abschlussexport, die taeglichen
    // Exporte laufen weiter; Kassenabschluesse wie sonst.
    const upcoming = upcomingEvents(
      events,
      planned,
      this.keepWindowMonths,
      businessDayStartHour(),
    );
    if (upcoming) {
      await this.closeBusinessDays(unit, now);
      if (phase === 'prepare') return 'keeping';
      await this.keep(unit, planned, upcoming, now);
      return 'kept';
    }

    // Vorbereitung (ab 18:00) und vor der Abmeldung: Abschlussexport.
    let exportDone = await this.finalExportDone(unit, planned);
    if (!exportDone) {
      await this.startFinalExport(unit);
      exportDone = await this.finalExportDone(unit, planned);
    }
    if (phase === 'prepare') {
      await this.closeBusinessDays(unit, now);
      return 'prepared';
    }

    if (
      unit.deactivationNextAttemptAt &&
      new Date(unit.deactivationNextAttemptAt).getTime() > now.getTime()
    ) {
      return 'backoff';
    }
    if (!exportDone && now.getTime() < planned.getTime() + EXPORT_GRACE_MS) {
      return 'waiting_for_export';
    }
    if (!exportDone) {
      this.logger.warn(
        `TSE ${unit.serialNumber ?? unit.id}: final export not downloaded – deactivating anyway (the provider exports the rest on deactivation)`,
      );
    }

    await this.closeBusinessDays(unit, now);
    return this.deactivateWithRetry(unit, now, exportDone);
  }

  private async deactivateWithRetry(
    unit: TseUnit,
    now: Date,
    finalExport: boolean,
  ): Promise<MonthlyOutcome> {
    let lastError: unknown = null;
    const cancellation = pendingCancellationDeactivation(unit);
    for (let attempt = 0; attempt <= this.retryDelaysMs.length; attempt++) {
      if (attempt > 0) await sleep(this.retryDelaysMs[attempt - 1]);
      try {
        await this.units.deactivate(unit, {
          reason: cancellation
            ? EVENT_UNLOCK_CANCELLED_REASON
            : 'monthly_cycle',
          userId: null,
          disableIntegration: false,
          details: cancellation
            ? {
                eventId: cancellation.eventId,
                eventName: cancellation.eventName,
                cancellationId: cancellation.cancellationId,
                requestedAt: cancellation.requestedAt,
                finalExport,
              }
            : undefined,
        });
        if (cancellation) {
          await this.resolveCancellation(
            unit,
            cancellation,
            'deactivated',
            now,
          );
        }
        this.logger.log(
          `TSE ${unit.serialNumber ?? unit.id} of org ${unit.organizationId} deactivated ${cancellation ? `after the unlock of event ${cancellation.eventId} was cancelled` : 'at month end'} (final export ${finalExport ? 'downloaded' : 'missing'})`,
        );
        // Den automatischen Abmelde-Export holt der taegliche Lauf bis zu
        // 35 Tage lang ab; hier nur ein erster Versuch.
        void this.exports
          .collect({ ...unit, state: 'deactivated' } as TseUnit, {
            startNew: false,
            trigger: 'deactivation',
          })
          .catch(() => undefined);
        return 'deactivated';
      } catch (error) {
        lastError = error;
      }
    }
    const attempts = (unit.deactivationAttempts ?? 0) + 1;
    const code = deactivationErrorCode(lastError);
    await this.unitRepository.update(unit.id, {
      deactivationAttempts: attempts,
      deactivationNextAttemptAt: new Date(now.getTime() + backoffMs(attempts)),
      lastErrorCode: code.slice(0, 60),
      lastErrorMessage: errorMessageOf(lastError).slice(0, 500),
      lastErrorAt: now,
    });
    this.logger.error(
      `Month-end deactivation of TSE ${unit.serialNumber ?? unit.id} failed (attempt ${attempts}): ${code}`,
    );
    return 'failed';
  }

  private async keep(
    unit: TseUnit,
    planned: Date,
    upcoming: UpcomingEvents,
    now: Date,
  ): Promise<void> {
    const booked = upcoming.events;
    const to = plannedDeactivationOfNextMonth(planned);
    const entry: TseKeep = {
      at: now.toISOString(),
      from: planned.toISOString(),
      to: to.toISOString(),
      reason: keepReasonFor(upcoming.monthsAhead),
      monthsAhead: upcoming.monthsAhead,
      eventMonth: upcoming.eventMonth,
      windowMonths: this.keepWindowMonths,
      month: monthKey(to),
      events: booked.map((e) => ({
        id: e.id,
        name: e.name,
        startDate: e.startDate.toISOString(),
        endDate: e.endDate ? e.endDate.toISOString() : null,
      })),
      recheckUntil: localMonthRange(planned).to.toISOString(),
      revokedAt: null,
    };
    const keeps = [...keepsOf(unit), entry].slice(-24);
    await this.writePlan(unit, to, 'keeps', keeps);
    const names = booked.map((e) => `„${e.name}“`).join(', ');
    const nextMonth = upcoming.monthsAhead <= 1;
    const eventMonthName = germanMonthOfKey(upcoming.eventMonth);
    // Leerlaufmonat bis zur Veranstaltung: OpenEOS-Kosten, nicht dem
    // Verein berechnet (wie die Ausnahme „laeuft zum Termin“).
    const costNote = nextMonth
      ? null
      : `Die TSE bleibt im ${germanMonth(to)} ohne Veranstaltung aktiv – günstiger als eine neue TSE im ${eventMonthName}. Der TSE-Anbieter berechnet den Monat, OpenEOS trägt ihn.`;
    await this.units.audit(
      AdminAction.TSE_KEPT_FOR_NEXT_MONTH,
      unit.organizationId,
      unit.id,
      {
        details: {
          serialNumber: unit.serialNumber,
          plannedDeactivationAt: entry.from,
          newPlannedDeactivationAt: entry.to,
          month: entry.month,
          reason: entry.reason,
          monthsAhead: upcoming.monthsAhead,
          eventMonth: upcoming.eventMonth,
          windowMonths: entry.windowMonths,
          eventId: booked[0].id,
          events: entry.events,
          ...(costNote ? { costNote } : {}),
        },
        reason: nextMonth
          ? `Bezahlte Veranstaltung im ${germanMonth(to)} schon gebucht (${names}) – die TSE bleibt aktiv, keine neue Aktivierung.`
          : `Nächste bezahlte Veranstaltung im ${eventMonthName} (${names}, in ${upcoming.monthsAhead} Monaten) – die TSE bleibt aktiv, keine neue Aktivierung. ${costNote}`,
      },
    );
    this.logger.log(
      `TSE ${unit.serialNumber ?? unit.id} of org ${unit.organizationId}: kept for ${entry.month} (paid event in ${upcoming.eventMonth}, ${upcoming.monthsAhead} month(s) ahead: ${names}), next deactivation ${entry.to}`,
    );
  }

  /**
   * Nach der Behalten-Entscheidung bis zum Monatswechsel: gibt es die
   * bezahlte Veranstaltung im Folgemonat noch? Sonst Entscheidung widerrufen
   * und wie sonst zum Monatsende abmelden.
   */
  async recheckKeep(unit: TseUnit, now: Date): Promise<MonthlyOutcome> {
    const keep = currentKeep(unit);
    if (!keep) return 'idle';
    const from = new Date(keep.from);
    const events = await this.units.paidEventsAround(unit.organizationId, from);
    const upcoming = upcomingEvents(
      events,
      from,
      this.keepWindowMonths,
      businessDayStartHour(),
    );
    if (upcoming) return 'kept';

    const keeps = keepsOf(unit).map((k, i, all) =>
      i === all.length - 1 ? { ...k, revokedAt: now.toISOString() } : k,
    );
    await this.writePlan(unit, from, 'keeps', keeps);
    await this.units.audit(
      AdminAction.TSE_KEEP_REVOKED,
      unit.organizationId,
      unit.id,
      {
        details: {
          serialNumber: unit.serialNumber,
          plannedDeactivationAt: keep.from,
          month: keep.month,
          events: keep.events,
        },
        reason:
          (keep.monthsAhead ?? 1) <= 1
            ? `Keine bezahlte Veranstaltung mehr im ${germanMonth(new Date(keep.to))} – die TSE wird doch zum Monatsende abgemeldet.`
            : `Keine bezahlte Veranstaltung mehr in den nächsten ${this.keepWindowMonths} Monaten – die TSE wird doch zum Monatsende abgemeldet.`,
      },
    );
    this.logger.warn(
      `TSE ${unit.serialNumber ?? unit.id} of org ${unit.organizationId}: keep for ${keep.month} revoked (paid event gone) – deactivating at month end`,
    );
    const outcome = await this.processUnit(unit, now);
    return outcome === 'idle' ? 'keep_revoked' : outcome;
  }

  /** Neuer Termin + Liste in `metadata` (Fehlversuche/Warnung zurueckgesetzt). */
  private async writePlan(
    unit: TseUnit,
    planned: Date,
    key: 'keeps' | 'postponements',
    list: unknown[],
  ): Promise<void> {
    await this.unitRepository.query(
      `UPDATE tse_units
          SET planned_deactivation_at = $2,
              deactivation_attempts = 0,
              deactivation_next_attempt_at = NULL,
              deactivation_alerted_at = NULL,
              metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), $4::text[], $3::jsonb, true),
              updated_at = now()
        WHERE id = $1`,
      [unit.id, planned, JSON.stringify(list), `{${key}}`],
    );
    unit.plannedDeactivationAt = planned;
    unit.deactivationAttempts = 0;
    unit.deactivationNextAttemptAt = null;
    unit.metadata = { ...(unit.metadata ?? {}), [key]: list };
  }

  private async postpone(
    unit: TseUnit,
    planned: Date,
    at: Date,
    blocking: PaidEventSpan[],
  ): Promise<void> {
    const to = postponedDeactivation(at);
    const entry: TsePostponement = {
      at: new Date().toISOString(),
      from: planned.toISOString(),
      to: to.toISOString(),
      reason: 'paid_event_running',
      extraMonth: monthKey(to),
      events: blocking.map((e) => ({
        id: e.id,
        name: e.name,
        startDate: e.startDate.toISOString(),
        endDate: e.endDate ? e.endDate.toISOString() : null,
      })),
    };
    const previous = Array.isArray(unit.metadata?.postponements)
      ? (unit.metadata.postponements as TsePostponement[])
      : [];
    const postponements = [...previous, entry].slice(-24);
    /* Dauerbetrieb ohne Ende verschiebt die Abmeldung jeden Monat — das ist
       der Normalfall, keine Ausnahme. Protokolliert (Audit + Warnung) wird
       nur die erste Verschiebung je Dauerbetrieb; gemerkt in
       `metadata.permanentPostponementsAnnounced` (nicht in der auf 24
       Eintraege gekappten Liste, sonst kaeme die Meldung nach zwei Jahren
       wieder). */
    const announced = announcedPermanentEvents(unit.metadata);
    const fresh = blocking.filter(
      (e) => !(isOpenPermanentSpan(e) && announced.includes(e.id)),
    );
    const nextAnnounced = [
      ...new Set([
        ...announced,
        ...blocking.filter(isOpenPermanentSpan).map((e) => e.id),
      ]),
    ];
    await this.unitRepository.query(
      `UPDATE tse_units
          SET planned_deactivation_at = $2,
              deactivation_attempts = 0,
              deactivation_next_attempt_at = NULL,
              deactivation_alerted_at = NULL,
              metadata = jsonb_set(
                jsonb_set(COALESCE(metadata, '{}'::jsonb), '{postponements}', $3::jsonb, true),
                '{permanentPostponementsAnnounced}', $4::jsonb, true),
              updated_at = now()
        WHERE id = $1`,
      [
        unit.id,
        to,
        JSON.stringify(postponements),
        JSON.stringify(nextAnnounced),
      ],
    );
    unit.plannedDeactivationAt = to;
    unit.metadata = {
      ...(unit.metadata ?? {}),
      postponements,
      permanentPostponementsAnnounced: nextAnnounced,
    };
    if (fresh.length === 0) {
      this.logger.debug(
        `TSE ${unit.serialNumber ?? unit.id} of org ${unit.organizationId}: month-end deactivation postponed to ${entry.to} (permanent operation running, already announced)`,
      );
      return;
    }
    const names = blocking.map((e) => `„${e.name}“`).join(', ');
    const costNote = `Die TSE bleibt im ${germanMonth(to)} aktiv – der TSE-Anbieter berechnet dafür einen weiteren Monat.`;
    await this.units.audit(
      AdminAction.TSE_DEACTIVATION_POSTPONED,
      unit.organizationId,
      unit.id,
      {
        details: {
          serialNumber: unit.serialNumber,
          plannedDeactivationAt: entry.from,
          newPlannedDeactivationAt: entry.to,
          extraMonth: entry.extraMonth,
          events: entry.events,
          costNote,
        },
        reason: `Bezahlte Veranstaltung läuft zum Monatsende (${names}). ${costNote}`,
      },
    );
    this.logger.warn(
      `TSE ${unit.serialNumber ?? unit.id} of org ${unit.organizationId}: month-end deactivation postponed to ${entry.to} (paid event running: ${names}) – one more billed month (${entry.extraMonth})`,
    );
  }

  // ---------------------------------------- Storno einer Freischaltung

  /**
   * Bezahlte Veranstaltungen mit Cloud-TSE (`tse_included`, ausser
   * `excludeEventId`), die eine TSE der Organisation jetzt noch brauchen (`eventsNeedingTse`: laufender Monat
   * oder Fenster TSE_KEEP_WINDOW_MONTHS).
   */
  async eventsNeedingTse(
    organizationId: string,
    now: Date,
    excludeEventId: string | null = null,
  ): Promise<PaidEventSpan[]> {
    const events = (
      await this.units.qualifyingEvents(organizationId, now, {
        tseIncluded: true,
      })
    ).filter((event) => event.id !== excludeEventId);
    return eventsNeedingTse(
      events,
      now,
      this.keepWindowMonths,
      businessDayStartHour(),
    );
  }

  /**
   * Wuerde ein Storno der Freischaltung von `eventId` jetzt die Cloud-TSE
   * abmelden? Fuer den Hinweis im Storno-Dialog. Nie ein Fehler.
   */
  async wouldDeactivateOnCancellation(
    organizationId: string,
    eventId: string,
    now = new Date(),
  ): Promise<boolean> {
    if (!this.active) return false;
    try {
      const unit = await this.units.findLive(organizationId);
      if (!unit) return false;
      const needed = await this.eventsNeedingTse(organizationId, now, eventId);
      return needed.length === 0;
    } catch (error) {
      this.logger.warn(
        `TSE check for cancelling event ${eventId} failed: ${errorMessageOf(error)}`,
      );
      return false;
    }
  }

  /**
   * Nach dem Storno einer Freischaltung (EventUnlockCancellationService,
   * Stripe-Rechnung storniert): laeuft eine TSE, die keine andere bezahlte
   * Veranstaltung mehr braucht, wird sie abgemeldet — ueber den Monatslauf
   * (Termin vorgezogen, `metadata.cancellationDeactivation`): erst der
   * Abschlussexport, dann die Abmeldung (Grund `event_unlock_cancelled`,
   * ohne Benutzer = System), Wiederholung und Warnung an den Betreiber wie
   * zum Monatsende. Eine TSE in Anlage wird nach der Aktivierung abgemeldet.
   *
   * Wirft nie: die Erstattung ist dann schon gebucht und darf an der TSE
   * nicht scheitern. Fehler werden protokolliert und dem Betreiber gemeldet.
   * Nur im Lebenszyklus `monthly` — `persistent` behaelt die TSE bewusst.
   */
  async onEventUnlockCancelled(
    input: {
      organizationId: string;
      eventId: string;
      eventName: string;
      cancellationId: string | null;
    },
    now = new Date(),
  ): Promise<
    | 'not_applicable'
    | 'no_tse'
    | 'kept'
    | 'deactivating'
    | 'after_creation'
    | 'failed'
  > {
    if (!this.active) return 'not_applicable';
    try {
      const unit = await this.unitRepository
        .createQueryBuilder('unit')
        .addSelect('unit.accessTokenEnc')
        .where('unit.organizationId = :organizationId', {
          organizationId: input.organizationId,
        })
        .andWhere(`unit.state IN ('creating', 'active')`)
        .getOne();
      if (!unit) return 'no_tse';
      const needed = await this.eventsNeedingTse(
        input.organizationId,
        now,
        input.eventId,
      );
      if (needed.length > 0) {
        this.logger.log(
          `Unlock of event ${input.eventId} cancelled – TSE ${unit.serialNumber ?? unit.id} of org ${input.organizationId} stays (needed by ${needed.map((e) => e.id).join(', ')})`,
        );
        return 'kept';
      }
      const request: TseCancellationDeactivation = {
        requestedAt: now.toISOString(),
        eventId: input.eventId,
        eventName: input.eventName,
        cancellationId: input.cancellationId,
        previousPlannedDeactivationAt: unit.plannedDeactivationAt
          ? new Date(unit.plannedDeactivationAt).toISOString()
          : null,
        resolvedAt: null,
        outcome: null,
      };
      await this.writeCancellation(unit, request);
      this.logger.warn(
        `Unlock of event ${input.eventId} cancelled – TSE ${unit.serialNumber ?? unit.id} of org ${input.organizationId} (${unit.state}) will be deactivated`,
      );
      if (unit.state !== 'active') return 'after_creation';
      await this.advancePlannedForCancellations();
      unit.plannedDeactivationAt = now;
      unit.deactivationAttempts = 0;
      unit.deactivationNextAttemptAt = null;
      // Gleich anstossen; scheitert es, uebernimmt der Lauf alle 15 Minuten.
      void this.processUnitLocked(unit, now).catch(() => undefined);
      return 'deactivating';
    } catch (error) {
      this.logger.error(
        `TSE handling after cancelling the unlock of event ${input.eventId} (org ${input.organizationId}) failed: ${errorMessageOf(error)}`,
      );
      void this.notify.notifyPlatformAdmins({
        subject: 'Cloud-TSE: Abmeldung nach Storno nicht vorgemerkt',
        intro:
          'Eine Freischaltung wurde storniert (die Erstattung ist gebucht), aber OpenEOS konnte die Abmeldung der Cloud-TSE nicht vormerken. Die TSE läuft bis zum Monatsende weiter.',
        rows: [
          ['Organisation', input.organizationId],
          ['Veranstaltung', `${input.eventName} (${input.eventId})`],
          ['Fehler', errorMessageOf(error, 200)],
        ],
        todo: {
          title: 'Was du tun solltest',
          text: 'Prüfen, ob eine andere bezahlte Veranstaltung die TSE braucht; sonst die TSE in der Organisation auf der Seite „Cloud-TSE“ (Gefahrenzone) von Hand deaktivieren.',
        },
      });
      return 'failed';
    }
  }

  private async writeCancellation(
    unit: TseUnit,
    request: TseCancellationDeactivation,
  ): Promise<void> {
    await this.unitRepository.query(
      `UPDATE tse_units
          SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{cancellationDeactivation}', $2::jsonb, true),
              updated_at = now()
        WHERE id = $1`,
      [unit.id, JSON.stringify(request)],
    );
    unit.metadata = {
      ...(unit.metadata ?? {}),
      cancellationDeactivation: request,
    };
  }

  private async resolveCancellation(
    unit: TseUnit,
    request: TseCancellationDeactivation,
    outcome: 'deactivated' | 'kept',
    now: Date,
  ): Promise<void> {
    await this.writeCancellation(unit, {
      ...request,
      resolvedAt: now.toISOString(),
      outcome,
    });
  }

  /** Abmeldung nach Storno faellt weg: wieder der normale Termin. */
  private async keepAfterCancellation(
    unit: TseUnit,
    request: TseCancellationDeactivation,
    needed: PaidEventSpan[],
    now: Date,
  ): Promise<void> {
    const previous = request.previousPlannedDeactivationAt
      ? new Date(request.previousPlannedDeactivationAt)
      : null;
    const planned =
      previous && previous.getTime() > now.getTime()
        ? previous
        : plannedDeactivationFor(now);
    await this.unitRepository.update(unit.id, {
      plannedDeactivationAt: planned,
      deactivationAttempts: 0,
      deactivationNextAttemptAt: null,
      deactivationAlertedAt: null,
    });
    unit.plannedDeactivationAt = planned;
    await this.resolveCancellation(unit, request, 'kept', now);
    this.logger.log(
      `TSE ${unit.serialNumber ?? unit.id} of org ${unit.organizationId}: deactivation after cancellation dropped – needed by ${needed.map((e) => e.id).join(', ')}; next deactivation ${planned.toISOString()}`,
    );
  }

  // -------------------------------------------------- Abschlussexport

  /** Abschlussexport dieses Monatslaufs abgeholt (gestartet ab 18:00)? */
  async finalExportDone(unit: TseUnit, planned: Date): Promise<boolean> {
    const count = await this.exportRepository.count({
      where: {
        tseUnitId: unit.id,
        status: 'downloaded',
        trigger: In(['final', 'manual', 'scheduled']),
        createdAt: MoreThanOrEqual(
          new Date(planned.getTime() - PREPARE_BEFORE_MS),
        ),
      },
    });
    return count > 0;
  }

  private async startFinalExport(unit: TseUnit): Promise<void> {
    try {
      await this.exports.collect(unit, {
        startNew: true,
        trigger: 'final',
        waitMs: EXPORT_WAIT_MS,
      });
    } catch (error) {
      this.logger.warn(
        `Final export of TSE ${unit.serialNumber ?? unit.id} not (yet) collected: ${errorCodeOf(error)} ${errorMessageOf(error, 200)}`,
      );
    }
  }

  /**
   * DSFinV-K: Kassenabschluesse aller abgelaufenen Geschaeftstage (6–6 Uhr)
   * vor der Abmeldung. Der laufende Geschaeftstag ist um 20:00 nicht
   * vorbei; den schliesst der stuendliche Lauf nach 6 Uhr ab.
   */
  private async closeBusinessDays(unit: TseUnit, now: Date): Promise<void> {
    let closings: CashPointClosingService | null = null;
    try {
      closings = this.moduleRef.get(CashPointClosingService, { strict: false });
    } catch {
      closings = null;
    }
    if (!closings) return;
    try {
      const until = businessDayRange(businessDateOf(now)).from;
      await closings.closeUpTo(unit.organizationId, until, {
        trigger: 'scheduled',
      });
    } catch (error) {
      this.logger.warn(
        `DSFinV-K closing before month-end deactivation of org ${unit.organizationId} postponed: ${errorMessageOf(error, 200)}`,
      );
    }
  }

  // ------------------------------------------------------------ Warnung

  /**
   * Um 22:00 (Termin + 2 h) noch aktiv → eine Mail an den Betreiber je
   * Termin (atomar beansprucht, mehrere Instanzen senden nicht doppelt).
   */
  async alertOverdue(now: Date): Promise<TseUnit[]> {
    const rows = rowsOf<{ id: string }>(
      await this.unitRepository.query(
        `UPDATE tse_units SET deactivation_alerted_at = $1
          WHERE state = 'active'
            AND planned_deactivation_at IS NOT NULL
            AND planned_deactivation_at <= $2
            AND (deactivation_alerted_at IS NULL
                 OR deactivation_alerted_at < planned_deactivation_at)
          RETURNING id`,
        [now, new Date(now.getTime() - 2 * 3600_000)],
      ),
    );
    if (rows.length === 0) return [];
    const overdue = await this.unitRepository.find({
      where: { id: In(rows.map((r) => r.id)) },
      relations: { organization: true },
    });
    for (const unit of overdue) {
      await this.units.audit(
        AdminAction.TSE_DEACTIVATION_OVERDUE,
        unit.organizationId,
        unit.id,
        {
          details: {
            serialNumber: unit.serialNumber,
            plannedDeactivationAt:
              unit.plannedDeactivationAt?.toISOString() ?? null,
            attempts: unit.deactivationAttempts,
            lastError: unit.lastErrorCode,
          },
          reason: pendingCancellationDeactivation(unit)
            ? 'Abmeldung nach Storno der Freischaltung seit 2 Stunden nicht gelungen – Betreiber gewarnt'
            : 'Abmeldung zum Monatsende um 22:00 noch nicht gelungen – Betreiber gewarnt',
        },
      );
    }
    await this.notify.notifyPlatformAdmins({
      subject: `Cloud-TSE: ${overdue.length === 1 ? 'Abmeldung' : `${overdue.length} Abmeldungen`} zum Monatsende überfällig`,
      intro:
        'Diese Cloud-TSEs sind um 22:00 Uhr noch nicht abgemeldet. Gelingt die Abmeldung nicht vor Mitternacht, berechnet der TSE-Anbieter den nächsten Monat. OpenEOS versucht es weiter alle 15 Minuten.',
      rows: overdue.map((unit) => [
        unit.organization?.name ?? unit.organizationId,
        `TSE ${shortSerial(unit.serialNumber)} · geplant ${formatBerlin(unit.plannedDeactivationAt)}${pendingCancellationDeactivation(unit) ? ' (nach Storno)' : ''} · ${unit.deactivationAttempts} Fehlversuche${unit.lastErrorCode ? ` · ${unit.lastErrorCode}` : ''}`,
      ]),
      todo: {
        title: 'Was du tun solltest',
        text: 'Status des TSE-Anbieters prüfen. Notfalls die TSE in der Organisation auf der Seite „Cloud-TSE“ (Gefahrenzone) von Hand deaktivieren.',
      },
    });
    return overdue;
  }

  // ------------------------------------------------- Gesundheitspruefung

  /**
   * Leerlaufmonat erwartet (Entscheidung 2026-11-30): die TSE wurde zum
   * letzten Monatsende fuer eine Veranstaltung im Fenster behalten
   * (`currentKeep` fuehrt zu diesem Monat) und es gibt weiterhin eine
   * bezahlte Veranstaltung in den naechsten `TSE_KEEP_WINDOW_MONTHS`
   * Monaten. Ist die weggefallen, meldet die Pruefung wie sonst.
   */
  private idleMonthCovered(
    unit: TseUnit,
    events: PaidEventSpan[],
    now: Date,
  ): boolean {
    const keep = currentKeep(unit);
    if (!keep || keep.month !== monthKey(now)) return false;
    return !!upcomingEvents(
      events,
      now,
      this.keepWindowMonths,
      businessDayStartHour(),
    );
  }

  /**
   * TSEs, die es so nicht geben duerfte: aktiv in einem Monat ohne bezahlte
   * Veranstaltung, ohne Termin oder mit ueberfaelliger Abmeldung.
   */
  async healthCheck(
    now = new Date(),
    options: { alert?: boolean } = {},
  ): Promise<TseHealthIssue[]> {
    if (!this.active) return [];
    const live = await this.unitRepository.find({
      where: { state: 'active' },
      relations: { organization: true },
    });
    const issues: TseHealthIssue[] = [];
    const month = monthKey(now);
    for (const unit of live) {
      const base = {
        unitId: unit.id,
        organizationId: unit.organizationId,
        organizationName: unit.organization?.name ?? null,
        serialNumber: unit.serialNumber,
        month,
        plannedDeactivationAt: unit.plannedDeactivationAt
          ? new Date(unit.plannedDeactivationAt).toISOString()
          : null,
      };
      const planned = unit.plannedDeactivationAt
        ? new Date(unit.plannedDeactivationAt)
        : null;
      if (!planned) {
        issues.push({ ...base, kind: 'no_planned_deactivation' });
      } else if (isDeactivationOverdue(planned, now)) {
        issues.push({ ...base, kind: 'deactivation_overdue' });
      }
      const events = await this.units.paidEventsAround(
        unit.organizationId,
        localMonthRange(now).from,
      );
      if (
        eventsInMonth(events, now, businessDayStartHour()).length === 0 &&
        !this.idleMonthCovered(unit, events, now)
      ) {
        issues.push({ ...base, kind: 'no_paid_event_this_month' });
      }
    }
    if (options.alert && issues.length > 0) {
      await this.notify.notifyPlatformAdmins({
        subject: 'Cloud-TSE: Auffälligkeiten bei der Prüfung',
        intro:
          'Die tägliche Prüfung hat aktive Cloud-TSEs gefunden, die es so nicht geben dürfte. Jede aktive TSE kostet den ganzen Monat.',
        rows: issues.map((issue) => [
          issue.organizationName ?? issue.organizationId,
          `TSE ${shortSerial(issue.serialNumber)} · ${HEALTH_TEXT[issue.kind]}`,
        ]),
        todo: {
          title: 'Was du tun solltest',
          text: 'In der TSE-Übersicht prüfen, ob die TSE noch gebraucht wird (z. B. Veranstaltung storniert). Abgemeldet wird sie zum Monatsende automatisch.',
        },
      });
    }
    return issues;
  }
}

const HEALTH_TEXT: Record<TseHealthIssue['kind'], string> = {
  no_paid_event_this_month: 'aktiv ohne bezahlte Veranstaltung in diesem Monat',
  deactivation_overdue: 'Abmeldung zum Monatsende überfällig',
  no_planned_deactivation: 'kein Abmeldetermin',
};

/** Fehlercode des TSE-Anbieters (steckt bei TSE_PROVIDER_ERROR in `params.errorCode`). */
function deactivationErrorCode(error: unknown): string {
  const response = (
    error as {
      getResponse?: () => { code?: string; params?: { errorCode?: string } };
    }
  )?.getResponse?.();
  if (response && typeof response === 'object') {
    if (response.params?.errorCode) return String(response.params.errorCode);
    if (response.code) return String(response.code);
  }
  return errorCodeOf(error);
}

function countBy(values: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}

function shortSerial(serial: string | null): string {
  return serial ? `${serial.slice(0, 8)}…` : '–';
}

const MONTHS = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

/** `YYYY-MM` → „Februar 2027“. */
function germanMonthOfKey(key: string): string {
  const [year, month] = key.split('-').map(Number);
  return `${MONTHS[month - 1]} ${year}`;
}

function germanMonth(at: Date): string {
  const p = localParts(at);
  return `${MONTHS[p.month - 1]} ${p.year}`;
}

function formatBerlin(at: Date | null): string {
  if (!at) return '–';
  const p = localParts(new Date(at));
  const [y, m, d] = localDate(new Date(at)).split('-');
  return `${d}.${m}.${y} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/** Dauerbetrieb ohne Ende (laeuft an jedem Monatsende). */
function isOpenPermanentSpan(
  event: Pick<PaidEventSpan, 'isPermanent' | 'endDate'>,
): boolean {
  return event.isPermanent === true && !event.endDate;
}

/** Dauerbetriebe, deren Verschiebung schon einmal protokolliert wurde. */
function announcedPermanentEvents(
  metadata: Record<string, unknown> | null | undefined,
): string[] {
  const value = metadata?.permanentPostponementsAnnounced;
  return Array.isArray(value)
    ? value.filter((id): id is string => typeof id === 'string')
    : [];
}
