import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { User } from '../../database/entities';
import { clientOf } from '../legal/legal.controller';
import { AcknowledgeNoticesDto, LegalFormDto } from './dto';
import { KassenmeldungReminderService } from './kassenmeldung-reminder.service';
import { TaxOfficeNotificationsService } from './tax-office-notifications.service';

@ApiTags('Tax office notifications')
@ApiBearerAuth('JWT-auth')
@Controller('organizations/:id/tax-office-notifications')
export class TaxOfficeNotificationsController {
  constructor(
    private readonly service: TaxOfficeNotificationsService,
    private readonly reminders: KassenmeldungReminderService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Kassenmeldung overview (admins)',
    description:
      'Mitteilungen über elektronische Aufzeichnungssysteme (§ 146a Abs. 4 AO): `mode` (`automatic` mit Plugin, sonst `manual` = selbst melden), Verfügbarkeit und Testbetrieb des Plugins, Auftrag (`mandate`), Rechtsform, fehlende Angaben, Hinweise des Plugins mit Kenntnisnahme, Soll-Stand je Betriebsstätte (`planned`, mit Vorschau der Angaben) und Verlauf (`notifications`: geplant/gesperrt/übermittelt/fehlgeschlagen, Frist, Transferticket, Übertragungsprotokoll).',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiQuery({ name: 'locale', required: false, enum: ['de', 'en'] })
  async overview(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
    @Query('locale') locale?: string,
  ) {
    return {
      data: await this.service.overview(
        id,
        user,
        locale === 'en' ? 'en' : 'de',
      ),
    };
  }

  @Get('attention')
  @ApiOperation({
    summary: 'Notifications waiting for data from the organization (admins)',
    description:
      'Für den Hinweis im Dashboard: Wie viele Mitteilungen warten auf Angaben des Vereins (`waiting`), was fehlt (`missing`: `legalName`, `street`, `zip`, `city`, `taxNumber`, `taxState`, `legalForm`, `notices` = Datenschutzhinweise der Steuerverwaltung), früheste Frist (`dueAt`) und die Seite zum Nachtragen (`path`). Ohne automatische Kassenmeldung immer `waiting: 0`. Gesperrt mangels Auftrag zählt nicht – dann meldet der Verein selbst.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  async attention(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
  ) {
    return { data: await this.reminders.attention(id, user) };
  }

  @Post('notices/acknowledge')
  @ApiOperation({
    summary: 'Acknowledge the plugin notices (admins)',
    description:
      'Bestätigt die Kenntnisnahme der Hinweise (z. B. Datenschutz-Informationen der Steuerverwaltung) in der angezeigten Fassung. Gespeichert werden Benutzer, Zeitpunkt, IP-Adresse, Browser, Fassung und Prüfsumme. 400 `TAX_OFFICE_NOTICE_OUTDATED`, wenn sich der Text geändert hat.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  async acknowledge(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcknowledgeNoticesDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    return {
      data: await this.service.acknowledgeNotices(
        id,
        user,
        dto.items,
        clientOf(request),
      ),
    };
  }

  @Put('legal-form')
  @ApiOperation({
    summary: 'Set the legal form used in the notification (admins)',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  async legalForm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LegalFormDto,
    @CurrentUser() user: User,
  ) {
    await this.service.setLegalForm(id, user, dto.legalForm);
    return { data: await this.service.overview(id, user) };
  }

  @Post('validate')
  @ApiOperation({
    summary: 'Check the planned notifications with the plugin (admins)',
    description:
      'Prüft den Soll-Stand je Betriebsstätte beim Plugin, ohne etwas zu übermitteln.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  async validate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
  ) {
    return { data: await this.service.validate(id, user) };
  }

  @Get('preview')
  @ApiOperation({
    summary: 'Print preview (PDF) of a planned notification (admins)',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiQuery({ name: 'establishment', required: true })
  async preview(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('establishment') establishment: string,
    @CurrentUser() user: User,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const data = await this.service.preview(id, user, establishment ?? '');
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="kassenmeldung-vorschau.pdf"',
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(data, { length: data.length });
  }

  @Post(':notificationId/retry')
  @ApiOperation({
    summary: 'Submit a blocked or failed notification again (admins)',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'notificationId', format: 'uuid' })
  async retry(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('notificationId', ParseUUIDPipe) notificationId: string,
    @CurrentUser() user: User,
  ) {
    return { data: await this.service.retry(id, notificationId, user) };
  }

  @Get(':notificationId/receipt')
  @ApiOperation({
    summary: 'Transmission protocol (PDF) of a submitted notification (admins)',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiParam({ name: 'notificationId', format: 'uuid' })
  async receipt(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('notificationId', ParseUUIDPipe) notificationId: string,
    @CurrentUser() user: User,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.service.receipt(id, notificationId, user);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${file.filename}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file.data, { length: file.data.length });
  }
}
