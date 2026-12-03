import {
  Body,
  ConflictException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { SupportService } from './support.service';
import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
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
    /* With Zammad, the chat is read-only history: answers (and the mails
       about them) come from Zammad, OpenEOS sends no support mails. */
    if (this.ticketsService.enabled) {
      throw new ConflictException({
        code: ErrorCodes.CONFLICT,
        reason: ErrorReasons.SUPPORT_CHAT_READ_ONLY,
        message: 'Der Support läuft über Zammad – bitte dort antworten.',
      });
    }
    const data = await this.supportService.postAdminMessage(
      organizationId,
      dto,
    );
    return { data };
  }
}
