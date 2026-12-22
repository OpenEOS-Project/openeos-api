import { Entity, Column, OneToMany, Index } from 'typeorm';
import { SoftDeleteEntity } from './base.entity';
import { UserOrganization } from './user-organization.entity';
import { RefreshToken } from './refresh-token.entity';
import { Invitation } from './invitation.entity';
import { Order } from './order.entity';
import { Payment } from './payment.entity';
import { StockMovement } from './stock-movement.entity';
import { InventoryCount } from './inventory-count.entity';
import { AdminAuditLog } from './admin-audit-log.entity';
import { TrustedDevice } from './trusted-device.entity';
import { EmailOtp } from './email-otp.entity';

export enum TwoFactorMethod {
  TOTP = 'totp',
  EMAIL = 'email',
}

export interface UserPreferences {
  theme: 'light' | 'dark' | 'system';
  locale: 'de' | 'en';
  notifications: {
    /**
     * @deprecated Hat nur die Erinnerungen zu Veranstaltungen gesteuert und
     * wird nicht mehr gelesen; steckt jetzt in `reminders`. Aeltere
     * Oberflaechen schicken ihn noch — dann gilt er fuer alle Erinnerungen.
     */
    email: boolean;
    /** @deprecated Es gibt keine Push-Benachrichtigungen; nicht mehr angezeigt. */
    push: boolean;
    /** @deprecated Wie `email`, siehe `reminders`. */
    eventReminders?: boolean;
    /**
     * Erinnerungen zu Veranstaltungen per E-Mail, je Mail ein Schalter (nur
     * Admins bekommen sie). Fehlt ein Wert, ist die Mail an.
     */
    reminders?: {
      /** Checkliste eine Woche vor dem Fest. */
      weekBefore?: boolean;
      /** Erinnerung am Tag vor dem Verkaufsstart. */
      dayBefore?: boolean;
      /** Rückblick nach dem Fest. */
      afterEvent?: boolean;
      /** „Noch nicht freigeschaltet“ (nur mit Abrechnung). */
      notBooked?: boolean;
    };
  };
  dashboard?: {
    /** Ordered list of enabled dashboard widget ids */
    widgets: string[];
    /** Kachelgrößen im 12-Spalten-Raster; ohne Eintrag gilt die Vorgabe */
    sizes?: { id: string; w: number; h: number }[];
  };
  /**
   * Was der Nutzer beim Einstieg schon gesehen hat.
   *
   * Der Fortschritt der Einrichtung steht bewusst NICHT hier — der wird
   * aus den echten Daten abgeleitet. Hier steht nur, was sich sonst
   * nirgends ablesen liesse: ob jemand die Tour beendet und ob er die
   * Checkliste weggeklickt hat.
   */
  onboarding?: {
    /** Version der zuletzt abgeschlossenen Tour; erlaubt es, sie bei
     *  groesseren Umbauten erneut zu zeigen. */
    tourVersion?: number;
    tourCompletedAt?: string;
    quickStartHidden?: boolean;
    /** Datum des neuesten Changelog-Eintrags, den der Benutzer gesehen
     *  hat (JJJJ-MM-TT). Alles Neuere zeigt das Fenster beim Anmelden. */
    lastSeenChangelog?: string;
  };
}

@Entity('users')
@Index(['email'], { unique: true })
export class User extends SoftDeleteEntity {
  @Column({ type: 'varchar', length: 255, unique: true })
  email: string;

