import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import {
  Event,
  EventOperatingModeChange,
  Organization,
  User,
} from '../../../database/entities';
import {
  AdminAction,
  AdminAuditLog,
} from '../../../database/entities/admin-audit-log.entity';
import { OrganizationOperatingModeChange } from '../../../database/entities/organization-operating-mode-change.entity';
import { OrganizationRole } from '../../../database/entities/user-organization.entity';
import {
  ErrorCodes,
  ErrorReasons,
} from '../../../common/constants/error-codes';
import {
  OPERATING_MODES,
  getOperatingMode,
  isCashAllowed,
  isCertificateAvailable,
  modeUnavailableReason,
  operatingModeView,
  type ModeUnavailableReason,
  type OperatingMode,
  type OperatingModeOrg,
  type OperatingModeView,
  OPERATING_MODE_SELECT,
} from '../../../common/utils/operating-mode.util';
import {
  EVENT_MODE_SELECT,
  eventOperatingMode,
  isEventOver,
  pinEventModes,
  widerMode,
} from '../../../common/utils/event-operating-mode';
import {
  TseAutoActivationService,
  type TseSetupPlan,
} from '../../tse/tse-auto-activation.service';
import { hasActiveTse } from '../../../common/utils/tse.util';
import { DeploymentService } from '../../../common/services/deployment.service';
import { GatewayService } from '../../gateway/gateway.service';
import { OrganizationsService } from '../organizations.service';
import { actorName, type ClientInfo } from '../country/country.writes';
import { certificateAddress } from '../country/country.service';
import {
  buildCertificateContent,
  operatorFromEnv,
  renderCertificatePdf,
  type CertificateHistoryEntry,
} from './operating-mode-certificate';

export type OperatingModeHistoryEntry = Pick<
  OrganizationOperatingModeChange,
  | 'id'
  | 'createdAt'
  | 'fromMode'
  | 'toMode'
  | 'reason'
  | 'bySupport'
  | 'changedByName'
>;

export interface OperatingModeOption {
  mode: OperatingMode;
  available: boolean;
  unavailableReason: ModeUnavailableReason | null;
}

export interface OperatingModeState extends OperatingModeView {
  options: OperatingModeOption[];
  certificateAvailable: boolean;
  /**
   * Deutschland ohne aktive TSE, bezahlte Veranstaltung steht an: wann die
   * Cloud-TSE automatisch eingerichtet wird (fuer „Alle Funktionen“). Sonst
   * `null`.
   */
  tseSetup: TseSetupPlan | null;
}

interface LockedRow {
  country: string | null;
  operating_mode: string;
  operating_mode_since: Date | null;
  // Fuer hasActiveTse: `full` in Deutschland nur mit aktiver Cloud-TSE.
  tse_active?: boolean | null;
  settings?: object | null;
}

function rowToOrg(id: string, row: LockedRow): OperatingModeOrg {
  return {
    id,
    country: row.country,
    operatingMode: row.operating_mode,
    operatingModeSince: row.operating_mode_since,
    tseActive: row.tse_active ?? false,
    settings: row.settings ?? null,
  };
}

export type EventModeHistoryEntry = Pick<
  EventOperatingModeChange,
  | 'id'
  | 'createdAt'
  | 'eventId'
  | 'eventName'
  | 'fromMode'
  | 'toMode'
  | 'changedByName'
>;

/** Wirksame Betriebsart einer Veranstaltung (Nachweise). */
export interface EventModeEntry {
  id: string;
  name: string;
  startDate: Date | null;
  endDate: Date | null;
  mode: OperatingMode;
  since: Date | null;
  isDemo: boolean;
  deleted: boolean;
  /** Vorbei (mit zwei Tagen Reserve); Dauerbetrieb ohne Ende nie. */
  ended: boolean;
}

