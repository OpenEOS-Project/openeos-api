import {
  IsOptional,
  IsDateString,
  IsUUID,
  IsEnum,
  IsBoolean,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export enum ReportExportFormat {
  CSV = 'csv',
  EXCEL = 'excel',
  JSON = 'json',
}

export enum ReportGroupBy {
  DAY = 'day',
  WEEK = 'week',
  MONTH = 'month',
  CATEGORY = 'category',
  PRODUCT = 'product',
  PAYMENT_METHOD = 'payment_method',
}

export class QueryReportsDto {
  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'Filter nach Event-ID',
  })
  @IsOptional()
  @IsUUID()
  eventId?: string;

  @ApiPropertyOptional({
    example: '2024-01-01T00:00:00.000Z',
    description: 'Startdatum für den Bericht',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    example: '2024-12-31T23:59:59.000Z',
    description: 'Enddatum für den Bericht',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({
    example: 'day',
    description: 'Gruppierung der Berichtsdaten',
    enum: ReportGroupBy,
  })
  @IsOptional()
  @IsEnum(ReportGroupBy)
  groupBy?: ReportGroupBy;

  @ApiPropertyOptional({
    example: true,
    description:
      'Reine Daten (`YYYY-MM-DD`) in `startDate`/`endDate` als Geschäftstage lesen: von `BUSINESS_DAY_START_HOUR` (Standard 6 Uhr) am ersten bis zum Tageswechsel nach dem letzten Tag, in der Zeitzone der Organisation. Für Dauerbetrieb (Heute, Gestern, Woche, Monat). Werte mit Uhrzeit bleiben unverändert. Standard: Kalendertage.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === true || value === 'true' || value === '1'
      ? true
      : value === false || value === 'false' || value === '0'
        ? false
        : value,
  )
  @IsBoolean()
  businessDays?: boolean;
}

export class ExportReportsDto extends QueryReportsDto {
  @ApiProperty({
    example: 'csv',
    description: 'Exportformat des Berichts',
    enum: ReportExportFormat,
  })
  @IsEnum(ReportExportFormat)
  format: ReportExportFormat;
}
