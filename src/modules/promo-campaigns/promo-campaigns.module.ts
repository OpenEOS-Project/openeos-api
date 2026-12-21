import { Module } from '@nestjs/common';

import {
  PromoCampaignsAdminController,
  PromoController,
  PromoRedemptionController,
} from './promo-campaigns.controller';
import { PromoCampaignsAdminService } from './promo-campaigns-admin.service';
import { PromoCampaignsService } from './promo-campaigns.service';

@Module({
  controllers: [
    PromoController,
    PromoRedemptionController,
    PromoCampaignsAdminController,
  ],
  providers: [PromoCampaignsService, PromoCampaignsAdminService],
  exports: [PromoCampaignsService],
})
export class PromoCampaignsModule {}
