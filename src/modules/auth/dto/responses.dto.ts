import { ApiProperty } from '@nestjs/swagger';

export class UserResponseDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  id: string;

  @ApiProperty({ example: 'max@example.com' })
  email: string;

  @ApiProperty({ example: 'Max' })
  firstName: string;

  @ApiProperty({ example: 'Mustermann' })
  lastName: string;

  @ApiProperty({ example: true })
  isActive: boolean;

  @ApiProperty({ example: false })
  isSuperAdmin: boolean;

  @ApiProperty({
    example: true,
    description:
      'Konto hat ein Passwort. false: Anmeldung nur per Anmeldelink; Passwort ändern (PATCH /auth/change-password) und E-Mail ändern (POST /users/me/email/change) gehen dann ohne aktuelles Passwort.',
  })
  hasPassword: boolean;

  @ApiProperty({
    example: false,
    description:
      'true: Das Passwort der Registrierung ist beim ersten Anmeldelink entfallen und noch kein neues gesetzt. Endet mit einem neuen Passwort oder POST /auth/password-hint/dismiss.',
  })
  passwordHint: boolean;

  @ApiProperty({ example: '2024-01-15T10:30:00.000Z', nullable: true })
  lastLoginAt: Date | null;

  @ApiProperty({ example: '2024-01-01T00:00:00.000Z' })
  createdAt: Date;

  @ApiProperty({ example: '2024-01-15T10:30:00.000Z' })
  updatedAt: Date;
}

export class LoginUserResponseDto extends UserResponseDto {
  @ApiProperty({
    example: false,
    description:
      'Admin einer Organisation, der die aktuelle Fassung von AGB oder AVV noch nicht angenommen hat (POST /legal/accept). Wie bei GET /auth/me.',
  })
  legalReacceptanceRequired: boolean;
}

export class LoginResponseDto {
  @ApiProperty({ type: LoginUserResponseDto })
  user: LoginUserResponseDto;

  @ApiProperty({
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
    description: 'JWT Access Token (30 min gültig)',
  })
  accessToken: string;
}

export class RegisterResponseDto {
  @ApiProperty({
    example: true,
    description:
      'Immer true — die E-Mail-Adresse muss vor dem Login bestätigt werden',
  })
  requiresEmailVerification: boolean;

  @ApiProperty({
    example: false,
    description:
      'true bei einer Registrierung ohne Passwort: Der Weg hinein ist der Anmeldelink per E-Mail',
  })
  magicLinkSent: boolean;

  @ApiProperty({
    example:
      'Bitte bestätige deine E-Mail-Adresse. Wir haben dir einen Link geschickt.',
  })
  message: string;
}

export class RefreshResponseDto {
  @ApiProperty({
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
    description: 'Neuer JWT Access Token',
  })
  accessToken: string;
}

export class MessageResponseDto {
  @ApiProperty({ example: 'Erfolgreich abgemeldet' })
  message: string;
}

export class CurrentUserWithLimitsDto extends UserResponseDto {
  @ApiProperty({
    example: 5,
    description:
      'Wirksame Höchstzahl an Organisationen (Mitgliedschaften); 0 = unbegrenzt',
  })
  organizationLimit: number;

  @ApiProperty({
    example: 2,
    description: 'Aktuelle Mitgliedschaften des Benutzers, egal welche Rolle',
  })
  organizationCount: number;

  @ApiProperty({
    example: false,
    description:
      'Admin einer Organisation, der die aktuelle Fassung von AGB oder AVV noch nicht angenommen hat (POST /legal/accept).',
  })
  legalReacceptanceRequired: boolean;
}

export class CurrentUserResponseDto {
  @ApiProperty({ type: CurrentUserWithLimitsDto })
  user: CurrentUserWithLimitsDto;
}
