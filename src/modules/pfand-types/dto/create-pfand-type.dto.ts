import {
  IsString,
  IsOptional,
  IsNumber,
  IsBoolean,
  IsInt,
  Max,
  Min,
  MaxLength,
  ValidateIf,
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
    nullable: true,
    description:
      'Umsatzsteuersatz des Pfands in Prozent: der Satz der Getränke/Waren, für die dieses Pfand gilt — einer der Sätze der Organisation (GET /organizations/:id/tax-rates, sonst 400 TAX_RATE_NOT_ALLOWED); ohne Angabe der Normalsatz des Landes. Pfand gehört in Deutschland zum Entgelt; die Rückgabe mindert Umsatz und Umsatzsteuer zum selben Satz. Steuerbefreite Organisationen (Kleinunternehmer) weisen trotzdem keine MwSt aus. Schweiz: Pfand ist kein Entgelt (Art. 18 Abs. 2 lit. h MWSTG) — Feld weglassen oder null; jeder Wert ergibt 400 TAX_RATE_NOT_ALLOWED.',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  vatRate?: number | null;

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
