import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';

import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import { DeploymentService } from '../../common/services/deployment.service';
import {
  activeOrganizationDiscount,
  addCalendarMonths,
  improvesDiscount,
  organizationToday,
} from '../../common/utils/organization-discount';
import {
  Event,
  Organization,
  PromoCampaign,
  PromoPendingCode,
  PromoRedemption,
  UserOrganization,
} from '../../database/entities';
import {
  AdminAction,
  AdminAuditLog,
  SYSTEM_AUDIT_IP,
} from '../../database/entities/admin-audit-log.entity';
import { EVENT_PAID_BILLING_STATUSES } from '../../database/entities/event.entity';
import { OrganizationRole } from '../../database/entities/user-organization.entity';
import { normalizePromoCode } from './promo-code';

/** Warum eine Organisation nicht einloesen kann. */
export type PromoRefusal =
  | 'unavailable'
  | 'already_redeemed'
  | 'new_customers_only'
  | 'better_discount';

export type PromoOutcome =
  | { status: 'redeemed'; redemption: PromoRedemption }
  | { status: PromoRefusal };

export interface PromoOffer {
  available: boolean;
  offer: {
    partnerName: string;
    percent: number;
    durationMonths: number;
    redeemableUntil: string | null;
    newCustomersOnly: boolean;
    pricePerDay: number;
    discountedPricePerDay: number;
    /** Monatsdeckel ohne und mit Nachlass; `null` = kein Deckel. */
    monthlyCap: number | null;
    discountedMonthlyCap: number | null;
    currency: 'EUR';
  } | null;
}

export interface PromoOrganization {
  id: string;
  name: string;
  status: 'eligible' | PromoRefusal;
}

export interface PromoClient {
  ip?: string;
  userAgent?: string;
}

const REFUSALS: Record<PromoRefusal, { reason: string; message: string }> = {
  unavailable: {
    reason: ErrorReasons.PROMO_UNAVAILABLE,
    message: 'Diese Aktion ist nicht verfügbar.',
  },
  already_redeemed: {
    reason: ErrorReasons.PROMO_ALREADY_REDEEMED,
    message: 'Deine Organisation hat schon eine Aktion eingelöst.',
  },
  new_customers_only: {
    reason: ErrorReasons.PROMO_NEW_CUSTOMERS_ONLY,
    message:
      'Diese Aktion gilt nur für Organisationen, die noch keine Veranstaltung bezahlt haben.',
  },
  better_discount: {
    reason: ErrorReasons.PROMO_BETTER_DISCOUNT,
    message:
      'Deine Organisation hat schon einen Nachlass, der höher ist oder länger gilt. Er bleibt unverändert.',
  },
};

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Aktionen einloesen: von Hand auf der Aktionsseite oder mit dem bei der
 * Registrierung mitgegebenen Code. Der Nachlass landet in
 * `discountPercent`/`discountValidUntil` der Organisation; die
 * Preisberechnung kennt keine Aktionen.
 */
@Injectable()
export class PromoCampaignsService {
  private readonly logger = new Logger(PromoCampaignsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly deployment: DeploymentService,
  ) {}

  /**
   * Angebot zum Code. Unbekannt, abgelaufen, ausgeschoepft und abgeschaltet
   * sind von aussen nicht zu unterscheiden.
   */
  async offer(code: string): Promise<PromoOffer> {
    const campaign = await this.findAvailable(this.dataSource.manager, code);
    if (!campaign) return { available: false, offer: null };
    const pricePerDay = this.config.get<number>('billing.eventPriceEur', 25);
    const cap = this.config.get<number>('billing.monthlyCapEur', 0);
    const discounted = (value: number) =>
      round2(value * (1 - campaign.percent / 100));
    return {
      available: true,
      offer: {
        partnerName: campaign.partnerName,
        percent: campaign.percent,
        durationMonths: campaign.durationMonths,
        redeemableUntil: campaign.redeemableUntil,
        newCustomersOnly: campaign.newCustomersOnly,
        pricePerDay,
        discountedPricePerDay: discounted(pricePerDay),
        monthlyCap: cap > 0 ? cap : null,
        discountedMonthlyCap: cap > 0 ? discounted(cap) : null,
        currency: 'EUR',
      },
    };
  }

