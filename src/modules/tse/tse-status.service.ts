import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Organization } from '../../database/entities/organization.entity';
import { TseTransaction } from '../../database/entities/tse-transaction.entity';
import type { TseUnit } from '../../database/entities/tse-unit.entity';
import type { User } from '../../database/entities/user.entity';
import { isIntegrationEnabled } from '../integrations/integration-catalog';
import { tseAutoEnabledInfo } from './tse-auto-activation.service';
import { TseConfig, type TseAvailability } from './tse.config';
import { TseExportService } from './tse-export.service';
import { TseOutageService } from './tse-outage.service';
import { TseSigningService } from './tse-signing.service';
import {
  TseUnitService,
  isPlatformWideCreationError,
} from './tse-unit.service';
import type { TseReceiptView } from './tse-view';
import type { TsePostponement } from './tse-monthly-cycle.service';
import {
  DEFAULT_KEEP_WINDOW_MONTHS,
  currentKeep,
  deactivationOutlook,
  keepsOf,
  type KeepReason,
  type PaidEventSpan,
} from './tse-monthly';
import { businessDayStartHour } from '../dsfinvk/dsfinvk-master';

/** Kurzfassung fuer `GET /organizations/:id` und `GET /device-api/organization`. */
export interface TseSummary {
  /** Ist auf diesem Server eine Cloud-TSE verfuegbar? */
  available: boolean;
  /** Feiner: `available` | `coming_soon` | `not_configured` (TseAvailability). */
  availability: TseAvailability;
  integrationEnabled: boolean;
  /** Integration an und TSE aktiv (= hasActiveTse). */
  active: boolean;
  state: TseUnit['state'] | null;
  serialNumber: string | null;
  clientId: string | null;
}

/**
 * Kurzfassung aus der neuesten TSE der Organisation (auch deaktiviert oder
 * gescheitert, damit die Oberflaeche den letzten Stand zeigt). `active` nur
 * mit eingeschalteter Integration — wie `hasActiveTse`.
 */
export function tseSummaryOf(
  organization: Pick<Organization, 'settings'>,
  latest: TseUnit | null,
  availability: TseAvailability,
): TseSummary {
  const integrationEnabled = isIntegrationEnabled(organization.settings, 'tse');
  return {
    available: availability === 'available',
    availability,
    integrationEnabled,
    active: integrationEnabled && latest?.state === 'active',
    state: latest?.state ?? null,
    serialNumber: latest?.serialNumber ?? null,
    clientId: latest?.clientId ?? null,
  };
}

export function postponementsOf(unit: Pick<TseUnit, 'metadata'>) {
  const list = unit.metadata?.postponements;
  return Array.isArray(list) ? (list as TsePostponement[]) : [];
}

/**
 * Lebenszyklus `monthly`: wie lange die aktive TSE voraussichtlich laeuft.
 * `months` = Monate, in denen sie ueber ihren Monat hinaus aktiv bleibt —
 * zuerst eine schon getroffene Entscheidung (`decided`), dann die Prognose
 * aus den bezahlten Veranstaltungen (Folgemonat gebucht bzw. Veranstaltung
 * laeuft zum Termin). Kann sich bis zum Monatsende noch aendern
 * (Stornierung, neue Buchung).
 */
export interface TseLifecycleOutlook {
  expectedDeactivationAt: string;
  /** `TSE_KEEP_WINDOW_MONTHS` (Standard 3). */
  keepWindowMonths: number;
  months: {
    month: string;
    /**
     * `paid_event_next_month` | `paid_event_running` |
     * `paid_event_within_window` (naechste Veranstaltung erst in 2 bis
     * `keepWindowMonths` Monaten — der Monat laeuft ohne Veranstaltung,
     * die Kosten traegt OpenEOS).
     */
    reason: KeepReason;
    decided: boolean;
    /** Abstand der Veranstaltung in Monaten (1 = in `month`), sonst null. */
    monthsAhead: number | null;
    /** Monat der Veranstaltung (`YYYY-MM`), sonst null. */
    eventMonth: string | null;
    events: {
      id: string;
      name: string;
      startDate: string;
      endDate: string | null;
    }[];
  }[];
}