/**
 * Vorgabe der Betriebsart einer Organisation — sie gilt fuer neue
 * Veranstaltungen; jede Veranstaltung hat ihre eigene
 * (EventOperatingModeService). Lesen, wechseln
 * (Admins des Vereins und Support), Verlauf und Herstellerbescheinigung.
 *
 * Der Verein darf selbst wechseln, weil Bargeld in Deutschland ohne TSE in
 * keiner Betriebsart moeglich ist: `full` ist dort seit 2026-11-19 auch
 * ohne TSE waehlbar, Bargeld sperrt der Server dann bei jeder Barzahlung
 * (`assertCashAllowed`), bis eine TSE aktiv ist.
 */
@Injectable()
export class OperatingModeService {
  private readonly logger = new Logger(OperatingModeService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly organizationsService: OrganizationsService,
    private readonly configService: ConfigService,
    private readonly deployment: DeploymentService,
    private readonly gatewayService: GatewayService,
    /* Optional, damit Tests ohne TSE-Modul auskommen; in der Anwendung
       immer vorhanden (OrganizationsModule importiert TseModule). */
    @Optional()
    private readonly tseAuto?: TseAutoActivationService,
  ) {}

  /**
   * Plan der automatischen TSE (Deutschland, keine aktive TSE, bezahlte
   * Veranstaltung) — wann die TSE fuer „Alle Funktionen“ kommt.
   */
  private async tsePlan(
    org: OperatingModeOrg | null | undefined,
  ): Promise<TseSetupPlan | null> {
    if (!this.tseAuto || !org?.id) return null;
    if ((org.country ?? '').toUpperCase() !== 'DE' || hasActiveTse(org)) {
      return null;
    }
    return this.tseAuto.planFor({
      id: org.id,
      settings: (org.settings ?? null) as Organization['settings'],
      country: org.country ?? null,
    });
  }

  /**
   * Zustand samt waehlbaren Betriebsarten. `certificateAvailable` sieht
   * hier nur die Vorgabe; nach aussen geht `fullState`.
   */
  stateFor(
    org: OperatingModeOrg | null | undefined,
    plan: TseSetupPlan | null = null,
  ): OperatingModeState {
    return {
      ...operatingModeView(org),
      options: OPERATING_MODES.map((mode) => {
        const reason = modeUnavailableReason(org, mode);
        return { mode, available: reason === null, unavailableReason: reason };
      }),
      certificateAvailable:
        !this.deployment.isSelfHosted && isCertificateAvailable(org),
      tseSetup: plan,
    };
  }

  /** Alle Veranstaltungen mit wirksamer Betriebsart, neueste zuerst. */
  async eventModes(
    org: OperatingModeOrg & { id: string },
    now = new Date(),
  ): Promise<EventModeEntry[]> {
    const events = await this.dataSource.getRepository(Event).find({
      where: { organizationId: org.id },
      select: {
        ...EVENT_MODE_SELECT,
        name: true,
        startDate: true,
        endDate: true,
        isDemo: true,
        isPermanent: true,
        createdAt: true,
        deletedAt: true,
      },
      order: { startDate: { direction: 'DESC', nulls: 'LAST' } },
      withDeleted: true,
    });
    return events.map((e) => ({
      id: e.id,
      name: e.name,
      startDate: e.startDate,
      endDate: e.endDate,
      mode: eventOperatingMode(org, e),
      since: e.operatingModeSince ?? null,
      isDemo: e.isDemo,
      deleted: !!e.deletedAt,
      ended: isEventOver(e, now),
    }));
  }

  /**
   * Herstellerbescheinigung moeglich? Nur, wenn OpenEOS weder in der
   * Vorgabe noch in **irgendeiner** Veranstaltung Bargeld erfassen kann.
   * Beendete und geloeschte zaehlen mit: dort lassen sich offene
   * Bestellungen noch kassieren und Barzahlungen erstatten.
   */
  async certificateAvailableFor(
    org: (OperatingModeOrg & { id?: string }) | null | undefined,
  ): Promise<boolean> {
    if (this.deployment.isSelfHosted || !isCertificateAvailable(org)) {
      return false;
    }
    if (!org?.id) return false;
    // Ohne aktive TSE gibt es in Deutschland in keiner Betriebsart Bargeld.
    if (!isCashAllowed({ ...org, operatingMode: 'full' })) return true;
    return (await this.eventModes({ ...org, id: org.id })).every(
      (e) => !isCashAllowed({ ...org, operatingMode: e.mode }),
    );
  }

