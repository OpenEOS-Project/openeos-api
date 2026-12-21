import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-local';
import type { Request } from 'express';
import { AuthService } from '../auth.service';
import { User } from '../../../database/entities';
import { ErrorCodes } from '../../../common/constants/error-codes';

/* Mindestdauer einer abgelehnten Anmeldung: Suche, Zaehler und Sperren
   fallen darin nicht auf. Liegt ueber der Dauer des Passwort-Vergleichs. */
export const LOGIN_FAILURE_MIN_DURATION_MS = 1000;

@Injectable()
export class LocalStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly authService: AuthService) {
    super({
      usernameField: 'email',
      passwordField: 'password',
      // Die Adresse zaehlt fuer die Bremse je Konto und Adresse.
      passReqToCallback: true,
    });
  }

  async validate(
    req: Pick<Request, 'ip'>,
    email: string,
    password: string,
  ): Promise<User> {
    const minDuration = new Promise((resolve) =>
      setTimeout(resolve, LOGIN_FAILURE_MIN_DURATION_MS),
    );
    const user = await this.authService.validateUser(
      email,
      password,
      req?.ip ?? null,
    );
    /* validateUser() liefert null bei jedem Fehlschlag: unbekannte Adresse,
       falsches Passwort, Sperre, deaktiviert, ohne Passwort, unbestaetigt.
       Alle bekommen denselben Code, dieselbe Meldung und dieselbe
       Mindestdauer. Den Code uebersetzt die Oberflaeche. */
    if (!user) {
      await minDuration;
      throw new UnauthorizedException({
        code: ErrorCodes.INVALID_CREDENTIALS,
        message:
          'Anmeldung nicht möglich. Prüfe E-Mail und Passwort oder lass dir einen Anmeldelink schicken.',
      });
    }
    return user;
  }
}
