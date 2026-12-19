import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';

import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, Not, Repository } from 'typeorm';

import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import { CronLockService } from '../../common/redis/cron-lock.service';
import { DeploymentService } from '../../common/services/deployment.service';
import {
  isInsideDir,
  PRIVATE_TAX_OFFICE_NOTIFICATION_DIR,
  privateStorageFromConfig,
  unguessableSuffix,
} from '../../common/storage/private-storage';
import {
  normalizeWIdNr,
  parseGermanTaxNumber,
} from '../../common/utils/german-tax-number';
import {
  Event,
  Organization,
  OrganizationRole,
  ProviderNoticeAcknowledgement,
  TaxOfficeNotification,
  type TaxOfficeNotificationIssue,
  type TaxOfficeNotificationStatus,
  type User,
} from '../../database/entities';
import { EVENT_UNLOCKED_BILLING_STATUSES } from '../../database/entities/event.entity';
import { TseUnit } from '../../database/entities/tse-unit.entity';
import { ArchiveService } from '../archive/archive.service';
import { taxMasterData } from '../dsfinvk/dsfinvk-master';
import { EmailService } from '../email/email.service';
import { taxStateOf } from '../events/purchase-master-data';
import { localDate } from '../tse/tse-dates';
import { softwareFacts } from '../legal/legal-elster.service';
import {
  TaxNotificationMandateService,
  type TaxNotificationMandateStatus,
} from '../legal/tax-notification-mandate.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PlatformSettingsService } from '../platform-settings/platform-settings.service';
import {
  KassenmeldungPluginError,
  type KassenmeldungProvider,
  type PluginHealth,
  type PluginNotice,
} from './kassenmeldung-plugin.client';
import {
  decide,
  invalidCertificationIds,
  isLegalForm,
  planNotifications,
  resendHashOf,
  type LegalForm,
  type NotificationPayload,
  type PlannedNotification,
} from './notification-planner';
import {
  TAX_OFFICE_NOTIFICATION_POLICY,
  type TaxOfficeNotificationPolicy,
} from './tax-office-notification.policy';

export const KASSENMELDUNG_PROVIDER = Symbol('KASSENMELDUNG_PROVIDER');
const PROVIDER_KIND = 'kassenmeldung';
const OPEN_STATUSES: TaxOfficeNotificationStatus[] = [
  'pending',
  'blocked',
  'submitting',
  'failed',
];
/** Wartezeit nach dem n-ten Fehlversuch (Minuten), danach taeglich. */
const BACKOFF_MINUTES = [5, 15, 60, 180, 360, 720];
const LOCK_MS = 5 * 60_000;
const NOTICE_CACHE_MS = 10 * 60_000;
const HEALTH_CACHE_MS = 60_000;

export function backoffMs(attempts: number): number {
  const minutes = BACKOFF_MINUTES[Math.max(0, attempts - 1)] ?? 24 * 60;
  return minutes * 60_000;
}

export type BlockedReason =
  | 'mandate_missing'
  | 'notices_unacknowledged'
  | 'data_incomplete'
  /** TSE meldet keine BSI-Zertifizierungs-ID: Sache des Betreibers. */
  | 'tse_certification_invalid';

/**
 * Darf eine Mitteilung raus? (rein, fuer Tests) Erst, was der Verein
 * erledigen muss (Auftrag, Angaben, Hinweise), dann die TSE: ohne gueltige
 * Zertifizierungs-ID lehnt ELSTER ab — die Mitteilung wartet, statt
 * immer wieder abgelehnt zu werden, und der Betreiber wird informiert.
 */
export function gate(input: {
  mandate: TaxNotificationMandateStatus;
  noticesAcknowledged: boolean;
  missing: string[];
  certificationInvalid?: boolean;
  policy?: TaxOfficeNotificationPolicy;
}): { status: 'pending' | 'blocked'; blockedReason: BlockedReason | null } {
  const policy = input.policy ?? TAX_OFFICE_NOTIFICATION_POLICY;
  if (policy.requireMandate && input.mandate !== 'granted') {
    return { status: 'blocked', blockedReason: 'mandate_missing' };
  }
  if (input.missing.length > 0) {
    return { status: 'blocked', blockedReason: 'data_incomplete' };
  }
  if (!input.noticesAcknowledged) {
    return { status: 'blocked', blockedReason: 'notices_unacknowledged' };
  }
  if (input.certificationInvalid) {
    return { status: 'blocked', blockedReason: 'tse_certification_invalid' };
  }
  return { status: 'pending', blockedReason: null };
}

export interface NoticeView extends PluginNotice {
  acknowledged: boolean;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
}

export interface NotificationView {
  id: string;
  establishmentKey: string;
  establishmentName: string | null;
  establishmentAddress: string;
  kind: TaxOfficeNotification['kind'];
  status: TaxOfficeNotificationStatus;
  blockedReason: string | null;
  reasons: string[];
  dueAt: string;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: {
    code: string | null;
    message: string | null;
    at: string | null;
  } | null;
  issues: TaxOfficeNotificationIssue[];
  provider: string | null;
  providerReference: string | null;
  testMode: boolean | null;
  submittedAt: string | null;
  taxOffice: { number: string; name: string | null; test: boolean } | null;
  receiptAvailable: boolean;
  payload: NotificationPayload;
  createdAt: string;
}

