import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { SupportService } from './support.service';
import { SupportTicketsService } from './support-tickets.service';
import { SupportDeliveryService } from './support-delivery.service';
import { SendSupportMessageDto } from './dto';
import { SuperAdminGuard } from '../../common/guards/super-admin.guard';

@ApiTags('Admin Support')
@ApiBearerAuth('JWT-auth')
@Controller('admin/support')
@UseGuards(SuperAdminGuard)
export class SupportAdminController {
  constructor(
    private readonly supportService: SupportService,
    private readonly ticketsService: SupportTicketsService,
    private readonly delivery: SupportDeliveryService,
  ) {}

  /**
   * Support requests in the ticket system (mapping kept in OpenEOS).
   * Answering happens in Zammad; `zammadUrl` links there if
   * `ZAMMAD_AGENT_URL` is set.
   */
  @Get('tickets')
  async getTickets() {
    const [tickets, outbox] = await Promise.all([
      this.ticketsService.adminList(),
      this.delivery.outboxStats(),
    ]);
    return {
      data: {
        ticketing: this.ticketsService.enabled,
        agentUrl: this.ticketsService.agentUrl,
        outbox,
        tickets,
      },
    };
  }

  @Get('threads')
  async getThreads() {
    const data = await this.supportService.getThreadsForAdmin();
    return { data };
  }

  @Get(':organizationId/messages')
  async getMessages(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    const data = await this.supportService.getMessagesForAdmin(organizationId);
    return { data };
  }

  @Post(':organizationId/messages')
  async sendMessage(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: SendSupportMessageDto,
  ) {
    const data = await this.supportService.postAdminMessage(
      organizationId,
      dto,
    );
    return { data };
  }
}
