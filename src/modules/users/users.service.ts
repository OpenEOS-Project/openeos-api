import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository, Not } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { User, RefreshToken, UserPreferences } from '../../database/entities';
import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import { EmailService } from '../email/email.service';
import { assertCurrentPassword } from '../auth/current-password';
import {
  UpdateProfileDto,
  UpdatePreferencesDto,
  RequestEmailChangeDto,
} from './dto';

import {
  normalizeEventReminderSettings,
  remindersFromLegacyNotificationSwitches,
} from '../event-notifications/event-notification-settings';

const EMAIL_CHANGE_EXPIRY_HOURS = 24;

/**
 * Nur die Felder uebernehmen, die tatsaechlich einen Wert haben.
 *
 * class-transformer legt fuer jedes optionale DTO-Feld einen Schluessel
 * an, auch wenn nichts geschickt wurde — mit dem Wert undefined. Ein
 * einfacher Spread schreibt diese undefined dann ueber vorhandene Werte,
 * und aus "einen Wert aendern" wird "alle anderen loeschen".
 *
 * Gemessen auf Staging: nach `{ notifications: { email: false } }` war
 * die Push-Einstellung weg, nach `{ onboarding: { quickStartHidden: true } }`
 * der Tour-Status — wer die Checkliste wegklickte, bekam beim naechsten
 * Besuch wieder die Tour.
 */
