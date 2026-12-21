import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { COUNTRY_CODES } from '../../../common/constants/countries';
import {
  OPERATING_MODES,
  type OperatingMode,
} from '../../../common/utils/operating-mode.util';

/** Grossbuchstaben ohne Leerraum, damit `de` und ` DE ` gelten. */
export const toCountryCode = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

export const COUNTRY_MESSAGE = 'Bitte wähle ein Land aus der Liste.';

/** Land einmalig setzen (Bestandsorganisation ohne Land). */
export class SetOrganizationCountryDto {
  @ApiProperty({
    example: 'DE',
    description: 'Land der Organisation (ISO 3166-1 alpha-2)',
  })
  @Transform(toCountryCode)
  @IsString()
  @IsIn(COUNTRY_CODES, { message: COUNTRY_MESSAGE })
  country: string;

  @ApiPropertyOptional({
    example: 'Verein ist nach Österreich umgezogen',
    description:
      'Nur eigene Installation: Grund, wenn der Betreiber (Super-Admin) ein schon gesetztes Land ändert (mindestens 5 Zeichen; Verlauf und Admin-Protokoll).',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/** Betriebsart wechseln (Admins des Vereins). */
export class SetOperatingModeDto {
  @ApiProperty({
    enum: OPERATING_MODES,
    example: 'cashless',
    description:
      'Betriebsart: `orders_only` („Nur Bons“), `cashless` („Bargeldlos“) oder `full` („Alle Funktionen“; Bargeld in Deutschland nur mit aktiver Cloud-TSE)',
  })
  @IsIn(OPERATING_MODES, { message: 'Bitte wähle eine Betriebsart.' })
  operatingMode: OperatingMode;
}
