import { Type } from 'class-transformer';
import {
  IsString,
  ValidateIf,
  ValidateNested,
  MinLength,
  MaxLength,
  IsOptional,
  IsObject,
  IsDateString,
  IsBoolean,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { EventVenueDto } from './event-venue.dto';

export class UpdateEventDto {
  @ApiPropertyOptional({
    example: 'Sommerfest 2024',
    description: 'Name des Events',
  })
  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'Name muss mindestens 2 Zeichen lang sein' })
  @MaxLength(255, { message: 'Name darf maximal 255 Zeichen lang sein' })
  name?: string;

  @ApiPropertyOptional({
    example: 'Jährliches Sommerfest mit Livemusik und Buffet',
    description: 'Beschreibung des Events',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    example: '2024-07-15T10:00:00.000Z',
    description: 'Startdatum und -zeit des Events',
  })
  @IsOptional()
  @IsDateString({}, { message: 'Ungültiges Startdatum' })
  startDate?: string;

  @ApiPropertyOptional({
    type: String,
    example: '2024-07-15T22:00:00.000Z',
    nullable: true,
    description:
      'Enddatum und -zeit des Events. Im Dauerbetrieb beendet ein Datum den Betrieb („Dauerbetrieb beenden“), `null` öffnet ihn wieder.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsDateString({}, { message: 'Ungültiges Enddatum' })
  endDate?: string | null;

  @ApiPropertyOptional({
    example: true,
    description:
      'Dauerbetrieb ein (ohne Ende; `endDate` wird geleert) oder aus (dann mit `endDate`). Nur eigene Installation, gehostet 403 `PERMANENT_EVENT_SELF_HOSTED_ONLY`.',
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
      'Abweichender Festort (Betriebsstätte für die Mitteilung nach § 146a Abs. 4 AO): Name und Anschrift. `null` = an der Anschrift der Organisation.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @ValidateNested()
  @Type(() => EventVenueDto)
  venue?: EventVenueDto | null;
}
