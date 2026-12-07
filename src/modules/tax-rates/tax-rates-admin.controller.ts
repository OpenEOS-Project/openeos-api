import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import type { Request } from 'express';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SuperAdminGuard } from '../../common/guards/super-admin.guard';
import type { User } from '../../database/entities';
import {
  TAX_LABEL_KEYS,
  type TaxLabelKey,
} from '../../database/entities/tax-rate.entity';
import { TaxRatesAdminService } from './tax-rates-admin.service';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class CreateTaxRateDto {
  @IsString()
  country: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  rate: number;

  @IsIn(TAX_LABEL_KEYS)
  labelKey: TaxLabelKey;

  @Matches(DAY)
  validFrom: string;

  /**
   * Offener Satz, den der neue abloest. Pflicht, wenn das Land mehrere
   * offene Saetze mit derselben Beschriftung hat (z. B. BE `reduced` 12 und
   * 6); sonst optional.
   */
  @IsOptional()
  @IsUUID()
  replacesId?: string;
}

export class CloseTaxRateDto {
  @Matches(DAY)
  validTo: string;
}

@ApiTags('Admin')
@ApiBearerAuth('JWT-auth')
@Controller('admin/tax-rates')
@UseGuards(SuperAdminGuard)
export class TaxRatesAdminController {
  constructor(private readonly service: TaxRatesAdminService) {}

  @Get()
  @ApiOperation({ summary: 'Alle Steuersätze (Super-Admin)' })
  async list() {
    return { data: await this.service.list() };
  }

  @Post()
  @ApiOperation({
    summary:
      'Steuersatz anlegen; beendet den offenen Satz desselben Landes und Labels zum validFrom (bei mehreren offenen Saetzen mit diesem Label den mit `replacesId`, sonst 400 TAX_RATE_INVALID) (Super-Admin)',
  })
  async create(
    @Body() dto: CreateTaxRateDto,
    @CurrentUser() user: User,
    @Req() req: Request,
  ) {
    return { data: await this.service.create(dto, user, this.client(req)) };
  }

  @Post(':id/close')
  @ApiOperation({ summary: 'Steuersatz beenden (Super-Admin)' })
  async close(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CloseTaxRateDto,
    @CurrentUser() user: User,
    @Req() req: Request,
  ) {
    return { data: await this.service.close(id, dto, user, this.client(req)) };
  }

  private client(req: Request) {
    return {
      ipAddress:
        (req as { ip?: string }).ip || req.socket?.remoteAddress || '0.0.0.0',
      userAgent: req.headers['user-agent'],
    };
  }
}
