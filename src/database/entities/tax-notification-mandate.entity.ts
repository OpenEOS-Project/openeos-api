import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Auftrag an OpenEOS, die Mitteilung ueber elektronische
 * Aufzeichnungssysteme (§ 146a Abs. 4 AO) fuer die Organisation an das
 * Finanzamt zu uebermitteln (Entscheidung 2026-11-30).
 *
 * Nur anhaengen, nie aendern: jede Erteilung und jeder Widerruf ist eine
 * eigene Zeile mit Benutzer, Zeitpunkt, IP-Adresse, Browser und der
 * Fassung samt Wortlaut des bestaetigten Textes. Der aktuelle Stand ist die
 * neueste Zeile der Organisation. Wie bei `legal_acceptances` setzen die
 * Fremdschluessel beim Loeschen nur auf NULL — E-Mail-Adresse und
 * Organisationsname von damals bleiben als Nachweis stehen.
 */
export const TAX_NOTIFICATION_MANDATE_ACTIONS = ['granted', 'revoked'] as const;
export type TaxNotificationMandateAction =
  (typeof TAX_NOTIFICATION_MANDATE_ACTIONS)[number];

export const TAX_NOTIFICATION_MANDATE_CONTEXTS = [
  'purchase',
  'settings',
] as const;
export type TaxNotificationMandateContext =
  (typeof TAX_NOTIFICATION_MANDATE_CONTEXTS)[number];

@Entity('tax_notification_mandates')
@Index('IDX_tax_notification_mandates_org', ['organizationId', 'createdAt'])
export class TaxNotificationMandate {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid', nullable: true })
  organizationId: string | null;

  @Column({
    name: 'organization_name',
    type: 'varchar',
    length: 200,
    nullable: true,
  })
  organizationName: string | null;

  @Column({ type: 'varchar', length: 10 })
  action: TaxNotificationMandateAction;

  /** Fassung des Auftragstextes (YYYY-MM-DD). */
  @Column({ type: 'varchar', length: 10 })
  version: string;

  /** Wortlaut, wie er bestaetigt bzw. widerrufen wurde. */
  @Column({ type: 'text' })
  text: string;

  @Column({ type: 'varchar', length: 20 })
  context: TaxNotificationMandateContext;

  /** Beim Kauf: die Veranstaltung, deren Kaufdialog den Auftrag erteilt hat. */
  @Column({ name: 'event_id', type: 'uuid', nullable: true })
  eventId: string | null;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ name: 'user_email', type: 'varchar', length: 255 })
  userEmail: string;

  @Column({ name: 'ip_address', type: 'varchar', length: 45, nullable: true })
  ipAddress: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 500, nullable: true })
  userAgent: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp with time zone' })
  createdAt: Date;
}
