import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';

import { appVersion } from '../../common/constants/app-version';
import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import {
  Event,
  Organization,
  OrganizationRole,
  type User,
} from '../../database/entities';
import { EVENT_UNLOCKED_BILLING_STATUSES } from '../../database/entities/event.entity';
import { DeploymentService } from '../../common/services/deployment.service';
import {
  GERMAN_STATES,
  normalizeWIdNr,
  parseGermanTaxNumber,
  type GermanState,
  type ParsedTaxNumber,
} from '../../common/utils/german-tax-number';
import { taxStateOf } from '../events/purchase-master-data';
import {
  groupEstablishments,
  type ElsterEstablishment,
} from './elster-establishments';
import {
  TaxNotificationMandateService,
  type TaxNotificationMandateEntry,
  type TaxNotificationMandateStatus,
} from './tax-notification-mandate.service';
import {
  EVENT_MODE_SELECT,
  eventOperatingMode,
  isEventOver,
} from '../../common/utils/event-operating-mode';
import { TseUnit } from '../../database/entities/tse-unit.entity';
import { taxMasterData } from '../dsfinvk/dsfinvk-master';
import { OrganizationsService } from '../organizations/organizations.service';
import { operatorFromEnv } from '../organizations/operating-mode/operating-mode-certificate';
import { clientIdForOrganization } from '../tse/tse-process-data';

export const SOFTWARE_NAME = 'OpenEOS';
export const REGISTER_KIND =
  'Computergestütztes Kassensystem (Cloud-Kasse im Browser bzw. in der App)';
export const TSE_KIND = 'Cloud-TSE';

export interface ElsterTseEntry {
  serialNumber: string | null;
  certificationId: string | null;
  certificateExpiresAt: string | null;
  productType: string;
  clientId: string;
  state: TseUnit['state'];
  activatedAt: string | null;
  deactivatedAt: string | null;
  kind: string;
}

export interface ElsterData {
  software: { name: string; manufacturer: string; version: string };
  register: { serialNumber: string; kind: string };
  location: {
    name: string;
    street: string;
    zip: string;
    city: string;
    complete: boolean;
  };
  taxNumber: string | null;
  /**
   * Steuernummer fuer ERiC (Entscheidung 2026-11-30): Bundesland, 13-
   * stelliges ELSTER-Format und Bundesfinanzamtsnummer, soweit bestimmbar;
   * `problem` wie `parseGermanTaxNumber` (`format`, `state_required`,
   * `state_mismatch`).
   */
  taxNumberDetails: {
    state: GermanState | null;
    stateName: string | null;
    elster: string | null;
    taxOffice: string | null;
    format: ParsedTaxNumber['format'];
    problem: ParsedTaxNumber['problem'];
  } | null;
  vatId: string | null;
  /** Wirtschafts-Identifikationsnummer (optional, § 139c AO). */
  wIdNr: string | null;
  /** Braucht die Organisation eine TSE (DE, „Alle Funktionen“) oder hat sie eine? */
  tseRequired: boolean;
  tse: ElsterTseEntry[];
  /**
   * Betriebsstaetten: Anschrift der Organisation und abweichende Festorte
   * bezahlter Veranstaltungen, je mit Veranstaltungen und TSEs.
   */
  establishments: ElsterEstablishment[];
  /** Auftrag zur Uebermittlung durch OpenEOS (§ 146a Abs. 4 AO). */
  mandate: {
    status: TaxNotificationMandateStatus;
    current: TaxNotificationMandateEntry | null;
    /** Automatische Kassenmeldung eingerichtet (sonst selbst melden). */
    automatic: boolean;
  };
  /**
   * Was fuer die Mitteilung noch fehlt: `legalName`, `street`, `zip`,
   * `city`, `taxNumber`, `taxState`, `transmissionMandate` (nur wenn nie
   * erteilt und die automatische Kassenmeldung eingerichtet ist; nach
   * Widerruf meldet der Verein selbst).
   */
  missing: string[];
}

const iso = (value: Date | null | undefined) =>
  value ? new Date(value).toISOString() : null;

/** Software und Kassen-Seriennummer — gleich fuer Seite und Buchungsmail. */
export function softwareFacts(
  get: (key: string) => string | undefined,
  organizationId: string,
) {
  return {
    software: {
      name: SOFTWARE_NAME,
      manufacturer: operatorFromEnv(get).name,
      version: appVersion(),
    },
    register: {
      serialNumber: clientIdForOrganization(organizationId),
      kind: REGISTER_KIND,
    },
  };
}

/**
 * Angaben fuer die Mitteilung nach § 146a Abs. 4 AO („Mein ELSTER“):
 * Software, Version, Seriennummer der Kasse (Client-ID `OEOS-…`), die
 * Betriebsstaette aus den Organisationsangaben und je TSE Seriennummer,
 * Zertifizierungs-ID, Zertifikat, Inbetriebnahme und Ausserbetriebnahme
 * (AGB Ziffern 4.6, 6.3 a, 15.7). Abgeloeste TSEs bleiben im Verlauf.
 */
