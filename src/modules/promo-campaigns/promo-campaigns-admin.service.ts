import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import { organizationToday } from '../../common/utils/organization-discount';
import { PromoCampaign, PromoRedemption } from '../../database/entities';
import {
  AdminAction,
  AdminAuditLog,
  SYSTEM_AUDIT_IP,
} from '../../database/entities/admin-audit-log.entity';
import type { CreatePromoCampaignDto, UpdatePromoCampaignDto } from './dto';
import {
  duplicateReason,
  type ComparableOrganization,
  type DuplicateReason,
} from './duplicate-organizations';
import { generatePromoCode } from './promo-code';
import type { PromoClient } from './promo-campaigns.service';

export interface PromoCampaignView extends PromoCampaign {
  redemptions: number;
}

export interface PromoRedemptionView {
  id: string;
  createdAt: Date;
  percent: number;
  validUntil: string;
  status: 'active' | 'expired' | 'revoked';
  revokedAt: Date | null;
  organization: { id: string; name: string; deleted: boolean };
  /** Andere Organisationen, hinter denen vermutlich derselbe Verein steht. */
  possibleDuplicates: {
    id: string;
    name: string;
    reason: DuplicateReason;
    /** Hat selbst schon eine Aktion eingeloest. */
    redeemed: boolean;
  }[];
}

type OrganizationRow = ComparableOrganization & {
  deleted: boolean;
  redeemed: boolean;
};

@Injectable()
export class PromoCampaignsAdminService {
  constructor(private readonly dataSource: DataSource) {}

  async list(): Promise<PromoCampaignView[]> {
    const { manager } = this.dataSource;
    const campaigns = await manager.find(PromoCampaign, {
      order: { createdAt: 'DESC' },
    });
    const counts = await manager
      .createQueryBuilder(PromoRedemption, 'r')
      .select('r.campaignId', 'id')
      .addSelect('COUNT(*)::int', 'count')
      .groupBy('r.campaignId')
      .getRawMany<{ id: string; count: number }>();
    const byId = new Map(counts.map((c) => [c.id, c.count]));
    return campaigns.map((c) => ({ ...c, redemptions: byId.get(c.id) ?? 0 }));
  }

  async create(
    dto: CreatePromoCampaignDto,
    adminUserId: string,
    client: PromoClient,
  ): Promise<PromoCampaignView> {
    return this.guardCode(() =>
      this.dataSource.transaction(async (manager) => {
        const campaign = await manager.save(
          manager.create(PromoCampaign, {
            name: dto.name,
            partnerName: dto.partnerName,
            code: dto.code || generatePromoCode(),
            percent: dto.percent,
            durationMonths: dto.durationMonths,
            redeemableUntil: dto.redeemableUntil ?? null,
            maxRedemptions: dto.maxRedemptions ?? null,
            isActive: dto.isActive ?? true,
            newCustomersOnly: dto.newCustomersOnly ?? true,
          }),
        );
        await this.audit(
          manager,
          AdminAction.PROMO_CAMPAIGN_CREATED,
          campaign.id,
          { after: settingsOf(campaign) },
          adminUserId,
          client,
        );
        return { ...campaign, redemptions: 0 };
      }),
    );
  }

  async update(
    id: string,
    dto: UpdatePromoCampaignDto,
    adminUserId: string,
    client: PromoClient,
  ): Promise<PromoCampaignView> {
    return this.guardCode(() =>
      this.dataSource.transaction(async (manager) => {
        // Dieselbe Sperre wie beim Einloesen: der Code wechselt nie mittendrin.
        const campaign = await manager.findOne(PromoCampaign, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!campaign) throw campaignNotFound();
        const redemptions = await manager.countBy(PromoRedemption, {
          campaignId: id,
        });
        if (dto.code && dto.code !== campaign.code && redemptions > 0) {
          throw new ConflictException({
            code: ErrorCodes.CONFLICT,
            reason: ErrorReasons.PROMO_CODE_LOCKED,
            message:
              'Der Code lässt sich nach der ersten Einlösung nicht mehr ändern.',
          });
        }
        const before = settingsOf(campaign);
        campaign.name = dto.name ?? campaign.name;
        campaign.partnerName = dto.partnerName ?? campaign.partnerName;
        campaign.code = dto.code || campaign.code;
        campaign.percent = dto.percent ?? campaign.percent;
        campaign.durationMonths = dto.durationMonths ?? campaign.durationMonths;
        campaign.isActive = dto.isActive ?? campaign.isActive;
        campaign.newCustomersOnly =
          dto.newCustomersOnly ?? campaign.newCustomersOnly;
        // Hier ist `null` ein Wert: Grenze entfernen.
        if (dto.redeemableUntil !== undefined)
          campaign.redeemableUntil = dto.redeemableUntil;
        if (dto.maxRedemptions !== undefined)
          campaign.maxRedemptions = dto.maxRedemptions;
        await manager.save(campaign);
        await this.audit(
          manager,
          AdminAction.PROMO_CAMPAIGN_UPDATED,
          id,
          { before, after: settingsOf(campaign) },
          adminUserId,
          client,
        );
        return { ...campaign, redemptions };
      }),
    );
  }

