import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Device,
  Event,
  Organization,
  SupportMessage,
  SupportOutbox,
  SupportTicket,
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

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SupportMessage,
      SupportTicket,
      SupportOutbox,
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
