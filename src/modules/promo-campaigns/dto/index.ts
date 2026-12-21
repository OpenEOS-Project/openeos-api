import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { PROMO_CODE_PATTERN } from '../promo-code';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const trimLower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class CreatePromoCampaignDto {
  @ApiProperty({ example: 'Partner Herbst 2026', description: 'Nur intern' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @ApiProperty({
    example: 'Beispiel-Partner',
    description: 'Öffentlich auf der Aktionsseite',
  })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  partnerName: string;

  @ApiPropertyOptional({
    example: 'k7mq2xw9hd4p',
    description:
      'Code im Link; leer = wird erzeugt. Nach der ersten Einlösung fest.',
  })
  @IsOptional()
  @Transform(trimLower)
  @Matches(PROMO_CODE_PATTERN, {
    message:
      'Der Code braucht 8 bis 40 Zeichen: Kleinbuchstaben, Ziffern und Bindestriche.',
  })
  code?: string;

  @ApiProperty({ example: 30, description: 'Nachlass in Prozent' })
  @IsInt()
  @Min(1)
  @Max(100)
  percent: number;

  @ApiProperty({ example: 12, description: 'Laufzeit in Kalendermonaten' })
  @IsInt()
  @Min(1)
  @Max(60)
  durationMonths: number;

  @ApiPropertyOptional({
    example: '2027-06-30',
    nullable: true,
    description: 'Letzter Tag zum Einlösen; leer = unbegrenzt',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Bitte gib ein Datum im Format JJJJ-MM-TT an.',
  })
  redeemableUntil?: string | null;

  @ApiPropertyOptional({
    example: 100,
    nullable: true,
    description: 'Höchstzahl an Einlösungen; leer = unbegrenzt',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  maxRedemptions?: number | null;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Nur Organisationen ohne bisher bezahlte Veranstaltung',
  })
  @IsOptional()
  @IsBoolean()
  newCustomersOnly?: boolean;
}

export class UpdatePromoCampaignDto extends PartialType(
  CreatePromoCampaignDto,
) {}

export class RedeemPromoDto {
  @ApiProperty({ example: 'k7mq2xw9hd4p' })
  @IsString()
  @MaxLength(100)
  code: string;
}
