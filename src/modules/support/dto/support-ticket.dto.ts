import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateSupportTicketDto {
  @ApiPropertyOptional({
    example: 'Drucker druckt keine Bons',
    description: 'Betreff (optional; sonst der Anfang der Nachricht)',
    maxLength: 120,
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  subject?: string;

  @ApiProperty({
    example: 'Seit heute Morgen kommen an der Theke keine Bons mehr an.',
    minLength: 1,
    maxLength: 5000,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  body: string;

  @ApiPropertyOptional({
    description: 'Seite, von der aus die Anfrage kam (Kontext für den Support)',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  pageUrl?: string;

  @ApiPropertyOptional({ description: 'Version der Web-App', maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  appVersion?: string;
}

export class ReplySupportTicketDto {
  @ApiProperty({
    example: 'Danke, jetzt klappt es wieder.',
    minLength: 1,
    maxLength: 5000,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  body: string;
}
