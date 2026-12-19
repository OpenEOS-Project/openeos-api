import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type NewsletterSubscriberStatus =
  | 'pending'
  | 'confirmed'
  | 'unsubscribed';

/**
 * Anmeldung zum Newsletter auf openeos.de, ohne Benutzerkonto.
 *
 * Double-Opt-in: erst der Link aus der Bestaetigungsmail macht aus
 * `pending` ein Abo. Gespeichert wird nur, was den Nachweis traegt —
 * Adresse, Themen mit Zeitpunkten (`newsletter_topic_consents`), Sprache.
 * Keine IP-Adresse und kein Browser: Nachweis ist der Klick auf den Link
 * an genau diese Adresse (Zeitpunkt der Bestaetigung).
 *
 * Gibt es ein Konto mit derselben Adresse, bleiben beide getrennt; ein
 * kuenftiges Versandwerkzeug muss je Adresse zusammenfassen
 * (`lower(email)`), damit niemand dieselbe Mail doppelt bekommt.
 */
@Entity('newsletter_subscribers')
export class NewsletterSubscriber {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Klein geschrieben gespeichert; eindeutig. */
  @Column({ type: 'varchar', length: 255, unique: true })
  email: string;

  @Column({ type: 'varchar', length: 5, default: 'de' })
  locale: 'de' | 'en';

  /**
   * pending = nie bestaetigt; confirmed = mindestens ein Thema abonniert;
   * unsubscribed = war bestaetigt, hat alle Themen abbestellt.
   */
  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: NewsletterSubscriberStatus;

  /** SHA-256 des Bestaetigungs-Tokens; das Token selbst steht nur in der Mail. */
  @Column({
    name: 'confirm_token_hash',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  confirmTokenHash: string | null;

  @Column({
    name: 'confirm_token_expires_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  confirmTokenExpiresAt: Date | null;

  /** Letzte Anmeldung auf der Website (noch unbestaetigt oder bestaetigt). */
  @Column({
    name: 'requested_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  requestedAt: Date | null;

  /** Erste Bestaetigung (Double-Opt-in). */
  @Column({
    name: 'confirmed_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  confirmedAt: Date | null;

  /** Zuletzt alle Themen abbestellt. */
  @Column({
    name: 'unsubscribed_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  unsubscribedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp with time zone' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp with time zone' })
  updatedAt: Date;
}
