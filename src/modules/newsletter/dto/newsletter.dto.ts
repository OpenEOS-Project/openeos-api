import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

import { NEWSLETTER_TOPICS, type NewsletterTopic } from '../newsletter-topics';

/** Themen je Schalter; fehlende Themen bleiben unveraendert. */
export class NewsletterTopicSelectionDto {
  @ApiPropertyOptional({ description: 'Neue Funktionen & Releases' })
  @IsOptional()
  @IsBoolean()
  releases?: boolean;

  @ApiPropertyOptional({ description: 'Tipps & Ratgeber' })
  @IsOptional()
  @IsBoolean()
  tips?: boolean;

  @ApiPropertyOptional({ description: 'Saison-Erinnerungen' })
  @IsOptional()
  @IsBoolean()
  seasonal?: boolean;
}

export class UpdateNewsletterDto {
  @ApiPropertyOptional({
    type: NewsletterTopicSelectionDto,
    description:
      'Einwilligung je Thema geben (true) oder widerrufen (false). Beide Zeitpunkte bleiben als Nachweis.',
  })
  @IsOptional()
  @IsObject()
  topics?: NewsletterTopicSelectionDto;

  @ApiPropertyOptional({
    description:
      'Veraltet: true/false fuer alle Themen auf einmal. Gilt nur, wenn `topics` fehlt.',
  })
  @IsOptional()
  @IsBoolean()
  subscribed?: boolean;

  @ApiPropertyOptional({
    enum: ['settings', 'prompt'],
    default: 'settings',
    description:
      'Woher die Aenderung kommt (Nachweis). `prompt` beantwortet zugleich den einmaligen Hinweis.',
  })
  @IsOptional()
  @IsIn(['settings', 'prompt'])
  source?: 'settings' | 'prompt';
}

export class NewsletterUnsubscribeDto {
  @ApiPropertyOptional({
    description:
      'Token aus dem Abmeldelink (alternativ als Query-Parameter `token`)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  token?: string;

  @ApiPropertyOptional({
    enum: NEWSLETTER_TOPICS,
    isArray: true,
    description: 'Nur diese Themen abbestellen; fehlt das Feld: alle.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(NEWSLETTER_TOPICS.length)
  @IsIn(NEWSLETTER_TOPICS, { each: true })
  topics?: NewsletterTopic[];

  /** RFC 8058: Mailprogramme senden `List-Unsubscribe=One-Click`. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  'List-Unsubscribe'?: string;
}

export class NewsletterSubscribeDto {
  @ApiProperty({ example: 'vorstand@musterverein.de', maxLength: 255 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({}, { message: 'Bitte gib eine gültige E-Mail-Adresse an.' })
  @MaxLength(255)
  email: string;

  @ApiProperty({
    enum: NEWSLETTER_TOPICS,
    isArray: true,
    description: 'Mindestens ein Thema',
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Bitte wähle mindestens ein Thema.' })
  @ArrayMaxSize(NEWSLETTER_TOPICS.length)
  @IsIn(NEWSLETTER_TOPICS, { each: true })
  topics: NewsletterTopic[];

  @ApiPropertyOptional({ enum: ['de', 'en'], default: 'de' })
  @IsOptional()
  @IsIn(['de', 'en'])
  locale?: 'de' | 'en';

  @ApiProperty({
    example: true,
    description: 'Einwilligungstext gelesen und angenommen',
  })
  @Equals(true, { message: 'Bitte bestätige die Einwilligung.' })
  consent: boolean;

  // Honeypot-Feld: für echte Nutzer unsichtbar, Bots füllen es meist aus.
  @ApiPropertyOptional({ description: 'Honeypot-Feld — muss leer bleiben' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  website?: string;

  @ApiProperty({
    example: 1735689600000,
    description: 'Zeitpunkt (epoch ms), zu dem das Formular geladen wurde',
  })
  @IsInt()
  startedAt: number;
}

export class NewsletterConfirmDto {
  @ApiProperty({ description: 'Token aus der Bestätigungsmail' })
  @IsString()
  @MaxLength(200)
  token: string;
}