  private async fullState(
    org: OperatingModeOrg | null | undefined,
    plan: TseSetupPlan | null,
  ): Promise<OperatingModeState> {
    return {
      ...this.stateFor(org, plan),
      certificateAvailable: await this.certificateAvailableFor(org),
    };
  }

  /** Wechsel je Veranstaltung, neueste zuerst. Ohne Pruefung des Zugriffs. */
  eventHistory(
    organizationId: string,
    eventId?: string,
  ): Promise<EventModeHistoryEntry[]> {
    return this.dataSource.getRepository(EventOperatingModeChange).find({
      where: { organizationId, ...(eventId ? { eventId } : {}) },
      select: {
        id: true,
        createdAt: true,
        eventId: true,
        eventName: true,
        fromMode: true,
        toMode: true,
        changedByName: true,
      },
      order: { createdAt: 'DESC' },
      take: 500,
    });
  }

  /** Verlauf, neueste zuerst. Ohne Pruefung — Aufrufer pruefen Zugriff. */
  history(organizationId: string): Promise<OperatingModeHistoryEntry[]> {
    return this.dataSource.getRepository(OrganizationOperatingModeChange).find({
      where: { organizationId },
      select: {
        id: true,
        createdAt: true,
        fromMode: true,
        toMode: true,
        reason: true,
        bySupport: true,
        changedByName: true,
      },
      order: { createdAt: 'DESC' },
      take: 100,
    });
  }

  /** Zustand und Verlauf fuer Mitglieder der Organisation. */
  async getForMember(
    organizationId: string,
    user: User,
  ): Promise<OperatingModeState & { history: OperatingModeHistoryEntry[] }> {
    const organization = await this.organizationsService.findOne(
      organizationId,
      user,
    );
    return {
      ...(await this.fullState(organization, await this.tsePlan(organization))),
      // Wer im Support umgeschaltet hat, bleibt intern (Admin-Verlauf).
      history: (await this.history(organization.id)).map((h) => ({
        ...h,
        changedByName: h.bySupport ? 'OpenEOS-Support' : h.changedByName,
      })),
    };
  }

  /** Wechsel durch die Admins des Vereins (ohne Grund). */
  async setByMember(
    organizationId: string,
    mode: OperatingMode,
    user: User,
    client: ClientInfo = {},
  ): Promise<OperatingModeState> {
    const organization = await this.organizationsService.findOne(
      organizationId,
      user,
    );
    await this.organizationsService.checkRole(
      organization.id,
      user,
      OrganizationRole.ADMIN,
    );
    return this.switchMode(organization.id, mode, user, client, null);
  }

  /** Wechsel durch den Support (Super-Admin, Grund Pflicht). */
  adminSetMode(
    organizationId: string,
    mode: OperatingMode,
    reason: string,
    admin: User,
    client: ClientInfo = {},
  ): Promise<OperatingModeState> {
    return this.switchMode(organizationId, mode, admin, client, reason.trim());
  }

