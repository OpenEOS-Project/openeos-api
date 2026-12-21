import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import type { Writable } from 'stream';
import { Not, Repository } from 'typeorm';

import { appVersion } from '../../common/constants/app-version';
import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import { DeploymentService } from '../../common/services/deployment.service';
import {
  isCashAllowed,
  operatingModeView,
} from '../../common/utils/operating-mode.util';
import {
  Device,
  Organization,
  OrganizationRole,
  User,
  UserOrganization,
} from '../../database/entities';
import { AdminAction } from '../../database/entities/admin-audit-log.entity';
import {
  DeviceStatus,
  DeviceType,
} from '../../database/entities/device.entity';
import { PfandType } from '../../database/entities/pfand-type.entity';
import { TokenType } from '../../database/entities/token-type.entity';
import { TseUnit } from '../../database/entities/tse-unit.entity';
import { Waiter } from '../../database/entities/waiter.entity';
import { ArchiveService } from '../archive/archive.service';
import { CashPointClosingService } from '../dsfinvk/cash-point-closing.service';
import { businessDayRange, isBusinessDate } from '../dsfinvk/dsfinvk-master';
import {
  LegalElsterService,
  SOFTWARE_NAME,
} from '../legal/legal-elster.service';
import { operatorFromEnv } from '../organizations/operating-mode/operating-mode-certificate';
import { OperatingModeService } from '../organizations/operating-mode/operating-mode.service';
import { TaxOfficeNotificationsService } from '../tax-office-notifications/tax-office-notifications.service';
import { TseExportService } from '../tse/tse-export.service';
import { TseOutageService } from '../tse/tse-outage.service';
import { clientIdForOrganization } from '../tse/tse-process-data';
import type { RequestMeta } from '../tse/tse-unit.service';
import { TseUnitService } from '../tse/tse-unit.service';
import {
  berlinDay,
  defaultPeriod,
  yearChunks,
  displayCertificationId,
  establishmentPeriod,
  summarizeOutages,
  toCsv,
  tseCertificateFacts,
  type NachschauOverview,
  type NachschauTse,
} from './nachschau-overview';
import {
  buildVerfahrensdokumentation,
  notificationKindLabel,
  notificationStatusLabel,
  type VdDevice,
} from './verfahrensdokumentation';
import { renderVerfahrensdokumentationPdf } from './verfahrensdokumentation-pdf';
import { ZipStreamWriter } from './zip-stream';
import { modeShortLabel } from '../organizations/operating-mode/operating-mode-certificate';

/** Laengster Zeitraum einer Mappe (Tage) — zehn Jahre Aufbewahrung. */
export const MAPPE_MAX_DAYS = 3700;

const TSE_MODEL = 'Cloud-TSE';

function deviceRole(device: Device): string {
  const s = device.settings ?? {};
  switch (device.type) {
    case DeviceType.POS: {
      const parts = [
        s.serviceMode === 'table'
          ? 'Kasse im Tischbetrieb'
          : 'Kasse an der Theke',
      ];
      if (s.waiterMode === 'shared') parts.push('gemeinsame Kasse mit PIN');
      if (s.waiterMode === 'personal') parts.push('feste Bedienung');
      return parts.join(', ');
    }
    case DeviceType.DISPLAY:
      return s.displayMode === 'customer'
        ? 'Kundenanzeige (keine Eingabe)'
        : 'Küchen-/Stationsanzeige (ohne Zahlung)';
    case DeviceType.ADMIN:
      return 'Verwaltung';
    case DeviceType.PRINTER_AGENT:
      return 'Druck-Agent (keine Eingabe)';
    default:
      return String(device.type);
  }
}

export interface MappeResult {
  filename: string;
  /** Schreibt das ZIP in `out` (beendet `out` nicht). */
  write: (out: Writable) => Promise<{ files: string[]; bytes: number }>;
}

/**
 * Nachschau-Mappe (Kassen-Nachschau, § 146b AO): Uebersicht fuer die
 * Seite „Cloud-TSE“, Verfahrensdokumentation als PDF und alles zusammen
 * als ZIP fuer einen Zeitraum. Nur Admins der Organisation (wie die
 * TSE-Exporte).
 */
@Injectable()
export class NachschauService {
  private readonly logger = new Logger(NachschauService.name);

