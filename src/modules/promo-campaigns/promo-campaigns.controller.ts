import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';

import { CurrentUser, Public } from '../../common/decorators';
import { SaasOnly } from '../../common/decorators/saas-only.decorator';
import { SuperAdminGuard } from '../../common/guards/super-admin.guard';
import type { User } from '../../database/entities';
import { clientOf } from '../legal/legal.controller';
import {
  CreatePromoCampaignDto,
  RedeemPromoDto,
  UpdatePromoCampaignDto,
} from './dto';
import { PromoCampaignsAdminService } from './promo-campaigns-admin.service';
import { PromoCampaignsService } from './promo-campaigns.service';

@ApiTags('Promo Campaigns')
@SaasOnly()
@Controller('promo')
export class PromoController {
  constructor(private readonly promo: PromoCampaignsService) {}

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get(':code')
  @ApiOperation({
    summary: 'Offer behind a campaign link',
    description:
      'Partner name, percentage, duration and what a day costs with it (configured prices). ' +
      'Unknown, expired, used up and inactive codes all answer 200 with `available: false`.',
  })
  async offer(@Param('code') code: string) {
    return { data: await this.promo.offer(code) };
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiBearerAuth('JWT-auth')
  @Get(':code/organizations')
  @ApiOperation({
    summary: 'Organizations the current user can redeem the campaign for',
    description:
      'Only organizations the user administers, each with `status`: `eligible`, `already_redeemed`, `new_customers_only` or `better_discount`.',
  })
  async organizations(@Param('code') code: string, @CurrentUser() user: User) {
    return { data: await this.promo.organizationsFor(code, user.id) };
  }
}

@ApiTags('Promo Campaigns')
@ApiBearerAuth('JWT-auth')
@SaasOnly()
@Controller('organizations/:organizationId/promo-redemption')
export class PromoRedemptionController {
  constructor(private readonly promo: PromoCampaignsService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Redeem a campaign for the organization (admins only)',
    description:
      'Sets the organization discount from today for the campaign duration. One redemption per organization; ' +
      'repeating the same request returns the existing one. A discount that is higher or lasts longer is kept (409 `PROMO_BETTER_DISCOUNT`).',
  })
  async redeem(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: RedeemPromoDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    return {
      data: await this.promo.redeem(
        organizationId,
        dto.code,
        user.id,
        clientOf(request),
      ),
    };
  }
}

@ApiTags('Admin')
@ApiBearerAuth('JWT-auth')
@SaasOnly()
@UseGuards(SuperAdminGuard)
@Controller('admin/promo-campaigns')
export class PromoCampaignsAdminController {
  constructor(private readonly campaigns: PromoCampaignsAdminService) {}

  @Get()
  @ApiOperation({ summary: 'Campaigns with their number of redemptions' })
  async list() {
    return { data: await this.campaigns.list() };
  }

  @Post()
  @ApiOperation({ summary: 'Create a campaign' })
  async create(
    @Body() dto: CreatePromoCampaignDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    return {
      data: await this.campaigns.create(dto, user.id, clientOf(request)),
    };
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Change a campaign',
    description:
      'Affects later redemptions only; discounts already granted stay. The code is fixed after the first redemption (409 `PROMO_CODE_LOCKED`).',
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePromoCampaignDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    return {
      data: await this.campaigns.update(id, dto, user.id, clientOf(request)),
    };
  }

  @Get(':id/redemptions')
  @ApiOperation({
    summary: 'Redemptions of a campaign, newest first',
    description:
      '`possibleDuplicates`: other organizations with the same tax number, or a very similar name and the same postcode or city. A hint only, nothing is blocked.',
  })
  async redemptions(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.campaigns.redemptions(id) };
  }
}