  /**
   * Wechsel samt Verlauf und Admin-Protokoll in einer Transaktion bei
   * gesperrter Organisationszeile.
   *
   * - Ohne Land: 400 COUNTRY_REQUIRED (die Regeln haengen am Land).
   * - `full` geht auch in Deutschland ohne aktive TSE; Bargeld bleibt dort
   *   gesperrt, bis eine TSE aktiv ist.
   * - Gleiche Betriebsart ohne Bestand: 400 OPERATING_MODE_UNCHANGED. Mit
   *   Bestand ist `full` eine Bestaetigung und hebt den Bestand auf.
   * - Jeder Wechsel hebt den Bestand auf.
   */
  private async switchMode(
    organizationId: string,
    mode: OperatingMode,
    actor: User,
    client: ClientInfo,
    supportReason: string | null,
  ): Promise<OperatingModeState> {
    const bySupport = supportReason !== null;
    /* „Alle Funktionen“ in Deutschland ohne TSE: mit bezahlter
       Veranstaltung folgt die Cloud-TSE automatisch — vor der Sperre
       nachgesehen (Lesen genuegt). */
    const planBefore =
      mode === 'full' && this.tseAuto
        ? await this.tsePlan(
            await this.dataSource.getRepository(Organization).findOne({
              where: { id: organizationId },
              select: OPERATING_MODE_SELECT,
            }),
          )
        : null;
    const after = await this.dataSource.transaction(async (manager) => {
      const row = await this.lock(manager, organizationId);
      const before = rowToOrg(organizationId, row);
      const unavailable = modeUnavailableReason(before, mode);
      if (unavailable === 'country_required') {
        throw new BadRequestException({
          code: ErrorCodes.VALIDATION_ERROR,
          reason: ErrorReasons.COUNTRY_REQUIRED,
          message:
            'Lege zuerst das Land deiner Organisation fest – davon hängt ab, welche Betriebsarten möglich sind.',
        });
      }
      const from = getOperatingMode(before);
      if (from === mode) {
        throw new BadRequestException({
          code: ErrorCodes.VALIDATION_ERROR,
          reason: ErrorReasons.OPERATING_MODE_UNCHANGED,
          message:
            'Diese Betriebsart ist schon die Vorgabe deiner Organisation.',
          params: { mode },
        });
      }

      // Bestehende Veranstaltungen behalten ihre Betriebsart.
      await pinEventModes(manager, organizationId);

      const changedAt = new Date();
      await manager.query(
        `UPDATE organizations
            SET operating_mode = $2,
                operating_mode_since = $3,
                updated_at = now()
          WHERE id = $1`,
        [organizationId, mode, changedAt],
      );
      const fromValue = from;
      await manager.insert(OrganizationOperatingModeChange, {
        organizationId,
        fromMode: fromValue,
        toMode: mode,
        reason: supportReason,
        bySupport,
        changedByUserId: actor.id,
        changedByName: actorName(actor),
        ipAddress: client.ipAddress?.slice(0, 45) ?? null,
        userAgent: client.userAgent?.slice(0, 500) ?? null,
        createdAt: changedAt,
      });
      await manager.insert(AdminAuditLog, {
        adminUserId: actor.id,
        organizationId,
        action: AdminAction.SET_OPERATING_MODE,
        resourceType: 'organization',
        resourceId: organizationId,
        details: {
          before: { operatingMode: fromValue },
          after: { operatingMode: mode },
          bySupport,
        },
        reason: supportReason,
        ipAddress: (client.ipAddress || '0.0.0.0').slice(0, 45),
        userAgent: client.userAgent?.slice(0, 500) ?? null,
      });

      this.logger.log(
        `Operating mode of organization ${organizationId} switched ${fromValue} -> ${mode} by ${bySupport ? 'super admin' : 'user'} ${actor.id}`,
      );
      return { ...before, operatingMode: mode, operatingModeSince: changedAt };
    });
    // Kassen laden Organisation und Betriebsart sofort neu.
    this.gatewayService.notifyOrganizationSettingsUpdated(organizationId);
    return this.fullState(after, planBefore);
  }

