import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { User } from '../../database/entities';
import { TaxNotificationMandateDto } from './dto';
import { LegalElsterService } from './legal-elster.service';
import { clientOf } from './legal.controller';
import { TaxNotificationMandateService } from './tax-notification-mandate.service';

@ApiTags('Legal')
@ApiBearerAuth('JWT-auth')
@Controller('organizations/:id/legal')
export class LegalElsterController {
  constructor(
    private readonly elster: LegalElsterService,
    private readonly mandates: TaxNotificationMandateService,
  ) {}

  @Get('elster')
  @ApiOperation({
    summary: 'Data for the tax office notification (ELSTER, admins)',
    description:
      'Angaben für die Mitteilung nach § 146a Abs. 4 AO: Software, Hersteller, Version, Seriennummer der Kasse (`OEOS-…`), Betriebsstätten (Anschrift der Organisation und abweichende Festorte der Veranstaltungen, je mit Veranstaltungen und TSEs), Steuernummer (auch im 13-stelligen ELSTER-Format mit Bundesland und Finanzamtsnummer), W-IdNr., Auftrag zur Übermittlung (mit `automatic`: automatische Kassenmeldung eingerichtet), fehlende Angaben (`missing`) und je Cloud-TSE Seriennummer, Zertifizierungs-ID, Zertifikat, Inbetriebnahme und Außerbetriebnahme.',
  })
  @ApiParam({ name: 'id', description: 'ID der Organisation', format: 'uuid' })
  async get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return { data: await this.elster.elster(id, user) };
  }

  @Get('tax-notification-mandate')
  @ApiOperation({
    summary:
      'Mandate to submit the tax office notification (§ 146a Abs. 4 AO, admins)',
    description:
      'Stand des Auftrags an LUXCODE by Lukas Lukic-Spitznagel (Betreiber von OpenEOS), die Mitteilung über elektronische Aufzeichnungssysteme zu übermitteln: `status` (`none` | `granted` | `revoked`), aktueller Text mit Fassung (`version`, `text`), Verlauf (wer, wann, Fassung, Kontext) und `automatic` – ob die automatische Kassenmeldung auf diesem Server eingerichtet ist (sonst meldet der Verein selbst in „Mein ELSTER“).',
  })
  @ApiParam({ name: 'id', description: 'ID der Organisation', format: 'uuid' })
  async mandate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
  ) {
    return { data: await this.mandates.viewForUser(id, user) };
  }

  @Put('tax-notification-mandate')
  @ApiOperation({
    summary: 'Grant or revoke the notification mandate (admins)',
    description:
      'Erteilen (`grant: true` mit der aktuellen `version`, sonst 400 `TAX_NOTIFICATION_MANDATE_VERSION_OUTDATED`) oder widerrufen (`grant: false`). Jede Änderung wird mit Benutzer, Zeitpunkt, IP-Adresse, Browser und Fassung gespeichert. Nach dem Widerruf übermittelt OpenEOS nichts, bis der Auftrag erneut erteilt wird – bis dahin meldet der Verein selbst. Der nächste Kauf mit Cloud-TSE fragt den Auftrag erneut ab. Eigene Installation: Erteilen → 409 `KASSENMELDUNG_NOT_AVAILABLE` (dort meldet der Verein selbst in „Mein ELSTER“), Widerrufen geht.',
  })
  @ApiParam({ name: 'id', description: 'ID der Organisation', format: 'uuid' })
  async setMandate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TaxNotificationMandateDto,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    return {
      data: await this.mandates.record(id, user, {
        grant: dto.grant,
        version: dto.version,
        context: 'settings',
        client: clientOf(request),
      }),
    };
  }
}