export function lifecycleOutlookOf(
  unit: Pick<TseUnit, 'state' | 'plannedDeactivationAt' | 'metadata'>,
  events: readonly PaidEventSpan[],
  keepWindowMonths: number = DEFAULT_KEEP_WINDOW_MONTHS,
): TseLifecycleOutlook | null {
  if (unit.state !== 'active' || !unit.plannedDeactivationAt) return null;
  const planned = new Date(unit.plannedDeactivationAt);
  const decided = currentKeep(unit);
  const outlook = deactivationOutlook(
    events,
    planned,
    businessDayStartHour(),
    24,
    keepWindowMonths,
  );
  return {
    expectedDeactivationAt: outlook.at.toISOString(),
    keepWindowMonths,
    months: [
      ...(decided
        ? [
            {
              month: decided.month,
              reason: decided.reason,
              decided: true,
              monthsAhead: decided.monthsAhead ?? 1,
              eventMonth: decided.eventMonth ?? decided.month,
              events: decided.events,
            },
          ]
        : []),
      ...outlook.months.map((m) => ({
        month: m.month,
        reason: m.reason,
        decided: false,
        monthsAhead: m.monthsAhead ?? null,
        eventMonth: m.eventMonth ?? null,
        events: m.events.map((e) => ({
          id: e.id,
          name: e.name,
          startDate: e.startDate.toISOString(),
          endDate: e.endDate ? e.endDate.toISOString() : null,
        })),
      })),
    ],
  };
}

export function unitView(unit: TseUnit) {
  const iso = (d: Date | null | undefined) =>
    d ? new Date(d).toISOString() : null;
  return {
    id: unit.id,
    provider: unit.provider,
    state: unit.state,
    serialNumber: unit.serialNumber,
    clientId: unit.clientId,
    productType: unit.productType,
    trigger: unit.trigger,
    triggerEventId: unit.triggerEventId,
    createdAt: iso(unit.createdAt),
    activatedAt: iso(unit.activatedAt),
    failedAt: iso(unit.failedAt),
    deactivatedAt: iso(unit.deactivatedAt),
    deactivationReason: unit.deactivationReason,
    /* Lebenszyklus `monthly`: geplante Abmeldung (letzter Tag des Monats,
       20:00 Berlin) und Verschiebungen wegen laufender Veranstaltungen. */
    plannedDeactivationAt:
      unit.state === 'active' || unit.state === 'creating'
        ? iso(unit.plannedDeactivationAt)
        : null,
    postponements: postponementsOf(unit),
    /* Behalten wegen gebuchter Veranstaltung im Folgemonat (2026-11-06). */
    keeps: keepsOf(unit),
    certificationId: unit.certificationId,
    certificateExpiresAt: iso(unit.certificateExpiresAt),
    signatureAlgorithm: unit.signatureAlgorithm,
    logTimeFormat: unit.logTimeFormat,
    publicKey: unit.publicKey,
    lastError: unit.lastErrorCode
      ? {
          code: unit.lastErrorCode,
          message: unit.lastErrorMessage,
          at: iso(unit.lastErrorAt),
        }
      : null,
  };
}

/** Fehlerklasse statt Anbietercode fuer Vereins-Admins (`lastError.code`). */
export const TSE_OPERATOR_ERROR = 'TSE_OPERATOR_ERROR';
export const TSE_PROVIDER_ERROR = 'TSE_PROVIDER_ERROR';

/**
 * Fuer Vereins-Admins ohne Anbieter-Interna: statt Fehlercode, Rohtext und
 * Request-ID nur die Fehlerklasse (`TSE_OPERATOR_ERROR`: Guthaben/Zugang
 * des Betreibers, sonst `TSE_PROVIDER_ERROR`) und der Zeitpunkt. Details
 * stehen im Protokoll und fuer Super-Admins in der Antwort.
 */
export function clubUnitView(
  view: ReturnType<typeof unitView>,
): ReturnType<typeof unitView> {
  if (!view.lastError) return view;
  return {
    ...view,
    lastError: {
      code: isPlatformWideCreationError(view.lastError.code)
        ? TSE_OPERATOR_ERROR
        : TSE_PROVIDER_ERROR,
      message: null,
      at: view.lastError.at,
    },
  };
}