export interface OverviewView {
  /** `automatic` = Plugin konfiguriert, `manual` = selbst melden. */
  mode: 'automatic' | 'manual';
  available: boolean;
  testMode: boolean;
  provider: string | null;
  mandate: TaxNotificationMandateStatus;
  legalForm: LegalForm | null;
  /** Fehlende Angaben: `legalName`, `street`, `zip`, `city`, `taxNumber`, `taxState`, `legalForm`. */
  missing: string[];
  notices: NoticeView[];
  noticesAcknowledged: boolean;
  /** Soll-Stand je Betriebsstaette (auch ohne Plugin). */
  planned: {
    establishmentKey: string;
    kind: 'organization' | 'venue';
    name: string | null;
    address: string;
    decommissioned: boolean;
    upToDate: boolean;
    payload: NotificationPayload;
  }[];
  notifications: NotificationView[];
  policy: Pick<
    TaxOfficeNotificationPolicy,
    | 'notifyTseChange'
    | 'venueEstablishments'
    | 'venueLifecycle'
    | 'deadlineMonths'
  >;
}

const iso = (d: Date | null | undefined) =>
  d ? new Date(d).toISOString() : null;

@Injectable()
export class TaxOfficeNotificationsService {
  private readonly logger = new Logger(TaxOfficeNotificationsService.name);
  private noticeCache = new Map<
    string,
    { at: number; items: PluginNotice[] }
  >();
  private healthCache: { at: number; health: PluginHealth | null } | null =
    null;
  readonly policy = TAX_OFFICE_NOTIFICATION_POLICY;

  constructor(
    @InjectRepository(TaxOfficeNotification)
    private readonly notifications: Repository<TaxOfficeNotification>,
    @InjectRepository(ProviderNoticeAcknowledgement)
    private readonly acknowledgements: Repository<ProviderNoticeAcknowledgement>,
    @InjectRepository(Organization)
    private readonly organizations: Repository<Organization>,
    @InjectRepository(TseUnit)
    private readonly tseUnits: Repository<TseUnit>,
    @InjectRepository(Event)
    private readonly events: Repository<Event>,
    private readonly organizationsService: OrganizationsService,
    private readonly mandates: TaxNotificationMandateService,
    private readonly config: ConfigService,
    private readonly deployment: DeploymentService,
    private readonly cronLock: CronLockService,
    private readonly email: EmailService,
    private readonly platformSettings: PlatformSettingsService,
    @Optional()
    @Inject(KASSENMELDUNG_PROVIDER)
    private readonly provider: KassenmeldungProvider | null,
    @Optional() private readonly archive?: ArchiveService,
  ) {}

  get enabled(): boolean {
    return !!this.provider;
  }

  // ---------------------------------------------------------------------
  // Plugin-Zustand

  async health(): Promise<PluginHealth | null> {
    if (!this.provider) return null;
    const now = Date.now();
    if (this.healthCache && now - this.healthCache.at < HEALTH_CACHE_MS) {
      return this.healthCache.health;
    }
    let health: PluginHealth | null = null;
    try {
      health = await this.provider.health();
    } catch (error) {
      this.logger.warn(
        `Kassenmeldung plugin health failed: ${(error as Error).message}`,
      );
    }
    this.healthCache = { at: now, health };
    return health;
  }

  async notices(locale: string): Promise<PluginNotice[] | null> {
    if (!this.provider) return [];
    const key = locale.startsWith('en') ? 'en' : 'de';
    const cached = this.noticeCache.get(key);
    if (cached && Date.now() - cached.at < NOTICE_CACHE_MS) return cached.items;
    try {
      const items = await this.provider.notices(key);
      this.noticeCache.set(key, { at: Date.now(), items });
      return items;
    } catch (error) {
      this.logger.warn(
        `Kassenmeldung notices unavailable: ${(error as Error).message}`,
      );
      return cached?.items ?? null;
    }
  }

  /** `null` = unbekannt (Plugin nicht erreichbar). */
  async noticesAcknowledged(organizationId: string): Promise<boolean | null> {
    const notices = await this.notices('de');
    if (notices === null) return null;
    const required = notices.filter((n) => n.requiresAcknowledgement);
    if (required.length === 0) return true;
    const rows = await this.acknowledgements.find({
      where: {
        organizationId,
        provider: PROVIDER_KIND,
        noticeId: In(required.map((n) => n.id)),
      },
    });
    return required.every((n) =>
      rows.some((r) => r.noticeId === n.id && r.noticeVersion === n.version),
    );
  }

  // ---------------------------------------------------------------------
  // Soll-Stand

