import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class NachschauMappeQueryDto {
  @ApiPropertyOptional({
    description:
      'Erster Geschäftstag (YYYY-MM-DD, 6–6 Uhr), inklusive. Standard: 1. Januar des laufenden Jahres bzw. erster Tag der TSE (`defaultPeriod` der Übersicht)',
    example: '2026-01-01',
  })
  @IsOptional()
  @Matches(DATE)
  from?: string;

  @ApiPropertyOptional({
    description:
      'Letzter Geschäftstag (YYYY-MM-DD), inklusive. Standard: heute',
    example: '2026-12-19',
  })
  @IsOptional()
  @Matches(DATE)
  to?: string;
}