/** `unitView`, fuer Nicht-Super-Admins ohne Anbieter-Interna. */
export function unitViewFor(unit: TseUnit, user: Pick<User, 'isSuperAdmin'>) {
  const view = unitView(unit);
  return user.isSuperAdmin ? view : clubUnitView(view);
}

/**
 * Antworten fuer Verwaltung, Kasse und Organisations-Endpunkte.
 * Enthaelt nie das Access Token.
 */
@Injectable()
export class TseStatusService {
  constructor(
    @InjectRepository(Organization)
    private readonly organizationRepository: Repository<Organization>,
    @InjectRepository(TseTransaction)
    private readonly txRepository: Repository<TseTransaction>,
    private readonly config: TseConfig,
    private readonly units: TseUnitService,
    private readonly outages: TseOutageService,
    private readonly exports: TseExportService,
    private readonly signing: TseSigningService,
  ) {}

  async summary(
    organization: Pick<Organization, 'id' | 'settings'>,
  ): Promise<TseSummary> {
    const latest = await this.units.findLatest(organization.id);
    return tseSummaryOf(organization, latest, this.config.availability);
  }

  /**
   * `summary` fuer mehrere Organisationen mit einer Abfrage (Liste beim
   * Anmelden, `GET /organizations`). Schluessel ist die Organisations-ID.
   */
  async summaries(
    organizations: ReadonlyArray<Pick<Organization, 'id' | 'settings'>>,
  ): Promise<Map<string, TseSummary>> {
    const result = new Map<string, TseSummary>();
    if (organizations.length === 0) return result;
    const latest = await this.units.findLatestFor(
      organizations.map((o) => o.id),
    );
    for (const organization of organizations) {
      result.set(
        organization.id,
        tseSummaryOf(
          organization,
          latest.get(organization.id) ?? null,
          this.config.availability,
        ),
      );
    }
    return result;
  }

  /** `GET /device-api/status` → `tse`. `null` ohne Integration und TSE. */
  async deviceStatus(organizationId: string) {
    const organization = await this.organizationRepository.findOne({
      where: { id: organizationId },
      select: { id: true, settings: true },
    });
    if (!organization || !isIntegrationEnabled(organization.settings, 'tse')) {
      return null;
    }
    const unit = await this.units.findLive(organizationId);
    if (!unit) {
      return {
        state: 'inactive' as const,
        active: false,
        serialNumber: null,
        clientId: null,
        outage: null,
      };
    }
    const outage =
      unit.state === 'active' ? await this.outages.findOpen(unit.id) : null;
    return {
      state:
        unit.state === 'creating'
          ? ('creating' as const)
          : outage
            ? ('error' as const)
            : ('ok' as const),
      active: unit.state === 'active',
      serialNumber: unit.serialNumber,
      clientId: unit.clientId,
      outage: outage
        ? {
            since: outage.startedAt.toISOString(),
            reason: outage.reason,
            failedCount: outage.failedCount,
          }
        : null,
    };
  }