function nurGesetzte<T extends object>(werte: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(werte).filter(([, wert]) => wert !== undefined),
  ) as Partial<T>;
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(RefreshToken)
    private readonly refreshTokenRepository: Repository<RefreshToken>,
    private readonly configService: ConfigService,
    private readonly emailService: EmailService,
  ) {}

  /**
   * Update user profile (name)
   */
  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<User> {
    const user = await this.userRepository.findOneOrFail({
      where: { id: userId },
    });

    if (dto.firstName !== undefined) {
      user.firstName = dto.firstName;
    }
    if (dto.lastName !== undefined) {
      user.lastName = dto.lastName;
    }

    await this.userRepository.save(user);
    this.logger.log(`Profile updated for user: ${user.email}`);

    return user;
  }

  /**
   * Update avatar URL
   */
  async updateAvatar(userId: string, avatarUrl: string): Promise<User> {
    const user = await this.userRepository.findOneOrFail({
      where: { id: userId },
    });

    user.avatarUrl = avatarUrl;
    await this.userRepository.save(user);
    this.logger.log(`Avatar updated for user: ${user.email}`);

    return user;
  }

  /**
   * Delete avatar
   */
  async deleteAvatar(userId: string): Promise<User> {
    const user = await this.userRepository.findOneOrFail({
      where: { id: userId },
    });

    user.avatarUrl = null;
    await this.userRepository.save(user);
    this.logger.log(`Avatar deleted for user: ${user.email}`);

    return user;
  }

  /**
   * Request email change
   */
  async requestEmailChange(
    userId: string,
    dto: RequestEmailChangeDto,
  ): Promise<void> {
    const user = await this.userRepository.findOneOrFail({
      where: { id: userId },
    });

    /* Das Passwort dient hier als zweite Bestaetigung fuer einen heiklen
       Schritt. Konten ohne Passwort koennen es nicht liefern; fuer sie
       traegt die angemeldete Sitzung allein. Sie zu sperren waere die
       Alternative — eine Adresse, die sich nie mehr aendern laesst. */
    await assertCurrentPassword(user.passwordHash, dto.password);

    // Check if new email is already in use
    const existingUser = await this.userRepository.findOne({
      where: { email: dto.newEmail.toLowerCase(), id: Not(userId) },
    });
    if (existingUser) {
      throw new ConflictException({
        code: ErrorCodes.USER_EXISTS,
        reason: ErrorReasons.EMAIL_IN_USE,
        message: 'Diese E-Mail-Adresse wird bereits verwendet',
      });
    }

    // Generate verification token
    const token = crypto.randomBytes(32).toString('hex');

    user.pendingEmail = dto.newEmail.toLowerCase();
    user.pendingEmailToken = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');
    user.pendingEmailExpiresAt = new Date(
      Date.now() + EMAIL_CHANGE_EXPIRY_HOURS * 60 * 60 * 1000,
    );
    await this.userRepository.save(user);

    /* Der Link geht an die neue Adresse: erst wer dort Mails empfaengt,
       uebernimmt sie. Bis dahin bleibt die alte Adresse die Anmeldung. Den
       Token selbst nie ins Log — er reicht fuer die Umstellung. */
    const appUrl =
      this.configService.get<string>('APP_URL') || 'http://localhost:3000';
    await this.emailService.sendEmailChangeVerificationEmail({
      to: user.pendingEmail,
      firstName: user.firstName,
      verifyUrl: `${appUrl}/verify-email-change?token=${token}`,
      hoursValid: EMAIL_CHANGE_EXPIRY_HOURS,
    });

    this.logger.log(`Email change requested for user: ${user.id}`);
  }

  /**
   * Verify email change
   */
  async verifyEmailChange(token: string): Promise<User> {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const user = await this.userRepository.findOne({
      where: { pendingEmailToken: tokenHash },
    });

    if (!user) {
      throw new BadRequestException({
        code: ErrorCodes.INVALID_TOKEN,
        reason: ErrorReasons.EMAIL_CHANGE_LINK_INVALID,
        message: 'Ungültiger oder abgelaufener Bestätigungslink',
      });
    }

    if (
      !user.pendingEmailExpiresAt ||
      user.pendingEmailExpiresAt < new Date()
    ) {
      throw new BadRequestException({
        code: ErrorCodes.TOKEN_EXPIRED,
        reason: ErrorReasons.EMAIL_CHANGE_LINK_INVALID,
        message: 'Der Bestätigungslink ist abgelaufen',
      });
    }

    if (!user.pendingEmail) {
      throw new BadRequestException({
        code: ErrorCodes.VALIDATION_ERROR,
        reason: ErrorReasons.NO_PENDING_EMAIL_CHANGE,
        message: 'Keine ausstehende E-Mail-Änderung',
      });
    }

    /* Zwischen Anfrage und Klick kann sich jemand mit der Adresse
       registriert haben; ohne diese Pruefung scheiterte das Speichern am
       Unique-Index mit 500. */
    const taken = await this.userRepository.findOne({
      where: { email: user.pendingEmail, id: Not(user.id) },
    });
    if (taken) {
      throw new ConflictException({
        code: ErrorCodes.USER_EXISTS,
        reason: ErrorReasons.EMAIL_IN_USE,
        message: 'Diese E-Mail-Adresse wird bereits verwendet',
      });
    }

    // Update email
    user.email = user.pendingEmail;
    user.pendingEmail = null;
    user.pendingEmailToken = null;
    user.pendingEmailExpiresAt = null;
    await this.userRepository.save(user);

    this.logger.log(`Email changed for user: ${user.id}`);

    return user;
  }

  /**
   * Get user preferences
   */
  async getPreferences(userId: string): Promise<UserPreferences> {
    const user = await this.userRepository.findOneOrFail({
      where: { id: userId },
    });

    return user.preferences;
  }

  /**
   * Update user preferences
   */
  async updatePreferences(
    userId: string,
    dto: UpdatePreferencesDto,
  ): Promise<UserPreferences> {
    const user = await this.userRepository.findOneOrFail({
      where: { id: userId },
    });

    // Merge preferences
    const currentPreferences = user.preferences || {
      theme: 'system',
      locale: 'de',
      notifications: { email: true, push: true },
    };

    if (dto.theme !== undefined) {
      currentPreferences.theme = dto.theme;
    }
    if (dto.locale !== undefined) {
      currentPreferences.locale = dto.locale;
    }
    if (dto.notifications !== undefined) {
      const { reminders, ...switches } = dto.notifications;
      const current = currentPreferences.notifications;
      currentPreferences.notifications = {
        ...current,
        ...nurGesetzte(switches),
      };
      /* Schalter je Erinnerung zusammenfuehren: die Oberflaeche schickt nur
         den geaenderten. Die alten Hauptschalter (`email`,
         `eventReminders`) aelterer Oberflaechen gelten fuer alle. */
      const legacy = remindersFromLegacyNotificationSwitches(switches);
      if (legacy || reminders) {
        currentPreferences.notifications.reminders = {
          ...normalizeEventReminderSettings(current?.reminders),
          ...(legacy ?? {}),
          ...normalizeEventReminderSettings(reminders),
        };
      }
    }
    if (dto.dashboard !== undefined) {
      currentPreferences.dashboard = {
        widgets: dto.dashboard.widgets,
        // sizes muss mit uebernommen werden, sonst faellt die
        // Kachelanordnung beim naechsten Speichern still zurueck auf
        // die Vorgabegroessen.
        sizes: dto.dashboard.sizes,
      };
    }

    if (dto.onboarding !== undefined) {
      /* Zusammenfuehren statt ersetzen: die Karte schickt nur
         quickStartHidden, die Tour nur ihre Version — wer das Objekt
         austauschte, loeschte jeweils das andere. */
      currentPreferences.onboarding = {
        ...currentPreferences.onboarding,
        ...nurGesetzte(dto.onboarding),
      };
    }

    user.preferences = currentPreferences;
    await this.userRepository.save(user);

    this.logger.log(`Preferences updated for user: ${user.email}`);

    return user.preferences;
  }

  /**
   * Get active sessions (refresh tokens)
   */
  async getSessions(userId: string): Promise<RefreshToken[]> {
    return this.refreshTokenRepository
      .createQueryBuilder('rt')
      .where('rt.user_id = :userId', { userId })
      .andWhere('rt.revoked_at IS NULL')
      .andWhere('rt.expires_at > NOW()')
      .orderBy('rt.created_at', 'DESC')
      .getMany();
  }

  /**
   * Revoke a specific session
   */
  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const result = await this.refreshTokenRepository.update(
      { id: sessionId, userId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );

    if (result.affected === 0) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.SESSION_NOT_FOUND,
        message: 'Session nicht gefunden',
      });
    }

    this.logger.log(`Session revoked: ${sessionId}`);
  }

  /**
   * Revoke all other sessions
   */
  async revokeAllOtherSessions(
    userId: string,
    currentTokenId?: string,
  ): Promise<number> {
    const query = this.refreshTokenRepository
      .createQueryBuilder()
      .update()
      .set({ revokedAt: new Date() })
      .where('userId = :userId AND revokedAt IS NULL', { userId });

    if (currentTokenId) {
      query.andWhere('id != :currentTokenId', { currentTokenId });
    }

    const result = await query.execute();
    this.logger.log(`${result.affected} sessions revoked for user: ${userId}`);

    return result.affected || 0;
  }

  /**
   * Get user by ID with relations
   */
  async getUserById(userId: string): Promise<User> {
    const user = await this.userRepository.findOne({
      where: { id: userId },
      relations: ['userOrganizations', 'userOrganizations.organization'],
    });

    if (!user) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.USER_NOT_FOUND,
        message: 'Benutzer nicht gefunden',
      });
    }

    return user;
  }
}