  constructor(
    @InjectRepository(TseUnit)
    private readonly tseUnits: Repository<TseUnit>,
    @InjectRepository(Device)
    private readonly devices: Repository<Device>,
    @InjectRepository(PfandType)
    private readonly pfandTypes: Repository<PfandType>,
    @InjectRepository(TokenType)
    private readonly tokenTypes: Repository<TokenType>,
    @InjectRepository(Waiter)
    private readonly waiters: Repository<Waiter>,
    @InjectRepository(UserOrganization)
    private readonly memberships: Repository<UserOrganization>,
    private readonly units: TseUnitService,
    private readonly exports: TseExportService,
    private readonly outages: TseOutageService,
    private readonly closings: CashPointClosingService,
    private readonly elster: LegalElsterService,
    private readonly notifications: TaxOfficeNotificationsService,
    private readonly operatingMode: OperatingModeService,
    private readonly config: ConfigService,
    private readonly deployment: DeploymentService,
    @Optional() private readonly archive?: ArchiveService,
  ) {}

  /**
   * Anbieter fuer Texte: im gehosteten Dienst der Betreiber von OpenEOS;
   * in einer eigenen Installation ohne `OPERATOR_NAME` der Verein selbst.
   */
  private operator(): string {
    if (
      this.deployment.isSelfHosted &&
      !this.config.get<string>('OPERATOR_NAME')?.trim()
    ) {
      return 'eigene Installation (Selbstbetrieb)';
    }
    return operatorFromEnv((key) => this.config.get<string>(key)).name;
  }

  // ------------------------------------------------------------ Uebersicht

  async overview(
    organizationId: string,
    user: User,
    now = new Date(),
  ): Promise<NachschauOverview> {
    const organization = await this.units.assertAdmin(organizationId, user);
    return this.collect(organization, user, now);
  }

