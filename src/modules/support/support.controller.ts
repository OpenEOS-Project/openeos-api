import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { SupportService } from './support.service';
import { SupportTicketsService } from './support-tickets.service';
import { EmergencySupportService } from './emergency-support.service';
import {
  CreateSupportTicketDto,
  ReplySupportTicketDto,
  SendSupportMessageDto,
} from './dto';
import { CurrentUser } from '../../common/decorators';
import { User } from '../../database/entities';
import {
  SUPPORT_MAX_FILE_BYTES,
  SUPPORT_MAX_FILES,
  type UploadedSupportFile,
  validateSupportFiles,
} from './support-attachments';

/**
 * multer stops at one file more than allowed (so the service can answer
 * with its own message) and at the per-file size.
 */
const filesInterceptor = () =>
  FilesInterceptor('files', SUPPORT_MAX_FILES + 1, {
    limits: {
      fileSize: SUPPORT_MAX_FILE_BYTES,
      files: SUPPORT_MAX_FILES + 1,
      fields: 10,
      fieldSize: 64 * 1024,
    },
  });

const FILES_DESCRIPTION = `Optional als multipart/form-data mit bis zu ${SUPPORT_MAX_FILES} Dateien im Feld \`files\` (je höchstens ${SUPPORT_MAX_FILE_BYTES / 1024 / 1024} MB; Bilder png/jpg/gif/webp/heic, PDF, txt/log/csv, doc/docx/xls/xlsx/odt/ods). Fehler: 400 VALIDATION_ERROR mit reason SUPPORT_ATTACHMENTS_TOO_MANY, UPLOAD_FILE_TOO_LARGE oder UPLOAD_FILE_TYPE_INVALID (params.filename), 413 bei zu großer Datei.`;

@ApiTags('Support')
@ApiBearerAuth('JWT-auth')
@Controller('organizations/:organizationId/support')
export class SupportController {
  constructor(
    private readonly supportService: SupportService,
    private readonly emergencySupport: EmergencySupportService,
    private readonly ticketsService: SupportTicketsService,
  ) {}

  @Get()
  async getThread(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @CurrentUser() user: User,
  ) {
    const data = await this.supportService.getMemberThread(
      organizationId,
      user,
    );
    // With the ticket system the chat is read-only history.
    return { data: { ...data, ticketing: this.ticketsService.enabled } };
  }

  @Get('emergency')
  @ApiOperation({
    summary: 'Emergency support phone for booked event days',
    description:
      'Rufnummer des Notfall-Supports (AGB 18.2) — nur für Mitglieder einer Organisation mit mindestens einer freigeschalteten, noch nicht beendeten Veranstaltung und nur, wenn der Betreiber eine Nummer hinterlegt hat (`OPERATOR_EMERGENCY_PHONE`). Sonst `phone: null`. `eventIds`: Veranstaltungen, für die der Notfall-Support gerade gilt.',
  })
  async getEmergency(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @CurrentUser() user: User,
  ) {
    await this.supportService.checkMembership(organizationId, user.id);
    return {
      data: await this.emergencySupport.forOrganization(organizationId),
    };
  }

  @Post('messages')
  async sendMessage(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: SendSupportMessageDto,
    @CurrentUser() user: User,
  ) {
    if (this.ticketsService.enabled) {
      // Older app versions still post to the chat: becomes a new request.
      const ticket = await this.ticketsService.create(organizationId, user, {
        body: dto.body,
      });
      return {
        data: {
          id: ticket.id,
          direction: 'inbound' as const,
          body: dto.body.trim(),
          senderName: user.fullName,
          createdAt: ticket.createdAt,
        },
      };
    }
    const data = await this.supportService.postMemberMessage(
      organizationId,
      user,
      dto,
    );
    return { data };
  }

  // === Tickets (Zammad) ===

  @Get('tickets')
  @ApiOperation({
    summary: 'Support requests of the organization (tickets)',
    description:
      'Organisations-Admins sehen alle Anfragen der Organisation, Mitglieder nur ihre eigenen. Offene zuerst. `ticketing: false`: kein Ticketsystem auf dieser Installation (dann gilt der Support-Chat).',
  })
  async listTickets(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @CurrentUser() user: User,
  ) {
    return { data: await this.ticketsService.list(organizationId, user) };
  }

  @Get('unread')
  @ApiOperation({
    summary: 'Requests with an unread support reply',
    description:
      'Anzahl der Anfragen mit einer Antwort des Support-Teams, die der Benutzer noch nicht geöffnet hat (für den Hinweis an „Support“ in der Navigation). Liest nur die Datenbank, fragt das Ticketsystem nicht.',
  })
  async unread(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @CurrentUser() user: User,
  ) {
    return {
      data: await this.ticketsService.unreadCount(organizationId, user),
    };
  }

  @Post('tickets')
  @Throttle({ default: { limit: 20, ttl: 3600000 } })
  @UseInterceptors(filesInterceptor())
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiOperation({
    summary: 'New support request',
    description: `Legt ein Ticket an. Ist das Ticketsystem nicht erreichbar, wird die Anfrage zwischengespeichert und später zugestellt (\`delivery: pending\`). ${FILES_DESCRIPTION}`,
  })
  @ApiBody({ type: CreateSupportTicketDto })
  async createTicket(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: CreateSupportTicketDto,
    @CurrentUser() user: User,
    @UploadedFiles() files: UploadedSupportFile[] | undefined,
    @Headers('user-agent') userAgent?: string,
  ) {
    const checked = validateSupportFiles(files);
    return {
      data: await this.ticketsService.create(
        organizationId,
        user,
        dto,
        { userAgent },
        checked,
      ),
    };
  }

  @Get('tickets/:ticketId')
  @ApiOperation({
    summary: 'Support request with its public history',
    description:
      'Verlauf ohne interne Notizen; HTML ist serverseitig bereinigt. Bilder im Text tragen `data-attachment-id` und werden über den Anhang-Endpunkt geladen.',
  })
  async getTicket(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @CurrentUser() user: User,
  ) {
    return {
      data: await this.ticketsService.detail(organizationId, ticketId, user),
    };
  }

  @Post('tickets/:ticketId/replies')
  @Throttle({ default: { limit: 60, ttl: 3600000 } })
  @UseInterceptors(filesInterceptor())
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiOperation({
    summary: 'Reply to a support request (reopens it)',
    description: `Im Ticketsystem steht vor dem Text „Name (Rolle) schreibt:“, in der App nicht. ${FILES_DESCRIPTION}`,
  })
  @ApiBody({ type: ReplySupportTicketDto })
  async replyToTicket(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Body() dto: ReplySupportTicketDto,
    @CurrentUser() user: User,
    @UploadedFiles() files: UploadedSupportFile[] | undefined,
  ) {
    const checked = validateSupportFiles(files);
    return {
      data: await this.ticketsService.reply(
        organizationId,
        ticketId,
        user,
        dto.body,
        checked,
      ),
    };
  }

  @Get('tickets/:ticketId/attachments/:articleId/:attachmentId')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  @ApiOperation({
    summary: 'Attachment of a public message (proxied from the ticket system)',
  })
  async getAttachment(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
    @Param('articleId', ParseIntPipe) articleId: number,
    @Param('attachmentId', ParseIntPipe) attachmentId: number,
    @CurrentUser() user: User,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.ticketsService.attachment(
      organizationId,
      ticketId,
      articleId,
      attachmentId,
      user,
    );
    const safeName = file.filename.replace(/[^\w.\- ]+/g, '_').slice(0, 150);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `${file.inline ? 'inline' : 'attachment'}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=300');
    return new StreamableFile(file.data);
  }
}
