import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { LEGAL_FORMS } from './notification-planner';

export class NoticeAcknowledgementItemDto {
  @ApiProperty({ example: 'tax-administration-privacy' })
  @IsString()
  @MaxLength(80)
  id: string;

  @ApiProperty({ example: '2021-07-01', description: 'Angezeigte Fassung' })
  @IsString()
  @MaxLength(40)
  version: string;
}

/** `POST /organizations/:id/tax-office-notifications/notices/acknowledge`. */
export class AcknowledgeNoticesDto {
  @ApiProperty({ type: [NoticeAcknowledgementItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => NoticeAcknowledgementItemDto)
  items: NoticeAcknowledgementItemDto[];
}

/** `PUT /organizations/:id/tax-office-notifications/legal-form`. */
export class LegalFormDto {
  @ApiProperty({ enum: LEGAL_FORMS, example: 'registered_association' })
  @IsIn(LEGAL_FORMS as unknown as string[])
  legalForm: string;
}