  private async collect(
    organization: Organization,
    user: User,
    now: Date,
  ): Promise<NachschauOverview> {
    const organizationId = organization.id;
    const [
      units,
      elster,
      rows,
      history,
      outageRows,
      admins,
      eventHistory,
      eventModes,
    ] = await Promise.all([
      this.tseUnits.find({
        where: { organizationId, state: Not('failed') },
        order: { createdAt: 'ASC' },
      }),
      this.elster.elster(organizationId, user),
      this.notifications.listForOrganization(organizationId),
      this.operatingMode.history(organizationId),
      this.outages.list(organizationId, 1000),
      this.memberships.find({
        where: { organizationId, role: OrganizationRole.ADMIN },
        relations: { user: true },
        order: { createdAt: 'ASC' },
        take: 10,
      }),
      this.operatingMode.eventHistory(organizationId),
      this.operatingMode.eventModes(organization, now),
    ]);

    const tse: NachschauTse[] = units.map((u) => {
      const facts = tseCertificateFacts(u.certificate);
      return {
        serialNumber: u.serialNumber,
        manufacturer: facts.manufacturer,
        model: TSE_MODEL,
        certificationId: displayCertificationId(
          u.certificationId,
          facts.certificationId,
        ),
        certificateExpiresAt: u.certificateExpiresAt?.toISOString() ?? null,
        state: u.state,
        activatedAt: u.activatedAt?.toISOString() ?? null,
        deactivatedAt: u.deactivatedAt?.toISOString() ?? null,
      };
    });
    const activated = units.filter((u) => u.activatedAt);
    const current =
      [...tse].reverse().find((u) => u.state === 'active') ??
      [...tse].reverse().find((u) => !!u.activatedAt) ??
      null;
    const firstActivated = activated[0]?.activatedAt ?? null;
    const lastActivity = activated.length
      ? activated.some((u) => !u.deactivatedAt)
        ? now
        : activated
            .map((u) => u.deactivatedAt as Date)
            .reduce((a, b) => (a > b ? a : b))
      : null;
    const serialOf = new Map(units.map((u) => [u.id, u.serialNumber]));
    const settings = (organization.settings ?? {}) as unknown as {
      contact?: { email?: string; phone?: string };
    };
    const outageSummary = summarizeOutages(outageRows, now);

    return {
      hasTse: activated.length > 0,
      generatedAt: now.toISOString(),
      organization: {
        name: organization.name,
        legalName: elster.location.name,
        addressLines: [
          elster.location.street,
          [elster.location.zip, elster.location.city].filter(Boolean).join(' '),
        ].filter(Boolean),
        taxNumber: elster.taxNumber,
        vatId: elster.vatId,
        wIdNr: elster.wIdNr,
        country: organization.country ?? null,
      },
      register: {
        clientId: clientIdForOrganization(organizationId),
        software: SOFTWARE_NAME,
        version: appVersion(),
        operator: this.operator(),
      },
      tse: {
        current,
        units: tse,
        firstActivatedAt: firstActivated?.toISOString() ?? null,
      },
      establishments: elster.establishments
        .filter((e) => e.events.length > 0 || e.kind === 'organization')
        .map((e) => {
          const period = establishmentPeriod(e.events);
          return {
            kind: e.kind,
            name: e.name,
            address: [e.street, [e.zip, e.city].filter(Boolean).join(' ')]
              .filter(Boolean)
              .join(', '),
            from: period.from,
            to: period.to,
            events: e.events.map((ev) => ({
              name: ev.name,
              startDate: ev.startDate,
              endDate: ev.endDate,
            })),
          };
        }),
      taxOffice: {
        mode: this.notifications.enabled ? 'automatic' : 'manual',
        mandate: elster.mandate.status,
        notifications: rows.map((r) => {
          const view = this.notifications.view(r);
          return {
            id: view.id,
            kind: view.kind,
            status: view.status,
            establishmentAddress: view.establishmentAddress,
            dueAt: view.dueAt,
            submittedAt: view.submittedAt,
            transferTicket: view.providerReference,
            testMode: view.testMode,
            receiptAvailable: view.receiptAvailable,
          };
        }),
      },
      operatingMode: {
        mode: operatingModeView(organization).operatingMode,
        since: organization.operatingModeSince
          ? new Date(organization.operatingModeSince).toISOString()
          : null,
        history: [
          ...history.map((h) => ({
            at: new Date(h.createdAt).toISOString(),
            fromMode: h.fromMode,
            toMode: h.toMode,
            bySupport: h.bySupport,
            eventName: null,
          })),
          ...eventHistory.map((h) => ({
            at: new Date(h.createdAt).toISOString(),
            fromMode: h.fromMode,
            toMode: h.toMode,
            bySupport: false,
            eventName: h.eventName,
          })),
        ].sort((a, b) => a.at.localeCompare(b.at)),
        events: eventModes
          .filter((e) => !e.isDemo && !e.deleted)
          .map((e) => ({
            id: e.id,
            name: e.name,
            startDate: e.startDate?.toISOString() ?? null,
            endDate: e.endDate?.toISOString() ?? null,
            mode: e.mode,
            since: e.since ? new Date(e.since).toISOString() : null,
          })),
      },
      outages: {
        ...outageSummary,
        recent: outageRows.slice(0, 5).map((o) => ({
          startedAt: o.startedAt.toISOString(),
          endedAt: o.endedAt?.toISOString() ?? null,
          reason: o.reason,
          failedCount: o.failedCount,
          serialNumber: serialOf.get(o.tseUnitId) ?? null,
        })),
      },
      contact: {
        email: settings.contact?.email?.trim() || null,
        phone: settings.contact?.phone?.trim() || null,
        admins: admins
          .filter((m) => m.user)
          .map((m) => ({
            name: `${m.user.firstName ?? ''} ${m.user.lastName ?? ''}`.trim(),
            email: m.user.email,
          })),
      },
      certificateAvailable:
        await this.operatingMode.certificateAvailableFor(organization),
      defaultPeriod: defaultPeriod(firstActivated, lastActivity, now),
    };
  }

  // ---------------------------------------------- Verfahrensdokumentation

  async verfahrensdokumentation(
    organizationId: string,
    user: User,
    meta: RequestMeta,
    now = new Date(),
  ): Promise<{ data: Buffer; filename: string }> {
    const organization = await this.units.assertAdmin(organizationId, user);
    const overview = await this.collect(organization, user, now);
    const data = await this.renderVd(organization, overview, now);
    await this.units.audit(
      AdminAction.VERFAHRENSDOKUMENTATION_EXPORTED,
      organizationId,
      null,
      {
        userId: user.id,
        meta,
        details: { sha256: createHash('sha256').update(data).digest('hex') },
      },
    );
    return { data, filename: this.vdFilename(organization, now) };
  }

  private vdFilename(organization: Organization, now: Date) {
    return `Verfahrensdokumentation_${organization.slug || organization.id}_${berlinDay(now)}.pdf`;
  }

