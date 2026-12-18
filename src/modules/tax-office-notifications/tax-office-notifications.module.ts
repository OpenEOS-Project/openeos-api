import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import {
  Event,
  Organization,
  ProviderNoticeAcknowledgement,
  TaxOfficeNotification,
  UserOrganization,
} from '../../database/entities';
import { TseUnit } from '../../database/entities/tse-unit.entity';
import { LegalModule } from '../legal/legal.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { KassenmeldungReminderService } from './kassenmeldung-reminder.service';
import { KassenmeldungProviderFactory } from './kassenmeldung-provider.factory';
import { TaxOfficeNotificationsAdminController } from './tax-office-notifications-admin.controller';
import { TaxOfficeNotificationsController } from './tax-office-notifications.controller';
import { TaxOfficeNotificationsService } from './tax-office-notifications.service';

/**
 * Kassenmeldung (§ 146a Abs. 4 AO): plant je Betriebsstaette die
 * Mitteilungen, uebermittelt sie ueber ein Plugin (plugin-protocol v1,
 * `KASSENMELDUNG_PLUGIN_URL`) und bewahrt Transferticket und
 * Uebertragungsprotokoll auf. Ohne Plugin: Anleitung zum selbst Melden.
 * Blockiert nie den Verkauf — alles laeuft im Hintergrund (Cron).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      TaxOfficeNotification,
      ProviderNoticeAcknowledgement,
      Organization,
      TseUnit,
      Event,
      UserOrganization,
    ]),
    OrganizationsModule,
    LegalModule,
  ],
  controllers: [
    TaxOfficeNotificationsController,
    TaxOfficeNotificationsAdminController,
  ],
  providers: [
    KassenmeldungProviderFactory,
    TaxOfficeNotificationsService,
    KassenmeldungReminderService,
  ],
  exports: [TaxOfficeNotificationsService],
})
export class TaxOfficeNotificationsModule {}
