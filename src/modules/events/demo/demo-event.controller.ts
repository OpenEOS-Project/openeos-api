import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, RevealSecrets } from '../../../common/decorators';
import { User } from '../../../database/entities';
import { EventPhaseService } from '../event-phase.service';
import { DemoEventService } from './demo-event.service';

/**
 * Demo-Veranstaltung mit Beispieldaten. Eigener Pfad statt
 * `events/demo`, damit nichts mit `events/:eventId` kollidiert.
 */
@ApiTags('Events')
@ApiParam({
  name: 'organizationId',
  description: 'ID der Organisation',
  format: 'uuid',
})
@ApiBearerAuth('JWT-auth')
@Controller('organizations/:organizationId/demo-event')
export class DemoEventController {
  constructor(
    private readonly demoEvents: DemoEventService,
    private readonly eventPhase: EventPhaseService,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'getDemoEvent',
    summary: 'Demo-Veranstaltung abrufen',
    description:
      'Die Demo-Veranstaltung der Organisation (`isDemo: true`) oder `data: null`. Modulrecht Veranstaltungen.',
  })
  async find(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @CurrentUser() user: User,
  ) {
    const event = await this.demoEvents.find(organizationId, user);
    return { data: await this.eventPhase.decorate(event) };
  }

  @Post()
  @RevealSecrets('pin')
  @ApiOperation({
    operationId: 'createDemoEvent',
    summary: 'Demo-Veranstaltung mit Beispieldaten anlegen',
    description:
      'Legt „Sommerfest Musterverein“ mit Karte, Küche, Tischplan, zwei Bedienungen, Helferplan und rund 30 Testbestellungen an — kostenlos, immer im Testmodus, ohne TSE. Läuft gerade eine andere Veranstaltung, bleibt die Demo inaktiv (`started: false`). Höchstens eine je Organisation: gibt es schon eine, kommt sie unverändert zurück (`created: false`, ohne PINs). Die PINs der Bedienungen stehen nur in dieser Antwort. Modulrecht Veranstaltungen.',
  })
  async create(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @CurrentUser() user: User,
  ) {
    const result = await this.demoEvents.create(organizationId, user);
    return {
      data: {
        ...result,
        event: await this.eventPhase.decorate(result.event),
      },
    };
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'deleteDemoEvent',
    summary: 'Demo-Veranstaltung löschen',
    description:
      'Löscht die Demo-Veranstaltung endgültig, samt Testbestellungen, Bedienungen, Helferplan und — wenn sonst nicht genutzt — Tischbereich und Pfandart der Demo. Modulrecht Veranstaltungen.',
  })
  async remove(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @CurrentUser() user: User,
  ) {
    await this.demoEvents.remove(organizationId, user);
  }
}
