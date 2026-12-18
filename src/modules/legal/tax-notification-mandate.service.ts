import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ErrorCodes } from '../../common/constants/error-codes';
import { DeploymentService } from '../../common/services/deployment.service';
import {
  Organization,
  OrganizationRole,
  TaxNotificationMandate,
  type TaxNotificationMandateContext,
  type User,
} from '../../database/entities';
import { OrganizationsService } from '../organizations/organizations.service';
import { isKassenmeldungAutomatic } from '../tax-office-notifications/kassenmeldung-availability';

/**
 * Wortlaut des Auftrags zur Uebermittlung der Mitteilung nach § 146a
 * Abs. 4 AO (Entscheidung 2026-11-30). Aendert sich der Text, neue
 * Fassung (Datum) — erteilte Auftraege behalten ihre Fassung.
 *
 * Fassung 2026-12-18: Beauftragt ist LUXCODE by Lukas Lukic-Spitznagel
 * (Betreiber von OpenEOS), vorher „OpenEOS“. Inhaltlich derselbe Auftrag: Erteilte Auftraege
 * frueherer Fassungen bleiben wirksam (`statusOf` prueft die Fassung
 * nicht), niemand muss neu bestaetigen; neue Erteilungen speichern die
 * neue Fassung.
 */
export const TAX_NOTIFICATION_MANDATE_VERSION = '2026-12-18';
export const TAX_NOTIFICATION_MANDATE_TEXT =
  'LUXCODE by Lukas Lukic-Spitznagel (Betreiber von OpenEOS) übermittelt die Mitteilung über elektronische Aufzeichnungssysteme (§ 146a Abs. 4 AO) in unserem Auftrag an das Finanzamt. Die Verantwortung für die Angaben bleibt beim Verein.';

/** `none` = nie erteilt, `granted` = erteilt, `revoked` = widerrufen. */
export type TaxNotificationMandateStatus = 'none' | 'granted' | 'revoked';

export interface TaxNotificationMandateEntry {
  action: TaxNotificationMandate['action'];
  version: string;
  text: string;
  context: TaxNotificationMandateContext;
  eventId: string | null;
  userEmail: string;
  at: string;
}

export interface TaxNotificationMandateView {
  status: TaxNotificationMandateStatus;
  /** Letzte Zeile (Erteilung oder Widerruf). */
  current: TaxNotificationMandateEntry | null;
  /** Aktuelle Fassung des Textes (zum Anzeigen und Bestaetigen). */
  version: string;
  text: string;
  history: TaxNotificationMandateEntry[];
  /**
   * Uebermittelt OpenEOS die Mitteilung auf diesem Server automatisch
   * (Kassenmeldungs-Plugin eingerichtet)? Sonst meldet der Verein selbst
   * in „Mein ELSTER“; ein erteilter Auftrag bleibt trotzdem gespeichert.
   */
  automatic: boolean;
}

export interface MandateClient {
  ip?: string;
  userAgent?: string;
}

function entryOf(row: TaxNotificationMandate): TaxNotificationMandateEntry {
  return {
    action: row.action,
    version: row.version,
    text: row.text,
    context: row.context,
    eventId: row.eventId,
    userEmail: row.userEmail,
    at: new Date(row.createdAt).toISOString(),
  };
}

/**
 * Auftrag zur Uebermittlung der Mitteilung (§ 146a Abs. 4 AO): erteilen
 * (beim Kauf mit Cloud-TSE oder in den Einstellungen) und widerrufen
 * (Einstellungen). Ohne erteilten Auftrag uebermittelt OpenEOS nichts —
 * dann meldet der Verein selbst.
 */
@Injectable()
export class TaxNotificationMandateService {
  private readonly logger = new Logger(TaxNotificationMandateService.name);

  constructor(
    @InjectRepository(TaxNotificationMandate)
    private readonly mandates: Repository<TaxNotificationMandate>,
    @InjectRepository(Organization)
    private readonly organizations: Repository<Organization>,
    private readonly organizationsService: OrganizationsService,
    /* Optional, damit Tests ohne Konfiguration auskommen (dann wie mit
       Plugin: der Auftrag wird verlangt). */
    @Optional()
    private readonly config?: ConfigService,
    // Optional fuer von Hand gebaute Tests (dann: gehostet).
    @Optional()
    private readonly deployment?: DeploymentService,
  ) {}

  /**
   * Automatische Kassenmeldung eingerichtet? Nur dann verlangt der Kauf
   * mit Cloud-TSE den Auftrag, und nur dann bieten Kauf und Einstellungen
   * ihn an.
   */
  get automatic(): boolean {
    if (!this.config) return true;
    return isKassenmeldungAutomatic((key) => this.config!.get<string>(key));
  }