  /** `GET /organizations/:id/tse` (Admins). */
  async status(organizationId: string, user: User) {
    const organization = await this.units.assertAdmin(organizationId, user);
    const [eligibility, history] = await Promise.all([
      this.units.eligibility(organization),
      this.units.history(organizationId),
    ]);
    const unit =
      history.find((u) => u.state === 'creating' || u.state === 'active') ??
      history[0] ??
      null;
    const live = unit ? await this.units.liveStatus(unit) : null;
    const outage =
      unit && unit.state === 'active'
        ? await this.outages.findOpen(unit.id)
        : null;
    const since = new Date(Date.now() - 30 * 24 * 3600_000);
    const counts = unit
      ? await this.units.transactionCounts(unit.id, since)
      : null;
    const lastExport = await this.exports.lastDownloaded(organizationId);
    const outlook = await this.lifecycleOutlook(unit);
    const info = live?.value ?? null;
    const { qualifying: _qualifying, ...eligibilityView } = eligibility;
    return {
      available: this.config.enabled,
      /* `coming_soon`: gehostet, Cloud-TSE angekuendigt (TSE_COMING_SOON),
         `not_configured`: kein Provider eingerichtet. */
      availability: this.config.availability,
      integrationEnabled: isIntegrationEnabled(organization.settings, 'tse'),
      /* Automatisch eingeschaltet (beim Kauf einer Veranstaltung bzw. beim
         Wechsel auf „Alle Funktionen“): `{ source, eventId, eventName, path,
         at }`, sonst null. Ein Umschalten von Hand loescht die Angabe. */
      integrationEnabledAuto: tseAutoEnabledInfo(organization.settings),
      lifecycle: this.config.lifecycle,
      country: organization.country ?? null,
      eligibility: eligibilityView,
      unit: unit
        ? { ...unitViewFor(unit, user), lifecycleOutlook: outlook }
        : null,
      live: info
        ? {
            fetchedAt: live?.fetchedAt ?? null,
            healthState: info.healthState,
            initializationState: info.initializationState,
            storageUsed: info.storageUsed,
            storageCapacity: info.storageCapacity,
            signaturesThisMonth:
              info.productTypeUsage?.signaturesCurrentMonth ?? null,
            transactionSignaturesPerMonth: info.transactionSignaturesPerMonth,
            productTypeUsage: info.productTypeUsage,
            numStartedTransactions: info.numStartedTransactions,
            maxStartedTransactions: info.maxStartedTransactions,
            numRegisteredClients: info.numRegisteredClients,
            maxRegisteredClients: info.maxRegisteredClients,
            certificationId: info.certificationId,
            certificateExpiresAt: info.certificateExpirationDate
              ? new Date(info.certificateExpirationDate * 1000).toISOString()
              : null,
            softwareVersion: info.softwareVersion,
          }
        : null,
      // Anbietercode nur fuer Super-Admins.
      liveError: live?.error
        ? user.isSuperAdmin
          ? live.error
          : TSE_PROVIDER_ERROR
        : null,
      outage: outage
        ? {
            since: outage.startedAt.toISOString(),
            reason: outage.reason,
            failedCount: outage.failedCount,
          }
        : null,
      counts,
      exports: {
        lastDownloadedAt: lastExport?.downloadedAt?.toISOString() ?? null,
        pending: await this.exports.pendingCount(organizationId),
      },
      history: history.map((u) => unitViewFor(u, user)),
    };
  }

  /** Prognose der Abmeldung (nur `monthly`, nur aktive TSE). */
  async lifecycleOutlook(
    unit: TseUnit | null,
  ): Promise<TseLifecycleOutlook | null> {
    if (
      !unit ||
      this.config.lifecycle !== 'monthly' ||
      unit.state !== 'active' ||
      !unit.plannedDeactivationAt
    ) {
      return null;
    }
    const events = await this.units.paidEventsAround(
      unit.organizationId,
      new Date(unit.plannedDeactivationAt),
    );
    return lifecycleOutlookOf(unit, events, this.config.keepWindowMonths);
  }

  async transactions(
    organizationId: string,
    user: User,
    query: { status?: string; limit?: number; offset?: number },
  ): Promise<{ items: TseReceiptView[]; total: number }> {
    await this.units.assertAdmin(organizationId, user);
    const [rows, total] = await this.txRepository.findAndCount({
      where: {
        organizationId,
        ...(query.status
          ? { status: query.status as TseTransaction['status'] }
          : {}),
      },
      order: { createdAt: 'DESC' },
      take: query.limit ?? 50,
      skip: query.offset ?? 0,
    });
    return { items: await this.signing.viewsFor(rows), total };
  }

  async outageList(organizationId: string, user: User) {
    await this.units.assertAdmin(organizationId, user);
    const rows = await this.outages.list(organizationId);
    return rows.map((o) => ({
      id: o.id,
      tseUnitId: o.tseUnitId,
      startedAt: o.startedAt.toISOString(),
      endedAt: o.endedAt ? o.endedAt.toISOString() : null,
      reason: o.reason,
      // Rohtext des Anbieters (mit Request-ID) nur fuer Super-Admins.
      lastErrorMessage: user.isSuperAdmin ? o.lastErrorMessage : null,
      failedCount: o.failedCount,
    }));
  }
}