  /** Organisationen, die der Benutzer verwaltet, mit ihrer Moeglichkeit. */
  async organizationsFor(
    code: string,
    userId: string,
  ): Promise<PromoOrganization[]> {
    const { manager } = this.dataSource;
    const campaign = await this.findAvailable(manager, code);
    if (!campaign) return [];
    const memberships = await manager.find(UserOrganization, {
      where: { userId, role: OrganizationRole.ADMIN },
      relations: ['organization'],
    });
    const result: PromoOrganization[] = [];
    for (const { organization } of memberships) {
      if (!organization) continue;
      const refusal = await this.refusalFor(manager, campaign, organization);
      result.push({
        id: organization.id,
        name: organization.name,
        status: refusal ?? 'eligible',
      });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  /** Einloesen auf der Aktionsseite, nur fuer Admins der Organisation. */
  async redeem(
    organizationId: string,
    code: string,
    userId: string,
    client?: PromoClient,
  ): Promise<{ percent: number; validUntil: string }> {
    const membership = await this.dataSource.manager.findOne(UserOrganization, {
      where: { organizationId, userId, role: OrganizationRole.ADMIN },
      relations: ['organization'],
    });
    if (!membership?.organization) {
      throw new ForbiddenException({
        code: ErrorCodes.FORBIDDEN,
        reason: ErrorReasons.INSUFFICIENT_PERMISSIONS,
        message: 'Nur Admins der Organisation können eine Aktion einlösen.',
      });
    }
    const normalized = normalizePromoCode(code);
    const campaign = normalized
      ? await this.dataSource.manager.findOne(PromoCampaign, {
          where: { code: normalized },
        })
      : null;
    const outcome: PromoOutcome = campaign
      ? await this.grant(campaign.id, organizationId, userId, client)
      : { status: 'unavailable' };
    if (outcome.status !== 'redeemed') {
      const refusal = REFUSALS[outcome.status];
      throw outcome.status === 'unavailable'
        ? new BadRequestException({
            code: ErrorCodes.VALIDATION_ERROR,
            reason: refusal.reason,
            message: refusal.message,
          })
        : new ConflictException({
            code: ErrorCodes.CONFLICT,
            reason: refusal.reason,
            message: refusal.message,
          });
    }
    const { percent, validUntil } = outcome.redemption;
    return { percent, validUntil };
  }

  /**
   * Code zur Registrierung merken. Wirft nie: ein unbrauchbarer Code darf
   * die Registrierung nicht aufhalten.
   */
  async remember(
    code: string | undefined,
    userId: string,
    organizationId: string | null,
  ): Promise<void> {
    if (!code || this.deployment.isSelfHosted) return;
    try {
      const { manager } = this.dataSource;
      const campaign = await this.findAvailable(manager, code);
      if (!campaign) return;
      await manager
        .createQueryBuilder()
        .insert()
        .into(PromoPendingCode)
        .values({ userId, campaignId: campaign.id, organizationId })
        .orIgnore()
        .execute();
    } catch (error) {
      this.logger.error(
        `Promo code of user ${userId} not stored: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Gemerkten Code einloesen. Ohne `createdOrganizationId` nach bestaetigter
   * Adresse, fuer die bei der Registrierung angelegte Organisation; mit
   * gleich nach dem Anlegen der ersten Organisation. Wirft nie; bei einem
   * technischen Fehler bleibt der Code fuer den naechsten Versuch stehen.
   */
  async redeemPending(
    userId: string,
    createdOrganizationId?: string,
  ): Promise<PromoRedemption | null> {
    if (this.deployment.isSelfHosted) return null;
    try {
      const { manager } = this.dataSource;
      const pending = await manager.findOne(PromoPendingCode, {
        where: { userId },
      });
      if (!pending) return null;
      if (createdOrganizationId && pending.organizationId) return null;
      const organizationId = pending.organizationId ?? createdOrganizationId;
      if (!organizationId) return null;

      const outcome = await this.grant(
        pending.campaignId,
        organizationId,
        userId,
      );
      await manager.delete(PromoPendingCode, { userId });
      if (outcome.status === 'redeemed') return outcome.redemption;
      this.logger.log(
        `Promo code of user ${userId} not redeemed: ${outcome.status}`,
      );
    } catch (error) {
      this.logger.error(
        `Pending promo code of user ${userId} failed: ${(error as Error).message}`,
      );
    }
    return null;
  }

  /**
   * Prueft und gewaehrt in einer Transaktion. Die Sperre auf der Aktion
   * reiht parallele Einloesungen auf (Hoechstzahl), die auf der
   * Organisation schuetzt ihren Nachlass; der eindeutige Index auf der
   * Organisation sichert zusaetzlich ab.
   */
  private grant(
    campaignId: string,
    organizationId: string,
    userId: string,
    client?: PromoClient,
  ): Promise<PromoOutcome> {
    return this.dataSource.transaction(async (manager) => {
      const campaign = await manager.findOne(PromoCampaign, {
        where: { id: campaignId },
        lock: { mode: 'pessimistic_write' },
      });
      const organization = await manager.findOne(Organization, {
        where: { id: organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!campaign || !organization) return { status: 'unavailable' };

      // Doppelklick oder erneuter Versuch: dieselbe Einloesung noch einmal.
      const earlier = await manager.findOne(PromoRedemption, {
        where: { organizationId },
      });
      if (earlier?.campaignId === campaignId && !earlier.revokedAt) {
        return { status: 'redeemed', redemption: earlier };
      }
      if (!(await this.isAvailable(manager, campaign))) {
        return { status: 'unavailable' };
      }
      const refusal = await this.refusalFor(manager, campaign, organization);
      if (refusal) return { status: refusal };

      const validUntil = this.validUntilFor(campaign, organization);
      const redemption = await manager.save(
        manager.create(PromoRedemption, {
          campaignId,
          organizationId,
          userId,
          percent: campaign.percent,
          validUntil,
          revokedAt: null,
        }),
      );
      const before = {
        discountPercent: organization.discountPercent,
        discountValidUntil: organization.discountValidUntil,
      };
      const after = {
        discountPercent: campaign.percent,
        discountValidUntil: validUntil as unknown as Date,
      };
      await manager.update(Organization, organizationId, after);
      await manager.insert(AdminAuditLog, {
        adminUserId: userId,
        organizationId,
        action: AdminAction.PROMO_CAMPAIGN_REDEEMED,
        resourceType: 'promo_campaign',
        resourceId: campaignId,
        details: { campaign: campaign.name, before, after } as object,
        ipAddress: (client?.ip || SYSTEM_AUDIT_IP).slice(0, 45),
        userAgent: client?.userAgent?.slice(0, 500) ?? null,
      });
      return { status: 'redeemed', redemption };
    });
  }

  private validUntilFor(
    campaign: PromoCampaign,
    organization: Organization,
  ): string {
    return addCalendarMonths(
      organizationToday(organization.settings),
      campaign.durationMonths,
    );
  }

  /** Gruende bei der Organisation selbst; die Aktion ist schon geprueft. */
  private async refusalFor(
    manager: EntityManager,
    campaign: PromoCampaign,
    organization: Organization,
  ): Promise<Exclude<PromoRefusal, 'unavailable'> | null> {
    const organizationId = organization.id;
    if (await manager.existsBy(PromoRedemption, { organizationId })) {
      return 'already_redeemed';
    }
    if (campaign.newCustomersOnly) {
      // Auch geloeschte Veranstaltungen, wie beim Erstveranstalter-Nachlass.
      const paid = await manager
        .createQueryBuilder(Event, 'event')
        .withDeleted()
        .where('event.organizationId = :organizationId', { organizationId })
        .andWhere('event.billingStatus IN (:...statuses)', {
          statuses: [...EVENT_PAID_BILLING_STATUSES],
        })
        .getExists();
      if (paid) return 'new_customers_only';
    }
    const improves = improvesDiscount(
      activeOrganizationDiscount(organization),
      {
        percent: campaign.percent,
        validUntil: this.validUntilFor(campaign, organization),
      },
    );
    return improves ? null : 'better_discount';
  }

  private async findAvailable(
    manager: EntityManager,
    code: string,
  ): Promise<PromoCampaign | null> {
    const normalized = normalizePromoCode(code);
    if (!normalized) return null;
    const campaign = await manager.findOne(PromoCampaign, {
      where: { code: normalized },
    });
    if (!campaign || !(await this.isAvailable(manager, campaign))) return null;
    return campaign;
  }

  private async isAvailable(
    manager: EntityManager,
    campaign: PromoCampaign,
  ): Promise<boolean> {
    if (!campaign.isActive) return false;
    if (
      campaign.redeemableUntil &&
      campaign.redeemableUntil < organizationToday(null)
    ) {
      return false;
    }
    if (campaign.maxRedemptions === null) return true;
    const used = await manager.countBy(PromoRedemption, {
      campaignId: campaign.id,
    });
    return used < campaign.maxRedemptions;
  }
}
