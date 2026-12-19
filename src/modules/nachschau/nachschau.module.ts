import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Device, UserOrganization } from '../../database/entities';
import { PfandType } from '../../database/entities/pfand-type.entity';
import { TokenType } from '../../database/entities/token-type.entity';
import { TseUnit } from '../../database/entities/tse-unit.entity';
import { Waiter } from '../../database/entities/waiter.entity';
import { DsfinvkModule } from '../dsfinvk/dsfinvk.module';
import { LegalModule } from '../legal/legal.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { TaxOfficeNotificationsModule } from '../tax-office-notifications/tax-office-notifications.module';
import { TseModule } from '../tse/tse.module';
import { NachschauController } from './nachschau.controller';
import { NachschauService } from './nachschau.service';

/** Nachschau-Mappe (Seite „Cloud-TSE“, docs/kassen-nachschau.md). */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      TseUnit,
      Device,
      PfandType,
      TokenType,
      Waiter,
      UserOrganization,
    ]),
    TseModule,
    DsfinvkModule,
    LegalModule,
    OrganizationsModule,
    TaxOfficeNotificationsModule,
  ],
  controllers: [NachschauController],
  providers: [NachschauService],
})
export class NachschauModule {}