  private async renderVd(
    organization: Organization,
    overview: NachschauOverview,
    now: Date,
  ): Promise<Buffer> {
    const organizationId = organization.id;
    const [devices, pfand, tokens, waiters] = await Promise.all([
      this.devices.find({
        where: {
          organizationId,
          status: DeviceStatus.VERIFIED,
          isActive: true,
        },
        order: { name: 'ASC' },
        take: 200,
      }),
      this.pfandTypes.find({
        where: { organizationId },
        order: { sortOrder: 'ASC', name: 'ASC' },
      }),
      this.tokenTypes.find({
        where: { organizationId },
        order: { sortOrder: 'ASC', name: 'ASC' },
      }),
      this.waiters.find({
        where: { organizationId, isActive: true },
        select: { id: true, name: true, isEmployee: true },
        take: 1000,
      }),
    ]);
    const settings = organization.settings;
    const content = buildVerfahrensdokumentation({
      overview,
      generatedAt: now,
      dataAsOf: now,
      timeZone: settings?.timezone || 'Europe/Berlin',
      operator: this.operator(),
      vatExempt: settings?.vatExempt === true,
      // Bargeld in der Vorgabe oder in einer der Veranstaltungen?
      cashAllowed: [
        overview.operatingMode.mode,
        ...overview.operatingMode.events.map((e) => e.mode),
      ].some((operatingMode) =>
        isCashAllowed({ ...organization, operatingMode }),
      ),
      devices: devices.map(
        (d): VdDevice => ({ name: d.name, type: d.type, role: deviceRole(d) }),
      ),
      pfand: {
        types: pfand.map((t) => ({
          name: t.name,
          amount: Number(t.amount),
          vatRate: Number(t.vatRate),
          isActive: t.isActive,
        })),
        // Standard ohne Einstellung: Theke ja, Tisch nein.
        tableService: settings?.pfand?.tableService ?? false,
        counterPickup: settings?.pfand?.counterPickup ?? true,
      },
      waiters: {
        active: waiters.length,
        employees: waiters.filter((w) => w.isEmployee).map((w) => w.name),
        selfSettlement: settings?.waiters?.selfSettlement === true,
      },
      tokens: tokens.map((t) => ({
        name: t.name,
        value: Number(t.value),
        kind: t.kind,
        vatRate: t.vatRate === null ? null : Number(t.vatRate),
        buybackAllowed: t.buybackAllowed,
        isActive: t.isActive,
      })),
      receiptPrinting: settings?.orderFlow?.receiptPrinting
        ? {
            enabled: settings.orderFlow.receiptPrinting.enabled,
            trigger: settings.orderFlow.receiptPrinting.trigger,
          }
        : null,
      onlineOrdering: settings?.onlineOrdering?.enabled === true,
      events: overview.establishments
        .flatMap((e) => e.events)
        .sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''))
        .map((e) => e.name)
        .filter((n, i, all) => all.indexOf(n) === i),
      archive: this.archive?.enabled === true,
    });
    return renderVerfahrensdokumentationPdf(content);
  }

  // -------------------------------------------------------------- ZIP

  /**
   * Bereitet die Mappe vor (Rechte, Zeitraum, Uebersicht) und liefert eine
   * Funktion, die das ZIP Datei fuer Datei schreibt. Fehler vor dem
   * Schreiben kommen als normale HTTP-Fehler; was danach fehlt (etwa ein
   * TSE-Export nicht lesbar), steht im README statt die Mappe abzubrechen.
   */
  async mappe(
    organizationId: string,
    user: User,
    query: { from?: string; to?: string },
    meta: RequestMeta,
    now = new Date(),
  ): Promise<MappeResult> {
    const organization = await this.units.assertAdmin(organizationId, user);
    const overview = await this.collect(organization, user, now);
    const from = query.from ?? overview.defaultPeriod.from;
    const to = query.to ?? overview.defaultPeriod.to;
    if (
      !isBusinessDate(from) ||
      !isBusinessDate(to) ||
      from > to ||
      (Date.parse(to) - Date.parse(from)) / 86_400_000 > MAPPE_MAX_DAYS
    ) {
      throw new BadRequestException({
        code: ErrorCodes.VALIDATION_ERROR,
        reason: ErrorReasons.NACHSCHAU_RANGE_INVALID,
        message:
          'Ungültiger Zeitraum: „von“ muss vor „bis“ liegen, höchstens zehn Jahre',
        params: { from, to },
      });
    }
    const slug = organization.slug || organization.id.slice(0, 8);
    const filename = `Nachschau-Mappe_${slug}_${from}_${to}.zip`;
    const tz = organization.settings?.timezone || 'Europe/Berlin';

    const write = async (out: Writable) => {
      const zip = new ZipStreamWriter(out, now);
      const notes: string[] = [];
      const sums: string[] = [];
      const add = async (
        name: string,
        data: Buffer,
        compress = true,
      ): Promise<void> => {
        await zip.add(name, data, { compress });
        sums.push(
          `${createHash('sha256').update(data).digest('hex')}  ${name}`,
        );
      };
      let status: 'complete' | 'aborted' = 'aborted';
      try {
        // 1. Verfahrensdokumentation
        await add(
          `01_Verfahrensdokumentation_${slug}.pdf`,
          await this.renderVd(organization, overview, now),
        );

        // 2. Herstellerbescheinigung (nur solange kein Bargeld moeglich ist)
        if (overview.certificateAvailable) {
          try {
            const cert = await this.operatingMode.certificatePdf(
              organizationId,
              user,
            );
            await add(`02_Herstellerbescheinigung_${slug}.pdf`, cert.pdf);
          } catch (error) {
            notes.push(
              `Herstellerbescheinigung nicht enthalten: ${(error as Error).message}`,
            );
          }
        } else {
          notes.push(
            'Herstellerbescheinigung nicht enthalten: Sie gibt es nur, solange OpenEOS für die Organisation kein Bargeld erfassen kann (keine aktive Cloud-TSE bzw. Vorgabe und alle Veranstaltungen in einer Betriebsart ohne Bargeld).',
          );
        }

        // 3. DSFinV-K: ein Export je Kalenderjahr (ein Export umfasst
        // hoechstens ein Jahr), nacheinander.
        let dsfinvkFiles = 0;
        for (const chunk of yearChunks(from, to)) {
          try {
            const dsfinvk = await this.closings.exportZip(
              organizationId,
              user,
              chunk,
              meta,
            );
            await add(`03_DSFinV-K/${dsfinvk.filename}`, dsfinvk.data, false);
            dsfinvkFiles += 1;
          } catch (error) {
            const code = (
              error as { getResponse?: () => { code?: string } }
            ).getResponse?.()?.code;
            if (code !== ErrorCodes.DSFINVK_NO_CLOSINGS) {
              notes.push(
                `DSFinV-K-Export ${chunk.from} bis ${chunk.to} nicht enthalten: ${(error as Error).message}`,
              );
            }
          }
        }
        if (dsfinvkFiles === 0) {
          notes.push(
            `DSFinV-K: Für ${from} bis ${to} gibt es keinen Kassenabschluss (keine Umsätze mit TSE oder der Tag ist noch nicht abgeschlossen – auf der Seite „Cloud-TSE“ unter Kassenabschlüsse „Jetzt abschließen“).`,
          );
        }

        // 4. TSE-Exporte (TAR, unveraendert), einzeln nacheinander
        const range = {
          from: businessDayRange(from).from,
          to: businessDayRange(to).to,
        };
        const rows = await this.exports.downloadedInRange(
          organizationId,
          range,
        );
        let tars = 0;
        for (const row of rows) {
          const file = await this.exports.readVerified(row);
          if (!file) {
            notes.push(
              `TSE-Export ${row.id} (${row.serialNumber.slice(0, 16)}…) nicht lesbar oder Prüfsumme falsch – bitte beim Support melden.`,
            );
            continue;
          }
          await add(`04_TSE-Export/${file.name}`, file.data);
          tars += 1;
        }
        if (tars === 0) {
          notes.push(
            `TSE-Export: Für ${from} bis ${to} liegt noch kein abgeholter TSE-Export vor. Auf der Seite „Cloud-TSE“ einen Export anstoßen und die Mappe danach erneut herunterladen.`,
          );
        }

        // 5. Uebertragungsprotokolle der Mitteilungen
        const submitted = (
          await this.notifications.listForOrganization(organizationId)
        ).filter((r) => r.receiptPath);
        for (const row of submitted) {
          try {
            const receipt = await this.notifications.receiptOf(row);
            await add(
              `05_Mitteilungen-Finanzamt/Uebertragungsprotokoll_${receipt.filename.replace(/^kassenmeldung-/, '')}`,
              receipt.data,
            );
          } catch {
            notes.push(
              `Übertragungsprotokoll ${row.providerReference ?? row.id} nicht lesbar.`,
            );
          }
        }
        await add(
          '05_Mitteilungen-Finanzamt/Mitteilungen.csv',
          toCsv(
            [
              'Art',
              'Status',
              'Betriebsstaette',
              'Frist',
              'Uebermittelt',
              'Transferticket',
              'Testuebermittlung',
            ],
            overview.taxOffice.notifications.map((n) => [
              notificationKindLabel(n.kind),
              notificationStatusLabel(n.status),
              n.establishmentAddress,
              n.dueAt ? berlinDay(new Date(n.dueAt)) : '',
              n.submittedAt ? n.submittedAt : '',
              n.transferTicket,
              n.testMode ? 'ja' : 'nein',
            ]),
          ),
        );

        // 6. Betriebsarten-Verlauf
        await add(
          '06_Betriebsarten-Verlauf.csv',
          toCsv(
            ['Zeitpunkt (UTC)', 'Von', 'Zu', 'Durch', 'Gilt für'],
            overview.operatingMode.history.map((h) => [
              h.at,
              h.fromMode ? modeShortLabel(h.fromMode) : 'angelegt',
              modeShortLabel(h.toMode),
              h.bySupport ? 'OpenEOS-Support' : 'Organisation',
              h.eventName
                ? `Veranstaltung ${h.eventName}`
                : 'Vorgabe der Organisation',
            ]),
          ),
        );
        await add(
          '06_Betriebsarten-Veranstaltungen.csv',
          toCsv(
            [
              'Veranstaltung',
              'Beginn (UTC)',
              'Ende (UTC)',
              'Betriebsart',
              'Seit (UTC)',
            ],
            overview.operatingMode.events.map((e) => [
              e.name,
              e.startDate ?? '',
              e.endDate ?? '',
              modeShortLabel(e.mode),
              e.since ?? '',
            ]),
          ),
        );

        // 7. Ausfallprotokoll (ganzer Verlauf, nicht nur der Zeitraum)
        const outageRows = await this.outages.list(organizationId, 10_000);
        const serialOf = new Map(
          (
            await this.tseUnits.find({
              where: { organizationId },
              select: { id: true, serialNumber: true },
            })
          ).map((u) => [u.id, u.serialNumber]),
        );
        await add(
          '07_Ausfallprotokoll.csv',
          toCsv(
            [
              'Beginn (UTC)',
              'Ende (UTC)',
              'Dauer (min)',
              'Grund',
              'Vorgaenge ohne Signatur',
              'TSE-Seriennummer',
            ],
            [...outageRows]
              .reverse()
              .map((o) => [
                o.startedAt.toISOString(),
                o.endedAt ? o.endedAt.toISOString() : 'andauernd',
                o.endedAt
                  ? Math.round(
                      (o.endedAt.getTime() - o.startedAt.getTime()) / 60_000,
                    )
                  : '',
                o.reason,
                o.failedCount,
                serialOf.get(o.tseUnitId) ?? '',
              ]),
          ),
        );

        // README zuletzt (mit allen Hinweisen), Pruefsummen ganz am Ende
        await add(
          '00_README.txt',
          Buffer.from(
            readme({
              overview,
              from,
              to,
              files: zip.entries.map((e) => e.name),
              notes,
              generatedAt: now,
              timeZone: tz,
              organization: organization.name,
            }).replace(/\n/g, '\r\n'),
            'utf8',
          ),
        );
        await zip.add(
          'SHA256SUMS.txt',
          Buffer.from(`${sums.join('\n')}\n`, 'utf8'),
        );
        await zip.finish();
        status = 'complete';
        return {
          files: zip.entries.map((e) => e.name),
          bytes: zip.bytesWritten,
        };
      } finally {
        await this.units.audit(
          AdminAction.NACHSCHAU_MAPPE_EXPORTED,
          organizationId,
          null,
          {
            userId: user.id,
            meta,
            details: {
              from,
              to,
              status,
              files: zip.entries.map((e) => e.name),
              bytes: zip.bytesWritten,
            },
          },
        );
        if (status !== 'complete') {
          this.logger.warn(
            `Nachschau-Mappe for org ${organizationId} aborted after ${zip.bytesWritten} bytes`,
          );
        }
      }
    };

    return { filename, write };
  }
}