@Injectable()
export class LegalElsterService {
  constructor(
    @InjectRepository(Organization)
    private readonly organizations: Repository<Organization>,
    @InjectRepository(TseUnit)
    private readonly tseUnits: Repository<TseUnit>,
    @InjectRepository(Event)
    private readonly events: Repository<Event>,
    private readonly organizationsService: OrganizationsService,
    private readonly configService: ConfigService,
    private readonly mandates: TaxNotificationMandateService,
    private readonly deployment: DeploymentService,
  ) {}

  /** Steht eine Veranstaltung in „Alle Funktionen“ an (oder laeuft)? */
  private async hasFullModeEvent(organization: Organization): Promise<boolean> {
    return (
      await this.events.find({
        where: { organizationId: organization.id, isDemo: false },
        select: {
          ...EVENT_MODE_SELECT,
          startDate: true,
          endDate: true,
          isPermanent: true,
        },
      })
    ).some(
      (e) => !isEventOver(e) && eventOperatingMode(organization, e) === 'full',
    );
  }

  async elster(organizationId: string, user: User): Promise<ElsterData> {
    await this.organizationsService.checkRole(
      organizationId,
      user,
      OrganizationRole.ADMIN,
    );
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
    const units = await this.tseUnits.find({
      where: { organizationId, state: Not('failed') },
      order: { createdAt: 'ASC' },
    });
    const master = taxMasterData(organization);
    const facts = softwareFacts(
      (key) => this.configService.get<string>(key),
      organizationId,
    );
    const german = (organization.country ?? 'DE').toUpperCase() === 'DE';
    const parsed = master.taxNumber
      ? parseGermanTaxNumber(
          master.taxNumber,
          taxStateOf(organization.settings),
        )
      : null;
    const rawWIdNr = (organization.settings as { wIdNr?: unknown } | null)
      ?.wIdNr;
    const wIdNr = normalizeWIdNr(typeof rawWIdNr === 'string' ? rawWIdNr : '');
    const mandate = await this.mandates.view(organizationId);
    const events = await this.events.find({
      where: {
        organizationId,
        startDate: Not(IsNull()),
        // Demo-Veranstaltungen sind keine Betriebsstaette (§ 146a Abs. 4 AO).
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
      order: { startDate: 'DESC' },
      take: 200,
    });
    const establishments = groupEstablishments(
      {
        name: master.legalName,
        street: master.street,
        zip: master.zip,
        city: master.city,
      },
      events.map((e) => ({
        id: e.id,
        name: e.name,
        startDate: e.startDate,
        endDate: e.endDate,
        venue: e.venue ?? null,
      })),
      units,
    );
    const missing: string[] = [];
    if (!master.legalName) missing.push('legalName');
    if (!master.street) missing.push('street');
    if (!master.zip) missing.push('zip');
    if (!master.city) missing.push('city');
    if (german) {
      if (!parsed || parsed.problem === 'format') missing.push('taxNumber');
      else if (parsed.problem) missing.push('taxState');
      // Nur mit automatischer Kassenmeldung — sonst meldet der Verein selbst.
      if (mandate.status === 'none' && mandate.automatic) {
        missing.push('transmissionMandate');
      }
    } else if (!master.taxNumber) {
      missing.push('taxNumber');
    }
    return {
      ...facts,
      location: {
        name: master.legalName,
        street: master.street,
        zip: master.zip,
        city: master.city,
        complete: !!(master.street && master.zip && master.city),
      },
      taxNumber: master.taxNumber || null,
      taxNumberDetails:
        parsed && german
          ? {
              state: parsed.state,
              stateName: parsed.state ? GERMAN_STATES[parsed.state] : null,
              elster: parsed.federal,
              taxOffice: parsed.taxOffice,
              format: parsed.format,
              problem: parsed.problem,
            }
          : null,
      vatId: master.vatId || null,
      wIdNr: wIdNr || null,
      establishments,
      mandate: {
        status: mandate.status,
        current: mandate.current,
        automatic: mandate.automatic,
      },
      missing,
      tseRequired:
        units.length > 0 ||
        ((organization.country ?? '').toUpperCase() === 'DE' &&
          (organization.operatingMode === 'full' ||
            (await this.hasFullModeEvent(organization)))),
      tse: units.map((unit) => ({
        serialNumber: unit.serialNumber,
        certificationId: unit.certificationId,
        certificateExpiresAt: iso(unit.certificateExpiresAt),
        productType: unit.productType,
        clientId: unit.clientId,
        state: unit.state,
        activatedAt: iso(unit.activatedAt),
        deactivatedAt: iso(unit.deactivatedAt),
        kind: TSE_KIND,
      })),
    };
  }
}
