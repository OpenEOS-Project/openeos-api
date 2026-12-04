import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { SuperAdminGuard } from '../../common/guards/super-admin.guard';
import { TaxOfficeNotificationsService } from './tax-office-notifications.service';

@ApiTags('Admin')
@ApiBearerAuth('JWT-auth')
@Controller('admin/tax-office-notifications')
@UseGuards(SuperAdminGuard)
export class TaxOfficeNotificationsAdminController {
  constructor(private readonly service: TaxOfficeNotificationsService) {}

  @Get()
  @ApiOperation({
    summary: 'Open, failed and overdue Kassenmeldungen (super admin)',
    description:
      'Plugin-Zustand (`/v1/health`) und alle nicht übermittelten Mitteilungen aller Organisationen mit Frist (`overdue`), Fehler und Sperrgrund.',
  })
  async list() {
    return { data: await this.service.adminList() };
  }
}