function readme(input: {
  overview: NachschauOverview;
  from: string;
  to: string;
  files: string[];
  notes: string[];
  generatedAt: Date;
  timeZone: string;
  organization: string;
}): string {
  const o = input.overview;
  const fmt = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat('de-DE', {
          timeZone: input.timeZone,
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        }).format(new Date(iso))
      : '–';
  const stamp = new Intl.DateTimeFormat('de-DE', {
    timeZone: input.timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(input.generatedAt);
  const tse = o.tse.current;
  const lines = [
    'NACHSCHAU-MAPPE – Kassen-Nachschau (§ 146b AO)',
    '================================================',
    '',
    `Organisation:      ${o.organization.legalName || input.organization}`,
    `Anschrift:         ${o.organization.addressLines.join(', ') || '–'}`,
    `Steuernummer:      ${o.organization.taxNumber ?? '–'}`,
    ...(o.organization.vatId
      ? [`USt-IdNr.:         ${o.organization.vatId}`]
      : []),
    `Kassen-ID:         ${o.register.clientId} (Seriennummer der Kasse, DSFinV-K KASSE_SERIENNR, Client-ID der TSE)`,
    `Software:          ${o.register.software} ${o.register.version}, Anbieter ${o.register.operator}`,
    tse
      ? `TSE:               ${tse.manufacturer ?? '–'}, ${tse.model}, Seriennummer ${tse.serialNumber ?? '–'}, BSI ${tse.certificationId ?? '–'}, in Betrieb ${fmt(tse.activatedAt)}${tse.deactivatedAt ? ` bis ${fmt(tse.deactivatedAt)}` : ''}`
      : 'TSE:               –',
    `Zeitraum:          Geschäftstage ${input.from} bis ${input.to} (je 6:00 bis 6:00 Uhr)`,
    `Erstellt:          ${stamp} mit OpenEOS`,
    '',
    'INHALT',
    '------',
    '01_Verfahrensdokumentation_*.pdf  Vorlage der Verfahrensdokumentation, aus OpenEOS vorausgefüllt.',
    '                                   Vom Verein zu prüfen, zu ergänzen und zu unterschreiben.',
    '02_Herstellerbescheinigung_*.pdf   Nur für Zeiträume ohne aktive TSE (Bargeld technisch gesperrt).',
    '03_DSFinV-K/*.zip                  Export nach DSFinV-K 2.4 (CSV, index.xml, DTD) der Kassenabschlüsse',
    '                                   im Zeitraum – unverändert, wie in OpenEOS unter Cloud-TSE.',
    '04_TSE-Export/*.tar                TSE-Exporte nach BSI TR-03153 (TAR), unverändert, die den Zeitraum',
    '                                   berühren (auch Abschlussexporte außer Betrieb genommener TSEs).',
    '05_Mitteilungen-Finanzamt/         Übertragungsprotokolle (PDF) der Mitteilungen nach § 146a Abs. 4 AO',
    '                                   und eine Liste aller Mitteilungen mit Transferticket.',
    '06_Betriebsarten-Verlauf.csv       Jeder Wechsel der Betriebsart: Vorgabe der Organisation und',
    '                                   einzelne Veranstaltungen (Zeitpunkte in UTC).',
    '06_Betriebsarten-Veranstaltungen.csv  Betriebsart jeder Veranstaltung (Stand der Erstellung).',
    '07_Ausfallprotokoll.csv            Alle TSE-Ausfälle (AEAO zu § 146a Nr. 1.14), Zeitpunkte in UTC.',
    'SHA256SUMS.txt                     SHA-256-Prüfsummen aller Dateien dieser Mappe.',
    '',
    'CSV-Dateien: UTF-8, Trennzeichen Semikolon.',
    '',
    'DATEIEN IN DIESER MAPPE',
    '-----------------------',
    ...input.files.map((f) => `- ${f}`),
    '- 00_README.txt',
    '- SHA256SUMS.txt',
    '',
  ];
  if (input.notes.length) {
    lines.push('HINWEISE', '--------', ...input.notes.map((n) => `- ${n}`), '');
  }
  lines.push(
    'Keine Steuerberatung. Die Verfahrensdokumentation ist eine Vorlage; die',
    'steuerliche Beurteilung im Einzelfall obliegt dem Verein und dem Finanzamt.',
    '',
  );
  return lines.join('\n');
}
