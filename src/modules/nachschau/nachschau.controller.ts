import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';

import { CurrentUser } from '../../common/decorators';
import type { User } from '../../database/entities';
import { NachschauMappeQueryDto } from './dto';
import { NachschauService } from './nachschau.service';

function meta(request: Request) {
  return {
    ipAddress: request.ip ?? null,
    userAgent: request.headers['user-agent'] ?? null,
  };
}

/**
 * Nachschau-Mappe der Seite „Cloud-TSE“: Uebersicht fuer eine
 * Kassen-Nachschau (§ 146b AO), Verfahrensdokumentation als PDF und die
 * Mappe als ZIP. Nur Admins der Organisation (wie die TSE-Exporte).
 */
@ApiTags('Cloud-TSE')
@ApiBearerAuth('JWT-auth')
@Controller('organizations/:id/tse/nachschau')
export class NachschauController {
  constructor(private readonly nachschau: NachschauService) {}

  @Get()
  @ApiOperation({
    summary: 'Cash inspection overview (Nachschau-Mappe, admins)',
    description:
      'Eine Seite für die Kassen-Nachschau: Kassen-ID (`register.clientId`, `OEOS-…`), TSE (`tse.current` und `tse.units`: Hersteller laut TSE-Zertifikat, Modell, Seriennummer, BSI-Zertifizierungs-ID, in Betrieb seit/bis, Zustand), Betriebsstätten mit Zeitraum und Veranstaltungen, Mitteilungen an das Finanzamt (Status, Frist, Übermittlung, Transferticket, Übertragungsprotokoll vorhanden), Betriebsart mit Verlauf, Ausfälle (Summen je Jahr, letzte fünf), Version, Ansprechpartner (Kontakt der Organisation und Admins), `certificateAvailable` (Herstellerbescheinigung) und `defaultPeriod` (Vorschlag für den Zeitraum der Mappe). `hasTse: false`, wenn die Organisation nie eine aktive Cloud-TSE hatte.',
  })
  @ApiParam({ name: 'id', description: 'ID der Organisation', format: 'uuid' })
  async overview(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
  ) {
    return { data: await this.nachschau.overview(id, user) };
  }

  @Get('verfahrensdokumentation.pdf')
  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary: 'Procedural documentation template as PDF (admins)',
    description:
      'Verfahrensdokumentation als PDF-Vorlage, aus den Daten der Organisation vorausgefüllt (Verein, Anschrift, Steuernummer, Kassen-ID, TSE, Betriebsstätten, Mitteilungen, Geräte, Betriebsart mit Verlauf, Pfand, Trinkgeld, Kellnerabrechnung, Wertmarken, Belegausgabe, Aufbewahrung, Ausfallregel). Was der Verein selbst festlegt, bleibt als markiertes Feld. Kopf- und Fußzeile: Vorlage, Stand der Daten, keine Steuerberatung. Protokoll `verfahrensdokumentation_exported`. Höchstens 30 je Stunde.',
  })
  async verfahrensdokumentation(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User,
    @Req() request: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.nachschau.verfahrensdokumentation(
      id,
      user,
      meta(request),
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${file.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file.data, { length: file.data.length });
  }

  @Get('mappe.zip')
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @ApiProduces('application/zip')
  @ApiOperation({
    summary: 'Nachschau-Mappe as ZIP for a period (admins)',
    description:
      'Alles für die Kassen-Nachschau in einem ZIP, Datei für Datei gestreamt: `00_README.txt`, Verfahrensdokumentation (PDF), Herstellerbescheinigung (nur ohne aktive TSE), DSFinV-K-Export je Kalenderjahr, TSE-Exporte (TAR, unverändert) des Zeitraums, Übertragungsprotokolle der Mitteilungen an das Finanzamt mit Liste, Betriebsarten-Verlauf und Ausfallprotokoll (CSV) sowie `SHA256SUMS.txt`. Zeitraum `from`/`to` (Geschäftstage, Standard `defaultPeriod` der Übersicht, höchstens zehn Jahre; 400 NACHSCHAU_RANGE_INVALID). Fehlt etwas (kein Kassenabschluss, kein abgeholter TSE-Export), steht es im README. Enthält nur, was schon da ist — es werden keine Abschlüsse oder Exporte angestoßen. Protokoll `nachschau_mappe_exported` je Download. Höchstens 10 je Stunde.',
  })
  async mappe(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: NachschauMappeQueryDto,
    @CurrentUser() user: User,
    @Req() request: Request,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.nachschau.mappe(id, user, query, meta(request));
    res.status(200).set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${result.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    try {
      await result.write(res);
      res.end();
    } catch {
      // Header sind schon raus: Verbindung abbrechen, damit kein kaputtes
      // ZIP als vollstaendig gilt.
      res.destroy();
    }
  }
}