  private async lock(
    manager: EntityManager,
    organizationId: string,
  ): Promise<LockedRow> {
    const [row] = await manager.query<LockedRow[]>(
      `SELECT country, operating_mode, operating_mode_since,
              tse_active, settings
         FROM organizations
        WHERE id = $1 AND deleted_at IS NULL
        FOR UPDATE`,
      [organizationId],
    );
    if (!row) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.ORGANIZATION_NOT_FOUND,
        message: 'Organisation nicht gefunden',
      });
    }
    return row;
  }

  /** Fuer Admin-Seiten: Zustand ohne Mitgliedschaft. */
  async stateOf(organizationId: string): Promise<OperatingModeState> {
    const organization = await this.dataSource
      .getRepository(Organization)
      .findOne({
        where: { id: organizationId },
        select: OPERATING_MODE_SELECT,
      });
    if (!organization) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.ORGANIZATION_NOT_FOUND,
        message: 'Organisation nicht gefunden',
      });
    }
    return this.fullState(organization, await this.tsePlan(organization));
  }

  /**
   * Herstellerbescheinigung als PDF (nur Admins der Organisation, nur im
   * gehosteten Dienst): Deutschland, solange kein Bargeld erfasst werden
   * kann — `orders_only`, `cashless` und `full` ohne aktive TSE.
   */
  async certificatePdf(
    organizationId: string,
    user: User,
  ): Promise<{ pdf: Buffer; filename: string }> {
    const organization = await this.organizationsService.findOne(
      organizationId,
      user,
    );
    await this.organizationsService.checkRole(
      organization.id,
      user,
      OrganizationRole.ADMIN,
    );
    const mode = getOperatingMode(organization);
    if (!(await this.certificateAvailableFor(organization))) {
      throw new BadRequestException({
        code: ErrorCodes.VALIDATION_ERROR,
        reason: ErrorReasons.CERTIFICATE_NOT_AVAILABLE,
        message:
          'Die Herstellerbescheinigung gibt es für Organisationen in Deutschland, solange OpenEOS in keiner Veranstaltung Bargeld erfassen kann: ohne aktive Cloud-TSE oder wenn die Vorgabe und alle Veranstaltungen „Nur Bons“ oder „Bargeldlos“ nutzen.',
      });
    }

    const [history, eventHistory, events] = await Promise.all([
      this.history(organization.id),
      this.eventHistory(organization.id),
      this.eventModes(organization),
    ]);
    // „Seit“: der letzte Wechsel der Vorgabe oder einer Veranstaltung.
    const since = Math.max(
      new Date(
        organization.operatingModeSince ?? organization.createdAt,
      ).getTime(),
      ...eventHistory.map((h) => new Date(h.createdAt).getTime()),
    );
    const content = buildCertificateContent({
      organization: {
        id: organization.id,
        name: organization.name,
        address: certificateAddress(organization),
      },
      mode,
      events: events
        .filter((e) => !e.ended && !e.deleted)
        .map((e) => ({ name: e.name, mode: e.mode })),
      widestMode: events.reduce((m, e) => widerMode(m, e.mode), mode),
      country: organization.country ?? 'DE',
      tseActive: hasActiveTse(organization),
      since: new Date(since),
      issuedAt: new Date(),
      version:
        process.env.APP_VERSION || process.env.npm_package_version || 'dev',
      operator: operatorFromEnv((key) => this.configService.get<string>(key)),
      timeZone: organization.settings?.timezone || 'Europe/Berlin',
      history: [
        ...history.map(
          (h): CertificateHistoryEntry => ({
            at: new Date(h.createdAt),
            fromMode: h.fromMode,
            toMode: h.toMode,
            reason: h.reason,
            bySupport: h.bySupport,
          }),
        ),
        ...eventHistory.map(
          (h): CertificateHistoryEntry => ({
            at: new Date(h.createdAt),
            fromMode: h.fromMode,
            toMode: h.toMode,
            reason: null,
            bySupport: false,
            eventName: h.eventName,
          }),
        ),
      ].sort((a, b) => a.at.getTime() - b.at.getTime()),
    });
    const pdf = await renderCertificatePdf(content);
    const day = new Date().toISOString().slice(0, 10);
    return {
      pdf,
      filename: `openeos-herstellerbescheinigung-${organization.slug || organization.id}-${day}.pdf`,
    };
  }
}
