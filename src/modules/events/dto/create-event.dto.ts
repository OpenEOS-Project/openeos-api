import {
  IsString,
  MinLength,
  MaxLength,
  IsOptional,
  IsObject,
  IsDateString,
  IsNotEmpty,
  IsIn,
  IsUUID,
  IsBoolean,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  OPERATING_MODES,
  type OperatingMode,
} from '../../../common/utils/operating-mode.util';
import { EventVenueDto } from './event-venue.dto';

export class CreateEventDto {
  @ApiProperty({ example: 'Sommerfest 2024', description: 'Name des Events' })
  @IsString()
  @MinLength(2, { message: 'Name muss mindestens 2 Zeichen lang sein' })
  @MaxLength(255, { message: 'Name darf maximal 255 Zeichen lang sein' })
  name: string;

  @ApiPropertyOptional({
    example: 'Jährliches Sommerfest mit Livemusik und Buffet',
    description: 'Beschreibung des Events',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({
    example: '2024-07-15T10:00:00.000Z',
    description:
      'Beginn der Veranstaltung. Pflichtangabe — der Preis und die Shop-Öffnungszeiten leiten sich davon ab.',
  })
  @IsNotEmpty({ message: 'Startdatum ist erforderlich' })
  @IsDateString({}, { message: 'Ungültiges Startdatum' })
  startDate: string;

  @ApiPropertyOptional({
    example: '2024-07-16T02:00:00.000Z',
    description:
      'Ende der Veranstaltung. Ohne Angabe endet sie am Starttag. Darf über Mitternacht hinausgehen.',
  })
  @IsOptional()
  @IsDateString({}, { message: 'Ungültiges Enddatum' })
  endDate?: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Dauerbetrieb (nur eigene Installation, `deployment.permanentEvents`): Vereinsheim, Kiosk, Kantine — ohne Ende, verkauft wird jeden Tag, Geschäftstage wechseln um `BUSINESS_DAY_START_HOUR`. Dann ohne `endDate`. Gehostet: 403 `PERMANENT_EVENT_SELF_HOSTED_ONLY`.',
  })
  @IsOptional()
  @IsBoolean()
  isPermanent?: boolean;

  @ApiPropertyOptional({
    example: { allowOnlineOrders: true, requireTableNumber: false },
    description:
      'Event-Einstellungen. `settings.sales.earlyStartHours` ist veraltet und wird ignoriert: echte Verkäufe beginnen immer 12 Stunden vor dem ersten Geschäftstag.',
  })
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: EventVenueDto,
    nullable: true,
    description:
      'Abweichender Festort (Betriebsstätte für die Mitteilung nach § 146a Abs. 4 AO): Name und Anschrift. `null` = an der Anschrift der Organisation. Ohne Angabe übernimmt eine Vorlage (`copyFromEventId`) ihren Festort.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => EventVenueDto)
  venue?: EventVenueDto | null;

  @ApiPropertyOptional({
    enum: OPERATING_MODES,
    example: 'cashless',
    description:
      'Betriebsart der Veranstaltung: `orders_only` („Nur Bons“), `cashless` („Bargeldlos“), `full` („Alle Funktionen“). Ohne Angabe die der Vorlage (`copyFromEventId`), sonst die Vorgabe der Organisation. Etwas anderes wählen nur Admins (403 `EVENT_MODE_ADMIN_ONLY`). `full` geht in Deutschland auch ohne aktive Cloud-TSE, Bargeld bleibt dann gesperrt.',
  })
  @IsOptional()
  @IsIn(OPERATING_MODES, { message: 'Bitte wähle eine Betriebsart.' })
  operatingMode?: OperatingMode;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    example: '550e8400-e29b-41d4-a716-446655440000',
    nullable: true,
    description:
      'Vorlage: übernimmt Kategorien, Produkte und Produktionsstationen dieser Veranstaltung (derselben Organisation) in derselben Transaktion. Ohne Angabe oder `null` entsteht eine leere Veranstaltung (Verhalten wie bisher). Die Web-App schickt die Auswahl im Dialog immer mit (Standard: die zuletzt begonnene Veranstaltung).',
  })
  @IsOptional()
  @IsUUID('4', { message: 'Ungültige Vorlage-ID' })
  copyFromEventId?: string | null;
}
