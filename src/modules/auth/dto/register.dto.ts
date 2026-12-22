import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { COUNTRY_CODES } from '../../../common/constants/countries';
import {
  COUNTRY_MESSAGE,
  toCountryCode,
} from '../../organizations/dto/operating-mode.dto';
import { normalizePromoCode } from '../../promo-campaigns/promo-code';
import {
  NEWSLETTER_TOPICS,
  type NewsletterTopic,
} from '../../newsletter/newsletter-topics';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MinLength,
  MaxLength,
  Matches,
  IsInt,
  Min,
} from 'class-validator';

/** Steuerzeichen (etwa NUL) kann die Datenbank nicht speichern. */
const NO_CONTROL_CHARACTERS = /^\P{Cc}*$/u;

export class RegisterDto {
  @ApiProperty({
    example: 'max@example.com',
    description: 'E-Mail-Adresse des Benutzers',
  })
  @IsEmail({}, { message: 'Ungültige E-Mail-Adresse' })
  email: string;

  @ApiPropertyOptional({
    example: 'SecurePass123!',
    description:
      'Optional. Ohne Passwort wird das Konto per Anmeldelink genutzt; eines lässt sich später in den Einstellungen setzen.',
    minLength: 8,
    maxLength: 72,
  })
  @IsOptional()
  @IsString()
  @MinLength(8, { message: 'Passwort muss mindestens 8 Zeichen lang sein' })
  @MaxLength(72, { message: 'Passwort darf maximal 72 Zeichen lang sein' })
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, {
    message:
      'Passwort muss mindestens einen Großbuchstaben, einen Kleinbuchstaben und eine Zahl enthalten',
  })
  password?: string;

  @ApiProperty({
    example: 'Max',
    description: 'Vorname des Benutzers',
    minLength: 2,
    maxLength: 100,
  })
  @IsString()
  @MinLength(2, { message: 'Vorname muss mindestens 2 Zeichen lang sein' })
  @MaxLength(100, { message: 'Vorname darf maximal 100 Zeichen lang sein' })
  @Matches(NO_CONTROL_CHARACTERS, {
    message: 'Vorname enthält ungültige Zeichen',
  })
  firstName: string;

  @ApiProperty({
    example: 'Mustermann',
    description: 'Nachname des Benutzers',
    minLength: 2,
    maxLength: 100,
  })
  @IsString()
  @MinLength(2, { message: 'Nachname muss mindestens 2 Zeichen lang sein' })
  @MaxLength(100, { message: 'Nachname darf maximal 100 Zeichen lang sein' })
  @Matches(NO_CONTROL_CHARACTERS, {
    message: 'Nachname enthält ungültige Zeichen',
  })
  lastName: string;

  @ApiProperty({
    example: 'Mein Verein e.V.',
    description: 'Name der Organisation, wird bei der Registrierung angelegt',
    minLength: 2,
    maxLength: 200,
  })
  @IsString()
  @MinLength(2, {
    message: 'Organisationsname muss mindestens 2 Zeichen lang sein',
  })
  @MaxLength(200, {
    message: 'Organisationsname darf maximal 200 Zeichen lang sein',
  })
  @Matches(NO_CONTROL_CHARACTERS, {
    message: 'Organisationsname enthält ungültige Zeichen',
  })
  organizationName: string;

  @ApiProperty({
    example: 'DE',
    description:
      'Land der Organisation (ISO 3166-1 alpha-2), Pflicht. Steuert die Bargeld-Regel und die Steuersätze.',
  })
  @Transform(toCountryCode)
  @IsIn(COUNTRY_CODES, { message: COUNTRY_MESSAGE })
  country: string;

  @ApiPropertyOptional({
    example: false,
    deprecated: true,
    description:
      'Veraltet (aeltere Oberflaechen): Einwilligung in „Neuigkeiten zu OpenEOS“. ' +
      'Wird als Thema `releases` gespeichert. Neu: `newsletterTopics`.',
  })
  @IsOptional()
  @IsBoolean()
  newsletterOptIn?: boolean;

  @ApiPropertyOptional({
    enum: NEWSLETTER_TOPICS,
    isArray: true,
    example: ['releases'],
    description:
      'Freiwillige Einwilligung je Newsletter-Thema. Gespeichert werden Zeitpunkt ' +
      'und Herkunft (registration); wirksam erst mit bestaetigter E-Mail-Adresse.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(NEWSLETTER_TOPICS.length)
  @IsIn(NEWSLETTER_TOPICS, { each: true })
  newsletterTopics?: NewsletterTopic[];

  /* Nie ein Grund, die Registrierung abzulehnen: was kein Code sein kann,
     faellt hier still weg. */
  @ApiPropertyOptional({
    type: String,
    example: 'k7mq2xw9hd4p',
    description:
      'Code eines Aktionslinks. Wird mit bestätigter Adresse eingelöst; ungültige Codes werden ignoriert, die Antwort bleibt gleich.',
  })
  @IsOptional()
  @Transform(({ value }) => normalizePromoCode(value) ?? undefined)
  promoCode?: string;

  /* Lockfeld: im Formular unsichtbar, nur Skripte fuellen es. Der Name
     sagt Browsern und Passwortmanagern nichts, sonst fuellten sie es fuer
     echte Menschen aus. */
  @ApiPropertyOptional({
    description:
      'Leer lassen. Unsichtbares Feld gegen automatische Registrierungen; ist es gefüllt, wird nichts angelegt, die Antwort bleibt gleich.',
  })
  @IsOptional()
  @IsString()
  remark?: string;

  @ApiPropertyOptional({
    example: 24000,
    description:
      'Millisekunden vom Öffnen bis zum Absenden des Formulars. Unter 2000 wird die Registrierung mit `REGISTRATION_TOO_FAST` abgelehnt; ohne Angabe entfällt die Prüfung.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  formFillMs?: number;

  @ApiProperty({
    example: true,
    description:
      'Pflicht: AGB und Auftragsverarbeitungsvertrag in der aktuellen Fassung gelesen und angenommen. Gespeichert werden Fassung, Zeitpunkt, IP-Adresse und Browser.',
  })
  @Equals(true, {
    message: 'Bitte akzeptiere die AGB und den Auftragsverarbeitungsvertrag.',
  })
  acceptTerms: boolean;

  @ApiProperty({
    example: true,
    description:
      'Pflicht: Bestätigung, für eine Organisation aus dem Kundenkreis nach AGB Ziffer 2.1 zu handeln (Unternehmer, juristische Person des öffentlichen Rechts, Verein – eingetragen oder nicht –, Stiftung oder sonstige Organisation), nicht als Verbraucher, und sie vertreten zu dürfen (AGB Ziffer 2.4).',
  })
  @Equals(true, {
    message:
      'Bitte bestätige, dass du für ein Unternehmen, eine Behörde, einen Verein, eine Stiftung oder eine sonstige Organisation handelst – nicht als Verbraucher – und sie vertreten darfst.',
  })
  confirmBusiness: boolean;
}
