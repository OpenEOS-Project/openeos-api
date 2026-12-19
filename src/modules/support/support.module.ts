import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Device,
  Event,
  Organization,
  SupportMessage,
  SupportAttachment,
  SupportOutbox,
  SupportTicket,
  SupportTicketRead,
  User,
  UserOrganization,
} from '../../database/entities';
import { SupportController } from './support.controller';
import { SupportAdminController } from './support-admin.controller';
import { SupportService } from './support.service';
import { EmergencySupportService } from './emergency-support.service';
import { DeviceEmergencySupportController } from './device-emergency-support.controller';
import { SupportTicketsService } from './support-tickets.service';
import { SupportDeliveryService } from './support-delivery.service';
import { SupportReadCache } from './support-read-cache';
import { ZammadWebhookController } from './zammad-webhook.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SupportMessage,
      SupportTicket,
      SupportOutbox,
      SupportTicketRead,
      SupportAttachment,
      Organization,
      // Fuer DeviceAuthGuard (Notfall-Support an der Kasse).
      Device,
      UserOrganization,
      Event,
      User,
    ]),
  ],
  controllers: [
    SupportController,
    SupportAdminController,
    DeviceEmergencySupportController,
    ZammadWebhookController,
  ],
  providers: [
    SupportService,
    EmergencySupportService,
    SupportTicketsService,
    SupportDeliveryService,
    SupportReadCache,
  ],
  exports: [SupportService, EmergencySupportService, SupportDeliveryService],
})
export class SupportModule {}