  /**
   * Einloesungen einer Aktion, neueste zuerst. Der Hinweis auf denselben
   * Verein entsteht bei jedem Aufruf neu, weil Steuerangaben oft erst nach
   * dem Einloesen dazukommen.
   */
  async redemptions(campaignId: string): Promise<PromoRedemptionView[]> {
    const { manager } = this.dataSource;
    if (!(await manager.existsBy(PromoCampaign, { id: campaignId }))) {
      throw campaignNotFound();
    }
    const redemptions = await manager.find(PromoRedemption, {
      where: { campaignId },
      order: { createdAt: 'DESC' },
    });
    if (redemptions.length === 0) return [];
    const organizations = await this.comparableOrganizations(manager);
    const byId = new Map(organizations.map((o) => [o.id, o]));
    const today = organizationToday(null);

    return redemptions.map((r) => {
      const organization = byId.get(r.organizationId);
      return {
        id: r.id,
        createdAt: r.createdAt,
        percent: r.percent,
        validUntil: r.validUntil,
        status: r.revokedAt
          ? 'revoked'
          : r.validUntil < today
            ? 'expired'
            : 'active',
        revokedAt: r.revokedAt,
        organization: {
          id: r.organizationId,
          name: organization?.name ?? '',
          deleted: organization?.deleted ?? true,
        },
        possibleDuplicates: organization
          ? organizations.flatMap((other) => {
              const reason = duplicateReason(organization, other);
              return reason
                ? [
                    {
                      id: other.id,
                      name: other.name,
                      reason,
                      redeemed: other.redeemed,
                    },
                  ]
                : [];
            })
          : [],
      };
    });
  }

  /** Auch geloeschte Organisationen: neu anlegen ist der naheliegende Weg. */
  private async comparableOrganizations(
    manager: EntityManager,
  ): Promise<OrganizationRow[]> {
    const rows = await manager.query<
      {
        id: string;
        name: string;
        legal_name: string | null;
        tax_number: string | null;
        tax_state: string | null;
        zips: (string | null)[];
        cities: (string | null)[];
        deleted: boolean;
        redeemed: boolean;
      }[]
    >(`
      SELECT o.id, o.name, o.deleted_at IS NOT NULL AS deleted,
             o.settings ->> 'legalName' AS legal_name,
             o.settings ->> 'taxNumber' AS tax_number,
             o.settings ->> 'taxState' AS tax_state,
             ARRAY[o.billing_address ->> 'zip',
                   o.settings -> 'contact' ->> 'zipCode',
                   o.settings -> 'address' ->> 'zip'] AS zips,
             ARRAY[o.billing_address ->> 'city',
                   o.settings -> 'contact' ->> 'city',
                   o.settings -> 'address' ->> 'city'] AS cities,
             EXISTS (SELECT 1 FROM promo_redemptions r
                      WHERE r.organization_id = o.id) AS redeemed
        FROM organizations o
       ORDER BY o.created_at`);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      legalName: row.legal_name,
      taxNumber: row.tax_number,
      taxState: row.tax_state,
      zips: row.zips,
      cities: row.cities,
      deleted: row.deleted,
      redeemed: row.redeemed,
    }));
  }

  private async guardCode<T>(task: () => Promise<T>): Promise<T> {
    try {
      return await task();
    } catch (error) {
      if (
        (error as { driverError?: { code?: string } }).driverError?.code ===
        '23505'
      ) {
        throw new ConflictException({
          code: ErrorCodes.CONFLICT,
          reason: ErrorReasons.PROMO_CODE_TAKEN,
          message: 'Diesen Code gibt es schon.',
        });
      }
      throw error;
    }
  }

  private async audit(
    manager: EntityManager,
    action: AdminAction,
    campaignId: string,
    details: AdminAuditLog['details'],
    adminUserId: string,
    client: PromoClient,
  ): Promise<void> {
    await manager.insert(AdminAuditLog, {
      adminUserId,
      organizationId: null,
      action,
      resourceType: 'promo_campaign',
      resourceId: campaignId,
      details: details as object,
      ipAddress: (client.ip || SYSTEM_AUDIT_IP).slice(0, 45),
      userAgent: client.userAgent?.slice(0, 500) ?? null,
    });
  }
}

function settingsOf(campaign: PromoCampaign): Record<string, unknown> {
  return {
    name: campaign.name,
    partnerName: campaign.partnerName,
    code: campaign.code,
    percent: campaign.percent,
    durationMonths: campaign.durationMonths,
    redeemableUntil: campaign.redeemableUntil,
    maxRedemptions: campaign.maxRedemptions,
    isActive: campaign.isActive,
    newCustomersOnly: campaign.newCustomersOnly,
  };
}

function campaignNotFound(): NotFoundException {
  return new NotFoundException({
    code: ErrorCodes.NOT_FOUND,
    reason: ErrorReasons.PROMO_CAMPAIGN_NOT_FOUND,
    message: 'Aktion nicht gefunden',
  });
}
