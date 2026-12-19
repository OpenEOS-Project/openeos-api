import {
  IsString,
  IsOptional,
  IsBoolean,
  IsObject,
  IsArray,
  ValidateNested,
  IsIn,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

/** Groesse einer Dashboard-Kachel im 12-Spalten-Raster. */
export class DashboardWidgetSizeDto {
  @ApiPropertyOptional({
    example: 'topProducts',
    description: 'Widget-Kennung',
  })
  @IsString()
  id: string;

  @ApiPropertyOptional({
    example: 6,
    description: 'Breite in Rasterspalten (1–12)',
  })
  @IsInt()
  @Min(1)
  @Max(12)
  w: number;

  @ApiPropertyOptional({
    example: 2,
    description: 'Höhe in Rasterzeilen (1–6)',
  })
  @IsInt()
  @Min(1)
  @Max(6)
  h: number;
}

export class DashboardPreferencesDto {
  @ApiPropertyOptional({
    example: ['ordersToday', 'revenueToday'],
    description: 'Aktivierte Dashboard-Widgets in Anzeigereihenfolge',
  })
  @IsArray()
  @IsString({ each: true })
  widgets: string[];

  /* Reihenfolge steht in widgets, Groesse hier — je ein Ort pro Belang.
     Fehlt ein Eintrag, greift die Standardgroesse des Widget-Typs. */
  @ApiPropertyOptional({
    type: [DashboardWidgetSizeDto],
    description: 'Kachelgrößen im Raster; ohne Eintrag gilt die Vorgabe',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DashboardWidgetSizeDto)
  sizes?: DashboardWidgetSizeDto[];
}

export class EventReminderPreferencesDto {
  @ApiPropertyOptional({
    example: true,
    description: 'Checkliste eine Woche vor dem Fest',
  })
  @IsOptional()
  @IsBoolean()
  weekBefore?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Erinnerung am Tag vor dem Verkaufsstart',
  })
  @IsOptional()
  @IsBoolean()
  dayBefore?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Rückblick nach dem Fest',
  })
  @IsOptional()
  @IsBoolean()
  afterEvent?: boolean;

  @ApiPropertyOptional({
    example: true,
    description:
      '„Noch nicht freigeschaltet“, 10 Tage vorher (nur mit Abrechnung)',
  })
  @IsOptional()
  @IsBoolean()
  notBooked?: boolean;
}

export class NotificationPreferencesDto {
  @ApiPropertyOptional({
    type: EventReminderPreferencesDto,
    description:
      'Erinnerungen zu Veranstaltungen per E-Mail, je Mail ein Schalter (nur Admins bekommen sie; fehlt ein Wert, ist die Mail an). Nur die mitgeschickten Schalter ändern sich.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EventReminderPreferencesDto)
  reminders?: EventReminderPreferencesDto;

  @ApiPropertyOptional({
    example: true,
    deprecated: true,
    description:
      'Veraltet: früherer Hauptschalter für E-Mail-Benachrichtigungen. Wird noch angenommen und gilt dann für alle Erinnerungen in `reminders`.',
  })
  @IsOptional()
  @IsBoolean()
  email?: boolean;

  @ApiPropertyOptional({
    example: true,
    deprecated: true,
    description:
      'Veraltet: ohne Wirkung (es gibt keine Push-Benachrichtigungen).',
  })
  @IsOptional()
  @IsBoolean()
  push?: boolean;

  @ApiPropertyOptional({
    example: true,
    deprecated: true,
    description:
      'Veraltet: früherer Schalter für alle Erinnerungen zu Veranstaltungen. Wird noch angenommen und gilt dann für alle Erinnerungen in `reminders`.',
  })
  @IsOptional()
  @IsBoolean()
  eventReminders?: boolean;
}

export class OnboardingPreferencesDto {
  @ApiPropertyOptional({
    example: 1,
    description: 'Version der abgeschlossenen Tour',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  tourVersion?: number;

  @ApiPropertyOptional({ example: '2026-09-09T10:00:00.000Z' })
  @IsOptional()
  @IsString()
  tourCompletedAt?: string;

  @ApiPropertyOptional({
    example: true,
    description: 'Quick-Start ausgeblendet',
  })
  @IsOptional()
  @IsBoolean()
  quickStartHidden?: boolean;

  @ApiPropertyOptional({
    example: '2026-09-17',
    description: 'Neuester gesehener Changelog-Eintrag (JJJJ-MM-TT)',
  })
  @IsOptional()
  @IsString()
  lastSeenChangelog?: string;
}

export class UpdatePreferencesDto {
  @ApiPropertyOptional({
    example: 'system',
    description: 'Theme-Einstellung',
    enum: ['light', 'dark', 'system'],
  })
  @IsOptional()
  @IsString()
  @IsIn(['light', 'dark', 'system'])
  theme?: 'light' | 'dark' | 'system';

  @ApiPropertyOptional({
    example: 'de',
    description: 'Spracheinstellung',
    enum: ['de', 'en'],
  })
  @IsOptional()
  @IsString()
  @IsIn(['de', 'en'])
  locale?: 'de' | 'en';

  @ApiPropertyOptional({
    example: { email: true, push: true },
    description: 'Benachrichtigungseinstellungen',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => NotificationPreferencesDto)
  notifications?: NotificationPreferencesDto;

  @ApiPropertyOptional({
    example: { widgets: ['ordersToday', 'revenueToday'] },
    description: 'Dashboard-Konfiguration (aktivierte Widgets in Reihenfolge)',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DashboardPreferencesDto)
  dashboard?: DashboardPreferencesDto;

  @ApiPropertyOptional({ type: OnboardingPreferencesDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => OnboardingPreferencesDto)
  onboarding?: OnboardingPreferencesDto;
}