  /** Leer bei Konten, die sich nur per Anmeldelink anmelden. */
  @Column({
    name: 'password_hash',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  passwordHash: string | null;

  /**
   * Beim ersten Anmeldelink ist das Passwort der Registrierung entfallen
   * (siehe AuthService.consumeLoginMagicLink). Solange gesetzt, bittet die
   * Oberflaeche um ein neues; leer nach dem Setzen oder Wegklicken.
   */
  @Column({
    name: 'password_dropped_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  passwordDroppedAt: Date | null;

  @Column({ name: 'first_name', type: 'varchar', length: 100 })
  firstName: string;

  @Column({ name: 'last_name', type: 'varchar', length: 100 })
  lastName: string;

  @Column({ name: 'avatar_url', type: 'varchar', length: 500, nullable: true })
  avatarUrl: string | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @Column({ name: 'is_superadmin', type: 'boolean', default: false })
  isSuperAdmin: boolean;

  @Column({
    name: 'email_verified_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  emailVerifiedAt: Date | null;

  @Column({
    name: 'last_login_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  lastLoginAt: Date | null;

  @Column({ name: 'failed_login_attempts', type: 'int', default: 0 })
  failedLoginAttempts: number;

  @Column({
    name: 'locked_until',
    type: 'timestamp with time zone',
    nullable: true,
  })
  lockedUntil: Date | null;

  @Column({
    name: 'password_reset_token',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  passwordResetToken: string | null;

  @Column({
    name: 'password_reset_expires_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  passwordResetExpiresAt: Date | null;

  @Column({
    name: 'email_verification_token',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  emailVerificationToken: string | null;

  @Column({
    name: 'email_verification_expires_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  emailVerificationExpiresAt: Date | null;

  // 2FA Fields
  @Column({ name: 'two_factor_enabled', type: 'boolean', default: false })
  twoFactorEnabled: boolean;

  @Column({
    name: 'two_factor_method',
    type: 'enum',
    enum: TwoFactorMethod,
    enumName: 'two_factor_method',
    nullable: true,
  })
  twoFactorMethod: TwoFactorMethod | null;

  @Column({ name: 'two_factor_secret_encrypted', type: 'text', nullable: true })
  twoFactorSecretEncrypted: string | null;

  @Column({
    name: 'two_factor_backup_codes_hash',
    type: 'text',
    nullable: true,
  })
  twoFactorBackupCodesHash: string | null;

  // User Preferences
  @Column({
    type: 'jsonb',
    default: {
      theme: 'system',
      locale: 'de',
      notifications: { email: true, push: true },
    },
  })
  preferences: UserPreferences;

  /**
   * @deprecated Altbestand: eine einzige Einwilligung in „Neuigkeiten zu
   * OpenEOS“. Seit den Newsletter-Themen steht der Nachweis je Thema in
   * `newsletter_topic_consents` (Migration 1846200000000 hat ihn dorthin
   * uebernommen). Die Spalte wird nicht mehr geschrieben und bleibt nur,
   * damit ein laufender alter API-Prozess beim Ausrollen nicht an einer
   * fehlenden Spalte scheitert; sie faellt in einem spaeteren Release weg.
   */
  @Column({
    name: 'newsletter_opt_in_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  newsletterOptInAt: Date | null;

  /** @deprecated Altbestand, siehe `newsletterOptInAt`. */
  @Column({
    name: 'newsletter_opt_out_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  newsletterOptOutAt: Date | null;

  /**
   * Einmaliger Newsletter-Hinweis nach der Anmeldung beantwortet oder
   * weggeklickt („Nicht jetzt“). Danach erscheint er nie wieder.
   */
  @Column({
    name: 'newsletter_prompt_dismissed_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  newsletterPromptDismissedAt: Date | null;

  /**
   * Geplante Kontoloeschung: Der Benutzer hat sein Konto geloescht und war
   * einziges Mitglied einer Organisation. Bis zu diesem Termin (der
   * endgueltigen Loeschung der Organisation) kann er sich anmelden und
   * exportieren, aber nichts anlegen und keiner Organisation beitreten.
   */
  @Column({
    name: 'deletion_due_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  deletionDueAt: Date | null;

  /**
   * Eigene Obergrenze fuer Organisationen (Anlegen und Einladungen
   * annehmen). NULL: es gilt ORGANIZATIONS_PER_USER_LIMIT; 0: unbegrenzt.
   * Setzt nur ein Super-Admin, etwa im Support-Fall.
   */
  @Column({ name: 'organization_limit', type: 'int', nullable: true })
  organizationLimit: number | null;

  // Pending Email Change
  @Column({
    name: 'pending_email',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  pendingEmail: string | null;

  @Column({
    name: 'pending_email_token',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  pendingEmailToken: string | null;

  @Column({
    name: 'pending_email_expires_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  pendingEmailExpiresAt: Date | null;

  // Relations
  @OneToMany(() => UserOrganization, (userOrg) => userOrg.user)
  userOrganizations: UserOrganization[];

  @OneToMany(() => RefreshToken, (token) => token.user)
  refreshTokens: RefreshToken[];

  @OneToMany(() => Invitation, (invitation) => invitation.invitedByUser)
  sentInvitations: Invitation[];

  @OneToMany(() => Order, (order) => order.createdByUser)
  createdOrders: Order[];

  @OneToMany(() => Payment, (payment) => payment.processedByUser)
  processedPayments: Payment[];

  @OneToMany(() => StockMovement, (movement) => movement.createdByUser)
  stockMovements: StockMovement[];

  @OneToMany(() => InventoryCount, (count) => count.createdByUser)
  createdInventoryCounts: InventoryCount[];

  @OneToMany(() => InventoryCount, (count) => count.completedByUser)
  completedInventoryCounts: InventoryCount[];

  @OneToMany(() => AdminAuditLog, (log) => log.adminUser)
  adminAuditLogs: AdminAuditLog[];

  @OneToMany(() => TrustedDevice, (device) => device.user)
  trustedDevices: TrustedDevice[];

  @OneToMany(() => EmailOtp, (otp) => otp.user)
  emailOtps: EmailOtp[];

  // Helper methods
  get fullName(): string {
    return `${this.firstName} ${this.lastName}`;
  }

  isLocked(): boolean {
    return this.lockedUntil !== null && this.lockedUntil > new Date();
  }
}