  /** Aktueller Stand (ohne Rechtepruefung, fuer Kaufpruefung und ELSTER-Seite). */
  async statusOf(
    organizationId: string,
  ): Promise<TaxNotificationMandateStatus> {
    const latest = await this.mandates.findOne({
      where: { organizationId },
      order: { createdAt: 'DESC' },
    });
    return latest ? latest.action : 'none';
  }

  async view(organizationId: string): Promise<TaxNotificationMandateView> {
    const rows = await this.mandates.find({
      where: { organizationId },
      order: { createdAt: 'DESC' },
      take: 50,
    });
    const history = rows.map(entryOf);
    return {
      status: rows[0]?.action ?? 'none',
      current: history[0] ?? null,
      version: TAX_NOTIFICATION_MANDATE_VERSION,
      text: TAX_NOTIFICATION_MANDATE_TEXT,
      history,
      automatic: this.automatic,
    };
  }

  /** `GET /organizations/:id/tax-notification-mandate` (Admins). */
  async viewForUser(
    organizationId: string,
    user: User,
  ): Promise<TaxNotificationMandateView> {
    await this.organizationsService.checkRole(
      organizationId,
      user,
      OrganizationRole.ADMIN,
    );
    return this.view(organizationId);
  }

  /**
   * Erteilen oder widerrufen (Admins). Erteilen nur mit der aktuellen
   * Fassung (400 `TAX_NOTIFICATION_MANDATE_VERSION_OUTDATED`), damit der
   * gespeicherte Wortlaut dem angezeigten entspricht. Doppelte Erteilung
   * derselben Fassung legt keine neue Zeile an.
   */
  async record(
    organizationId: string,
    user: User,
    input: {
      grant: boolean;
      version?: string;
      context: TaxNotificationMandateContext;
      eventId?: string | null;
      client?: MandateClient;
    },
    options: { checkRole?: boolean } = {},
  ): Promise<TaxNotificationMandateView> {
    if (options.checkRole !== false) {
      await this.organizationsService.checkRole(
        organizationId,
        user,
        OrganizationRole.ADMIN,
      );
    }
    /* Der Auftrag geht an den Betreiber des gehosteten Angebots. Auf einer
       eigenen Installation uebermittelt niemand fuer den Verein — er meldet
       selbst in „Mein ELSTER“. Widerrufen (Altbestand) geht weiter. */
    if (input.grant && this.deployment?.isSelfHosted) {
      throw new ConflictException({
        code: ErrorCodes.KASSENMELDUNG_NOT_AVAILABLE,
        message:
          'Die automatische Kassenmeldung gibt es nur in der gehosteten Version. Melde deine Kassen selbst in „Mein ELSTER“.',
      });
    }
    if (input.grant && input.version !== TAX_NOTIFICATION_MANDATE_VERSION) {
      throw new BadRequestException({
        code: ErrorCodes.TAX_NOTIFICATION_MANDATE_VERSION_OUTDATED,
        message:
          'Der Text des Auftrags hat sich geändert – bitte lade die Seite neu und bestätige die aktuelle Fassung.',
        params: { version: TAX_NOTIFICATION_MANDATE_VERSION },
      });
    }
    const latest = await this.mandates.findOne({
      where: { organizationId },
      order: { createdAt: 'DESC' },
    });
    const action = input.grant ? 'granted' : 'revoked';
    const unchanged =
      latest?.action === action &&
      (!input.grant || latest.version === TAX_NOTIFICATION_MANDATE_VERSION);
    if (unchanged || (!input.grant && !latest)) {
      return this.view(organizationId);
    }
    const organization = await this.organizations.findOne({
      where: { id: organizationId },
      select: { id: true, name: true },
    });
    await this.mandates.save(
      this.mandates.create({
        organizationId,
        organizationName: organization?.name?.slice(0, 200) ?? null,
        action,
        version: input.grant
          ? TAX_NOTIFICATION_MANDATE_VERSION
          : (latest?.version ?? TAX_NOTIFICATION_MANDATE_VERSION),
        text: input.grant
          ? TAX_NOTIFICATION_MANDATE_TEXT
          : (latest?.text ?? TAX_NOTIFICATION_MANDATE_TEXT),
        context: input.context,
        eventId: input.eventId ?? null,
        userId: user.id,
        userEmail: user.email,
        ipAddress: input.client?.ip ? input.client.ip.slice(0, 45) : null,
        userAgent: input.client?.userAgent
          ? input.client.userAgent.slice(0, 500)
          : null,
      }),
    );
    this.logger.log(
      `Tax notification mandate ${action} for org ${organizationId} by ${user.id} (${input.context})`,
    );
    return this.view(organizationId);
  }
}
