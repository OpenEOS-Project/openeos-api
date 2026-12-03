import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ContactRequest, SupportTicket } from '../../database/entities';
import { SupportModule } from '../support/support.module';
import { ContactController } from './contact.controller';
import { ContactAdminController } from './contact-admin.controller';
import { ContactAdminService } from './contact-admin.service';
import { ContactService } from './contact.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([ContactRequest, SupportTicket]),
    SupportModule,
  ],
  controllers: [ContactController, ContactAdminController],
  providers: [ContactService, ContactAdminService],
})
export class ContactModule {}
