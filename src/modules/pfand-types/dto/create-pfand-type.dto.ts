import {
  IsString,
  IsOptional,
  IsNumber,
  IsBoolean,
  IsInt,
  Min,
  Max,
  MaxLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreatePfandTypeDto {
  @ApiProperty({ example: 'Becher', description: 'Name des Pfand-Typs' })
  @IsString()
  @MaxLength(255)
  name: string;

  @ApiProperty({ example: 2.0, description: 'Pfandbetrag pro Einheit in EUR' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount: number;

  @ApiPropertyOptional({
    example: 19,
    description:
      'Umsatzsteuersatz des Pfands in Prozent: der Satz der Getränke/Waren, für die dieses Pfand gilt (meist der Regelsatz). Zulässig sind die Sätze des Landes der Organisation (Deutschland: 19, 7, 0; unbekanntes Land: nur 0), sonst 400 TAX_RATE_NOT_ALLOWED. Ohne Angabe beim Anlegen: Regelsatz des Landes. Pfand gehört zum Entgelt; die Rückgabe mindert Umsatz und Umsatzsteuer zum selben Satz. Steuerbefreite Organisationen weisen trotzdem keine MwSt aus.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  vatRate?: number;

  @ApiPropertyOptional({
    example: true,
    description: 'Ob der Pfand-Typ aktiv (an der Kasse nutzbar) ist',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ example: 0, description: 'Sortierreihenfolge' })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}