  private async organizationOrFail(
    organizationId: string,
  ): Promise<Organization> {
    const organization = await this.organizations.findOne({
      where: { id: organizationId },
    });
    if (!organization) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.ORGANIZATION_NOT_FOUND,
        message: 'Organisation nicht gefunden',
      });
    }
    return organization;
  }

  /** Stammdaten fuer die Mitteilung und was davon fehlt. */
  masterData(organization: Organization) {
    const master = taxMasterData(organization);
    const settings = (organization.settings ?? {}) as unknown as Record<
      string,
      unknown
    >;
    const rawLegalForm = settings.legalForm;
    const legalForm = isLegalForm(rawLegalForm) ? rawLegalForm : null;
    const taxState = taxStateOf(organization.settings);
    const parsed = master.taxNumber
      ? parseGermanTaxNumber(master.taxNumber, taxState)
      : null;
    const wIdNr = normalizeWIdNr(
      typeof settings.wIdNr === 'string' ? settings.wIdNr : '',
    );
    const integrations = settings.integrations as
      | Record<string, { enabled?: boolean } | undefined>
      | undefined;
    const missing: string[] = [];
    if (!master.legalName) missing.push('legalName');
    if (!master.street) missing.push('street');
    if (!master.zip) missing.push('zip');
    if (!master.city) missing.push('city');
    if (!parsed || parsed.problem === 'format') missing.push('taxNumber');
    else if (parsed.problem) missing.push('taxState');
    if (!legalForm) missing.push('legalForm');
    return {
      master,
      legalForm,
      taxState: parsed?.state ?? taxState,
      wIdNr: wIdNr || null,
      tseIntegrationEnabled: integrations?.tse?.enabled === true,
      missing,
    };
  }

  async plan(
    organization: Organization,
    now = new Date(),
  ): Promise<PlannedNotification[]> {
    const data = this.masterData(organization);
    const [units, events] = await Promise.all([
      this.tseUnits.find({
        where: { organizationId: organization.id, state: Not('failed') },
        order: { createdAt: 'ASC' },
      }),
      this.events.find({
        where: {
          organizationId: organization.id,
          startDate: Not(IsNull()),
          isDemo: false,
          ...(this.deployment.isSelfHosted
            ? {}
            : { billingStatus: In([...EVENT_UNLOCKED_BILLING_STATUSES]) }),
        },
        select: {
          id: true,
          name: true,
          startDate: true,
          endDate: true,
          venue: true,
        },
        order: { startDate: 'ASC' },
        take: 500,
      }),
    ]);
    const facts = softwareFacts(
      (key) => this.config.get<string>(key),
      organization.id,
    );
    return planNotifications({
      now,
      policy: this.policy,
      organization: {
        id: organization.id,
        createdAt: organization.createdAt,
        legalName: data.master.legalName,
        legalForm: data.legalForm,
        taxNumber: data.master.taxNumber || null,
        taxState: data.taxState,
        vatId: data.master.vatId || null,
        wIdNr: data.wIdNr,
        street: data.master.street,
        zip: data.master.zip,
        city: data.master.city,
        country: (organization.country ?? 'DE').toUpperCase(),
        tseIntegrationEnabled: data.tseIntegrationEnabled,
      },
      software: {
        manufacturer: facts.software.manufacturer,
        version: facts.software.version || null,
        serialNumber: facts.register.serialNumber,
      },
      events: events.map((e) => ({
        id: e.id,
        name: e.name,
        startDate: e.startDate,
        endDate: e.endDate,
        venue: e.venue ?? null,
      })),
      units: units.map((u) => ({
        serialNumber: u.serialNumber,
        state: u.state,
        activatedAt: u.activatedAt,
        deactivatedAt: u.deactivatedAt,
        certificationId: u.certificationId,
        certificateExpiresAt: u.certificateExpiresAt,
      })),
    });
  }

  private async lastSubmitted(
    organizationId: string,
    establishmentKey: string,
  ) {
    return this.notifications.findOne({
      where: { organizationId, establishmentKey, status: 'submitted' },
      order: { submittedAt: 'DESC' },
    });
  }

  /**
   * Gleicht den Soll-Stand mit den Mitteilungen ab: legt faellige an,
   * aktualisiert offene, ersetzt ueberholte. Nur mit Plugin.
   */
  async syncOrganization(
    organizationId: string,
    now = new Date(),
  ): Promise<void> {
    if (!this.provider) return;
    const organization = await this.organizationOrFail(organizationId);
    if ((organization.country ?? 'DE').toUpperCase() !== 'DE') return;
    const plans = await this.plan(organization, now);
    const data = this.masterData(organization);
    const mandate = await this.mandates.statusOf(organizationId);
    const acknowledged = await this.noticesAcknowledged(organizationId);
    const gateFor = (payload: NotificationPayload) =>
      gate({
        mandate,
        noticesAcknowledged: acknowledged !== false,
        missing: data.missing,
        certificationInvalid: invalidCertificationIds(payload).length > 0,
        policy: this.policy,
      });
    const open = await this.notifications.find({
      where: { organizationId, status: In(OPEN_STATUSES) },
    });
    const plannedKeys = new Set(plans.map((p) => p.establishmentKey));

    for (const row of open) {
      if (
        !plannedKeys.has(row.establishmentKey) &&
        row.status !== 'submitting'
      ) {
        row.status = 'superseded';
        await this.notifications.save(row);
      }
    }

    for (const plan of plans) {
      const submitted = await this.lastSubmitted(
        organizationId,
        plan.establishmentKey,
      );
      const decision = decide(
        plan,
        submitted
          ? {
              semanticHash: submitted.semanticHash,
              payload: submitted.payload as unknown as NotificationPayload,
            }
          : null,
        this.policy,
        now,
      );
      const row = open.find(
        (r) => r.establishmentKey === plan.establishmentKey,
      );
      if (!decision) {
        if (row && row.status !== 'submitting' && row.status !== 'superseded') {
          row.status = 'superseded';
          await this.notifications.save(row);
        }
        continue;
      }
      if (row?.status === 'submitting') continue;
      const gated = gateFor(plan.payload);
      if (row && row.status !== 'superseded') {
        /* Neuer Versuch nur, wenn sich die Angaben wirklich geaendert
           haben. Eine neue Software-Version (jedes Deployment) aendert die
           Mitteilung zwar (sie geht mit der aktuellen Version raus), setzt
           aber weder einen Fehler noch die Wartezeit zurueck. */
        const dataChanged =
          resendHashOf(row.payload as unknown as NotificationPayload) !==
            resendHashOf(plan.payload) || row.kind !== decision.kind;
        const payloadChanged = row.payloadHash !== plan.payloadHash;
        if (payloadChanged) {
          row.payload = plan.payload as unknown as Record<string, unknown>;
          row.payloadHash = plan.payloadHash;
          row.semanticHash = plan.semanticHash;
        }
        if (dataChanged) {
          row.kind = decision.kind;
          row.reasons = [...new Set([...row.reasons, ...decision.reasons])];
          row.dueAt = row.dueAt < decision.dueAt ? row.dueAt : decision.dueAt;
          row.attempts = 0;
          row.nextAttemptAt = null;
          row.lastErrorCode = null;
          row.lastErrorMessage = null;
          row.issues = [];
          // Neue Angaben, neue Lage: der Betreiber erfaehrt es wieder.
          row.alertedAt = null;
        }
        if (row.status === 'failed' && !dataChanged) {
          if (payloadChanged) await this.notifications.save(row);
          continue;
        }
        row.status = gated.status;
        row.blockedReason = gated.blockedReason;
        await this.notifications.save(row);
        await this.alertIfOperatorBlocked(row);
        continue;
      }
      const created = await this.notifications.save(
        this.notifications.create({
          organizationId,
          establishmentKey: plan.establishmentKey,
          kind: decision.kind,
          status: gated.status,
          blockedReason: gated.blockedReason,
          reasons: decision.reasons,
          payload: plan.payload as unknown as Record<string, unknown>,
          payloadHash: plan.payloadHash,
          semanticHash: plan.semanticHash,
          dueAt: decision.dueAt,
          attempts: 0,
          issues: [],
        }),
      );
      this.logger.log(
        `Kassenmeldung planned: org ${organizationId} ${decision.kind} (${decision.reasons.join(',')})`,
      );
      await this.alertIfOperatorBlocked(created);
    }
  }

  /**
   * Gesperrt, weil die TSE keine gueltige Zertifizierungs-ID meldet: das
   * kann nur der Betreiber klaeren (Anbieter fragen, Stammdaten der TSE
   * pruefen). Einmal je Stand per Mail an die Plattform-Admins.
   */
  private async alertIfOperatorBlocked(
    row: TaxOfficeNotification,
  ): Promise<void> {
    if (
      row.status !== 'blocked' ||
      row.blockedReason !== 'tse_certification_invalid' ||
      row.alertedAt
    ) {
      return;
    }
    this.logger.error(
      `Kassenmeldung blocked: org ${row.organizationId} – TSE without valid BSI certification id`,
    );
    await this.alert(row, 'blocked');
  }

  // ---------------------------------------------------------------------
  // Outbox

  @Cron('0 */10 * * * *', { name: 'tax-office-notifications' })
  async cron(): Promise<void> {
    if (!this.provider) return;
    await this.cronLock.runExclusive(
      'tax-office-notifications',
      () => this.runOnce(),
      new Date(),
      {
        quiet: true,
      },
    );
  }

  /** Ein Lauf: planen, faellige uebermitteln, Belege holen, Alarm. */
  async runOnce(now = new Date()): Promise<void> {
    if (!this.provider) return;
    const health = await this.health();
    const orgIds = await this.tseUnits
      .createQueryBuilder('u')
      .select('DISTINCT u.organization_id', 'organization_id')
      .where("u.state <> 'failed'")
      .getRawMany<{ organization_id: string }>();
    for (const { organization_id } of orgIds) {
      try {
        await this.syncOrganization(organization_id, now);
      } catch (error) {
        this.logger.error(
          `Kassenmeldung sync failed for org ${organization_id}: ${(error as Error).message}`,
        );
      }
    }
    // Abgebrochene Uebermittlungen (Absturz) wieder aufnehmen — gleicher
    // Idempotency-Key, das Plugin liefert ggf. die erste Antwort.
    await this.notifications.update(
      { status: 'submitting', lockedUntil: LessThan(now) },
      { status: 'pending', lockedUntil: null },
    );
    if (health?.ready) {
      const due = await this.notifications
        .createQueryBuilder('n')
        .where("n.status = 'pending'")
        .andWhere('(n.next_attempt_at IS NULL OR n.next_attempt_at <= :now)', {
          now,
        })
        .orderBy('n.due_at', 'ASC')
        .take(20)
        .getMany();
      for (const row of due) await this.submit(row, now);
      const receipts = await this.notifications.find({
        where: {
          status: 'submitted',
          receiptPath: IsNull(),
          providerSubmissionId: Not(IsNull()),
        },
        take: 20,
      });
      for (const row of receipts) await this.fetchReceipt(row);
    } else {
      this.logger.warn('Kassenmeldung plugin not ready – submissions paused');
    }
    await this.alertOverdue(now);
  }

  private idempotencyKey(row: TaxOfficeNotification): string {
    return `${row.id}:${row.payloadHash.slice(0, 16)}`;
  }

  async submit(
    row: TaxOfficeNotification,
    now = new Date(),
  ): Promise<TaxOfficeNotification> {
    if (!this.provider) return row;
    // Unmittelbar vor dem Senden erneut pruefen (Auftrag widerrufen?).
    const organization = await this.organizationOrFail(row.organizationId);
    const mandate = await this.mandates.statusOf(row.organizationId);
    const acknowledged = await this.noticesAcknowledged(row.organizationId);
    if (acknowledged === null) return row; // Plugin nicht erreichbar → spaeter
    const gated = gate({
      mandate,
      noticesAcknowledged: acknowledged,
      missing: this.masterData(organization).missing,
      certificationInvalid:
        invalidCertificationIds(row.payload as unknown as NotificationPayload)
          .length > 0,
      policy: this.policy,
    });
    if (gated.status === 'blocked') {
      row.status = 'blocked';
      row.blockedReason = gated.blockedReason;
      const saved = await this.notifications.save(row);
      await this.alertIfOperatorBlocked(saved);
      return saved;
    }
    const claimed = await this.notifications.update(
      { id: row.id, status: 'pending' },
      {
        status: 'submitting',
        lockedUntil: new Date(now.getTime() + LOCK_MS),
        attempts: row.attempts + 1,
      },
    );
    if (!claimed.affected) return row;
    row.attempts += 1;
    try {
      const health = await this.health();
      const result = await this.provider.submit(
        row.payload as unknown as NotificationPayload,
        this.idempotencyKey(row),
      );
      row.status = 'submitted';
      row.blockedReason = null;
      row.provider = health?.name?.slice(0, 20) ?? null;
      row.providerReference = result.providerReference?.slice(0, 100) ?? null;
      row.providerSubmissionId = result.submissionId?.slice(0, 64) ?? null;
      row.providerResponse = {
        server: result.server,
        taxOffice: result.taxOffice,
        receivedAt: result.receivedAt,
        payloadSha256: result.payloadSha256,
        receipt: result.receipt,
      };
      row.testMode = result.testMode;
      row.submittedAt = result.submittedAt
        ? new Date(result.submittedAt)
        : new Date();
      row.issues = (result.issues ?? []).slice(0, 50);
      row.lockedUntil = null;
      row.nextAttemptAt = null;
      row.lastErrorCode = null;
      row.lastErrorMessage = null;
      await this.notifications.save(row);
      this.logger.log(
        `Kassenmeldung submitted: org ${row.organizationId} ${row.kind} ticket ${row.providerReference}${result.testMode ? ' (test)' : ''}`,
      );
      if (result.receipt) await this.fetchReceipt(row);
      return row;
    } catch (error) {
      const e =
        error instanceof KassenmeldungPluginError
          ? error
          : // Unerwartet (eigener Fehler, kein Befund des Plugins): mit
            // Wartezeit erneut versuchen statt endgueltig aufzugeben.
            new KassenmeldungPluginError(
              'E_INTERNAL',
              'internal',
              (error as Error).message,
              true,
              null,
            );
      row.lockedUntil = null;
      row.lastErrorCode = e.code.slice(0, 60);
      row.lastErrorMessage = e.message.slice(0, 1000);
      row.lastErrorAt = now;
      const issues = Array.isArray(e.details.issues)
        ? (e.details.issues as TaxOfficeNotificationIssue[]).slice(0, 50)
        : [];
      if (e.retryable) {
        row.status = 'pending';
        row.nextAttemptAt = new Date(now.getTime() + backoffMs(row.attempts));
      } else {
        row.status = 'failed';
        row.nextAttemptAt = null;
        row.issues = issues;
        if (e.details.server)
          row.providerResponse = { server: e.details.server };
      }
      await this.notifications.save(row);
      this.logger.warn(
        `Kassenmeldung submission failed: org ${row.organizationId} ${e.code} (${e.kind}, retryable=${e.retryable})`,
      );
      if (row.status === 'failed') await this.alert(row, 'failed');
      return row;
    }
  }

  private receiptRoot(): string {
    return path.join(
      privateStorageFromConfig(this.config).root,
      PRIVATE_TAX_OFFICE_NOTIFICATION_DIR,
    );
  }

  async fetchReceipt(row: TaxOfficeNotification): Promise<void> {
    if (!this.provider || !row.providerSubmissionId) return;
    try {
      const { data, sha256 } = await this.provider.receipt(
        row.providerSubmissionId,
      );
      const digest = createHash('sha256').update(data).digest('hex');
      if (sha256 && sha256 !== digest)
        throw new Error('receipt checksum mismatch');
      const relative = path.join(
        row.organizationId,
        `${row.id}-${unguessableSuffix()}.pdf`,
      );
      const target = path.join(this.receiptRoot(), relative);
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      const tmp = `${target}.tmp`;
      await fs.writeFile(tmp, data, { mode: 0o600 });
      await fs.rename(tmp, target);
      row.receiptPath = relative;
      row.receiptSha256 = digest;
      await this.notifications.save(row);
      try {
        await this.provider.deleteReceipt(row.providerSubmissionId);
      } catch {
        // Plugin loescht nach 30 Tagen selbst.
      }
    } catch (error) {
      this.logger.warn(
        `Kassenmeldung receipt for ${row.id} not stored yet: ${(error as Error).message}`,
      );
    }
  }

  private async alertOverdue(now: Date): Promise<void> {
    const overdue = await this.notifications.find({
      where: {
        status: In(['pending', 'blocked', 'failed']),
        dueAt: LessThan(now),
        alertedAt: IsNull(),
      },
      take: 50,
    });
    for (const row of overdue) await this.alert(row, 'overdue');
  }

  private async alert(
    row: TaxOfficeNotification,
    kind: 'failed' | 'overdue' | 'blocked',
  ): Promise<void> {
    if (row.alertedAt) return;
    const organization = await this.organizations.findOne({
      where: { id: row.organizationId },
      select: { id: true, name: true },
    });
    const to = await this.platformSettings
      .resolvePlatformAdminEmail()
      .catch(() => null);
    const payload = row.payload as unknown as NotificationPayload;
    const subject = {
      failed: 'Kassenmeldung fehlgeschlagen',
      overdue: 'Kassenmeldung überfällig',
      blocked: 'Kassenmeldung gesperrt: TSE ohne gültige Zertifizierungs-ID',
    }[kind];
    const invalid =
      kind === 'blocked' && Array.isArray(payload.systems)
        ? invalidCertificationIds(payload)
        : [];
    let sent = false;
    if (to) {
      sent = await this.email
        .sendTaxOfficeNotificationAlertEmail({
          to,
          subject,
          intro: {
            failed:
              'Eine Mitteilung nach § 146a Abs. 4 AO wurde nicht angenommen. Bitte prüfen und erneut senden.',
            overdue:
              'Die Frist für eine Mitteilung nach § 146a Abs. 4 AO ist abgelaufen, ohne dass sie übermittelt wurde.',
            blocked:
              'Eine Mitteilung nach § 146a Abs. 4 AO wird nicht gesendet: Die TSE meldet keine Zertifizierungs-ID im Format BSI-K-TR-NNNN-JJJJ, ELSTER würde sie ablehnen. Bitte beim TSE-Anbieter klären; sobald die TSE eine gültige ID meldet, geht die Mitteilung automatisch raus. Eine ID wird nicht erfunden.',
          }[kind],
          rows: [
            [
              'Organisation',
              `${organization?.name ?? '?'} (${row.organizationId})`,
            ],
            ['Art', row.kind],
            [
              'Betriebsstätte',
              `${payload.establishment.street}, ${payload.establishment.zip} ${payload.establishment.city}`,
            ],
            [
              'Status',
              row.blockedReason
                ? `${row.status} (${row.blockedReason})`
                : row.status,
            ],
            ...invalid.map((t): [string, string] => [
              `TSE ${t.serialNumber.slice(0, 16)}…`,
              `Zertifizierungs-ID: ${t.certificationId ?? '(keine)'}`,
            ]),
            ['Frist', localDate(row.dueAt)],
            [
              'Fehler',
              row.lastErrorCode
                ? `${row.lastErrorCode}: ${row.lastErrorMessage ?? ''}`
                : '–',
            ],
          ],
        })
        .catch(() => false);
    } else {
      this.logger.error(
        `Kassenmeldung alert "${subject}" not sent: no admin email configured`,
      );
    }
    if (sent || !to) {
      row.alertedAt = new Date();
      await this.notifications.save(row);
    }
  }

  // ---------------------------------------------------------------------
  // Fuer Admins der Organisation

  async overview(
    organizationId: string,
    user: User,
    locale = 'de',
  ): Promise<OverviewView> {
    await this.organizationsService.checkRole(
      organizationId,
      user,
      OrganizationRole.ADMIN,
    );
    const organization = await this.organizationOrFail(organizationId);
    if (this.provider) {
      try {
        await this.syncOrganization(organizationId);
      } catch (error) {
        this.logger.warn(
          `Kassenmeldung sync on view failed: ${(error as Error).message}`,
        );
      }
    }
    const data = this.masterData(organization);
    const [health, notices, mandate, plans, rows, acks] = await Promise.all([
      this.health(),
      this.notices(locale),
      this.mandates.statusOf(organizationId),
      this.plan(organization),
      this.notifications.find({
        where: { organizationId, status: Not('superseded') },
        order: { createdAt: 'DESC' },
        take: 100,
      }),
      this.acknowledgements.find({
        where: { organizationId, provider: PROVIDER_KIND },
        order: { createdAt: 'DESC' },
      }),
    ]);
    const noticeViews: NoticeView[] = (notices ?? []).map((n) => {
      const ack = acks.find(
        (a) => a.noticeId === n.id && a.noticeVersion === n.version,
      );
      return {
        ...n,
        acknowledged: !!ack,
        acknowledgedAt: iso(ack?.createdAt),
        acknowledgedBy: ack?.userEmail ?? null,
      };
    });
    const submittedByKey = new Map<string, TaxOfficeNotification>();
    for (const row of rows) {
      if (
        row.status === 'submitted' &&
        !submittedByKey.has(row.establishmentKey)
      ) {
        submittedByKey.set(row.establishmentKey, row);
      }
    }
    return {
      mode: this.provider ? 'automatic' : 'manual',
      available: !!health?.ready,
      testMode: health?.testMode ?? false,
      provider: health?.name ?? null,
      mandate,
      legalForm: data.legalForm,
      missing: data.missing,
      notices: noticeViews,
      noticesAcknowledged: noticeViews
        .filter((n) => n.requiresAcknowledgement)
        .every((n) => n.acknowledged),
      planned: plans.map((p) => ({
        establishmentKey: p.establishmentKey,
        kind: p.payload.establishment.kind,
        name: p.payload.establishment.name,
        address: `${p.payload.establishment.street}, ${p.payload.establishment.zip} ${p.payload.establishment.city}`,
        decommissioned: p.decommissioned,
        upToDate:
          submittedByKey.get(p.establishmentKey)?.semanticHash ===
          p.semanticHash,
        payload: p.payload,
      })),
      notifications: rows.map((r) => this.view(r)),
      policy: {
        notifyTseChange: this.policy.notifyTseChange,
        venueEstablishments: this.policy.venueEstablishments,
        venueLifecycle: this.policy.venueLifecycle,
        deadlineMonths: this.policy.deadlineMonths,
      },
    };
  }

  view(row: TaxOfficeNotification): NotificationView {
    const payload = row.payload as unknown as NotificationPayload;
    const response = (row.providerResponse ?? {}) as {
      taxOffice?: NotificationView['taxOffice'];
    };
    return {
      id: row.id,
      establishmentKey: row.establishmentKey,
      establishmentName: payload.establishment?.name ?? null,
      establishmentAddress: `${payload.establishment?.street ?? ''}, ${payload.establishment?.zip ?? ''} ${payload.establishment?.city ?? ''}`,
      kind: row.kind,
      status: row.status,
      blockedReason: row.blockedReason,
      reasons: row.reasons,
      dueAt: row.dueAt.toISOString(),
      attempts: row.attempts,
      nextAttemptAt: iso(row.nextAttemptAt),
      lastError: row.lastErrorCode
        ? {
            code: row.lastErrorCode,
            message: row.lastErrorMessage,
            at: iso(row.lastErrorAt),
          }
        : null,
      issues: row.issues ?? [],
      provider: row.provider,
      providerReference: row.providerReference,
      testMode: row.testMode,
      submittedAt: iso(row.submittedAt),
      taxOffice: response.taxOffice ?? null,
      receiptAvailable: !!row.receiptPath,
      payload,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async acknowledgeNotices(
    organizationId: string,
    user: User,
    items: { id: string; version: string }[],
    client: { ip?: string; userAgent?: string },
  ): Promise<NoticeView[]> {
    await this.organizationsService.checkRole(
      organizationId,
      user,
      OrganizationRole.ADMIN,
    );
    const notices = await this.notices('de');
    if (!notices) {
      throw new BadRequestException({
        code: ErrorCodes.TAX_OFFICE_NOTIFICATION_UNAVAILABLE,
        message:
          'Die Hinweise können gerade nicht geladen werden – bitte versuch es später noch einmal.',
      });
    }
    for (const item of items) {
      const notice = notices.find((n) => n.id === item.id);
      if (!notice || notice.version !== item.version) {
        throw new BadRequestException({
          code: ErrorCodes.TAX_OFFICE_NOTICE_OUTDATED,
          message: 'Der Hinweis hat sich geändert – bitte lade die Seite neu.',
          params: { id: item.id },
        });
      }
      const existing = await this.acknowledgements.findOne({
        where: {
          organizationId,
          provider: PROVIDER_KIND,
          noticeId: notice.id,
          noticeVersion: notice.version,
        },
      });
      if (existing) continue;
      await this.acknowledgements.save(
        this.acknowledgements.create({
          organizationId,
          provider: PROVIDER_KIND,
          noticeId: notice.id,
          noticeVersion: notice.version,
          bodySha256: notice.bodySha256,
          title: notice.title.slice(0, 300),
          userId: user.id,
          userEmail: user.email,
          ipAddress: client.ip?.slice(0, 45) ?? null,
          userAgent: client.userAgent?.slice(0, 500) ?? null,
        }),
      );
    }
    await this.syncOrganization(organizationId).catch(() => undefined);
    return (await this.overview(organizationId, user)).notices;
  }

  async setLegalForm(
    organizationId: string,
    user: User,
    legalForm: string,
  ): Promise<void> {
    await this.organizationsService.checkRole(
      organizationId,
      user,
      OrganizationRole.ADMIN,
    );
    if (!isLegalForm(legalForm)) {
      throw new BadRequestException({
        code: ErrorCodes.VALIDATION_ERROR,
        reason: ErrorReasons.LEGAL_FORM_INVALID,
        message: 'Unbekannte Rechtsform',
      });
    }
    const organization = await this.organizationOrFail(organizationId);
    organization.settings = {
      ...(organization.settings ?? {}),
      legalForm,
    } as Organization['settings'];
    await this.organizations.save(organization);
  }

  async validate(organizationId: string, user: User) {
    await this.organizationsService.checkRole(
      organizationId,
      user,
      OrganizationRole.ADMIN,
    );
    if (!this.provider) return { items: [] };
    const organization = await this.organizationOrFail(organizationId);
    const plans = await this.plan(organization);
    const items = [];
    for (const plan of plans) {
      try {
        const result = await this.provider.validate(plan.payload);
        items.push({ establishmentKey: plan.establishmentKey, ...result });
      } catch (error) {
        const e = error as KassenmeldungPluginError;
        items.push({
          establishmentKey: plan.establishmentKey,
          valid: false,
          issues: [],
          error: { code: e.code ?? 'E_INTERNAL', message: e.message },
        });
      }
    }
    return { items };
  }

  async preview(
    organizationId: string,
    user: User,
    establishmentKey: string,
  ): Promise<Buffer> {
    await this.organizationsService.checkRole(
      organizationId,
      user,
      OrganizationRole.ADMIN,
    );
    if (!this.provider) throw this.unavailable();
    const organization = await this.organizationOrFail(organizationId);
    const plan = (await this.plan(organization)).find(
      (p) => p.establishmentKey === establishmentKey,
    );
    if (!plan) throw this.notificationNotFound();
    try {
      return await this.provider.preview(plan.payload);
    } catch (error) {
      throw this.pluginBadRequest(error);
    }
  }

  async retry(
    organizationId: string,
    notificationId: string,
    user: User,
  ): Promise<NotificationView> {
    await this.organizationsService.checkRole(
      organizationId,
      user,
      OrganizationRole.ADMIN,
    );
    const row = await this.notifications.findOne({
      where: { id: notificationId, organizationId },
    });
    if (!row) throw this.notificationNotFound();
    if (
      row.status === 'failed' ||
      row.status === 'blocked' ||
      row.status === 'pending'
    ) {
      row.status = 'pending';
      row.nextAttemptAt = null;
      row.alertedAt = null;
      row.triggeredByUserId = user.id;
      await this.notifications.save(row);
      if (this.provider && (await this.health())?.ready) await this.submit(row);
    }
    const fresh = await this.notifications.findOneOrFail({
      where: { id: row.id },
    });
    return this.view(fresh);
  }

  async receipt(
    organizationId: string,
    notificationId: string,
    user: User,
  ): Promise<{ data: Buffer; filename: string }> {
    await this.organizationsService.checkRole(
      organizationId,
      user,
      OrganizationRole.ADMIN,
    );
    const row = await this.notifications.findOne({
      where: { id: notificationId, organizationId },
    });
    if (!row?.receiptPath) throw this.notificationNotFound();
    return this.receiptOf(row);
  }

  /**
   * Mitteilungen der Organisation (ohne ueberholte), neueste zuerst — fuer
   * die Nachschau-Mappe. Ohne Abgleich und ohne Rechtepruefung: Aufrufer
   * pruefen den Zugriff.
   */
  async listForOrganization(
    organizationId: string,
  ): Promise<TaxOfficeNotification[]> {
    return this.notifications.find({
      where: { organizationId, status: Not('superseded') },
      order: { createdAt: 'DESC' },
      take: 100,
    });
  }

  /** Uebertragungsprotokoll (PDF) einer Mitteilung, lokal oder aus dem Archiv. */
  async receiptOf(
    row: TaxOfficeNotification,
  ): Promise<{ data: Buffer; filename: string }> {
    if (!row.receiptPath) throw this.notificationNotFound();
    const root = this.receiptRoot();
    const file = path.resolve(root, row.receiptPath);
    if (!isInsideDir(file, root)) throw this.notificationNotFound();
    let data: Buffer;
    try {
      data = await fs.readFile(file);
    } catch (error) {
      // Lokale Kopie weg: aus dem Langzeitarchiv (docs/archive.md).
      const archived = await this.archive?.read('tax_office_receipt', row.id);
      if (!archived) throw error;
      data = archived;
    }
    // Datum der Uebermittlung in deutscher Zeit (00:10 Uhr am 18. ist nicht
    // der 17.).
    const stamp = localDate(row.submittedAt ?? row.createdAt);
    return {
      data,
      filename: `kassenmeldung-${stamp}-${row.providerReference ?? row.id}.pdf`,
    };
  }

  /** Super-Admin: offene, fehlgeschlagene und ueberfaellige Mitteilungen. */
  async adminList() {
    const rows = await this.notifications.find({
      where: { status: In(['pending', 'blocked', 'submitting', 'failed']) },
      order: { dueAt: 'ASC' },
      take: 200,
    });
    const orgs = rows.length
      ? await this.organizations.find({
          where: { id: In([...new Set(rows.map((r) => r.organizationId))]) },
          select: { id: true, name: true },
        })
      : [];
    const health = await this.health();
    return {
      enabled: this.enabled,
      plugin: health,
      items: rows.map((r) => ({
        ...this.view(r),
        organizationId: r.organizationId,
        organizationName:
          orgs.find((o) => o.id === r.organizationId)?.name ?? null,
        overdue: r.dueAt < new Date(),
      })),
    };
  }

  private notificationNotFound() {
    return new NotFoundException({
      code: ErrorCodes.NOT_FOUND,
      reason: ErrorReasons.TAX_OFFICE_NOTIFICATION_NOT_FOUND,
      message: 'Mitteilung nicht gefunden',
    });
  }

  private unavailable() {
    return new BadRequestException({
      code: ErrorCodes.TAX_OFFICE_NOTIFICATION_UNAVAILABLE,
      message:
        'Die automatische Kassenmeldung ist auf diesem Server nicht eingerichtet.',
    });
  }

  private pluginBadRequest(error: unknown) {
    const e = error as KassenmeldungPluginError;
    return new BadRequestException({
      code: ErrorCodes.TAX_OFFICE_NOTIFICATION_INVALID,
      message: 'Die Mitteilung ist noch nicht vollständig.',
      params: {
        pluginCode: e.code,
        issues: (e.details?.issues as unknown[]) ?? [],
      },
    });
  }
}
