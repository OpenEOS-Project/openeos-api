import { Column, Entity, Index } from 'typeorm';

import { BaseEntity } from './base.entity';

/**
 * Mitteilung ueber elektronische Aufzeichnungssysteme (Kassenmeldung,
 * § 146a Abs. 4 AO) — eine Zeile je zu uebermittelnder Mitteilung einer
 * Betriebsstaette (Outbox). Die Uebermittlung macht ein Plugin
 * (`KASSENMELDUNG_PLUGIN_URL`, plugin-protocol v1); der Kern kennt nur das
 * allgemeine Datenmodell in `payload`.
 *
 * Ablauf: `pending` → `submitting` → `submitted` (Referenz der Behoerde,
 * z. B. Transferticket, und Uebertragungsprotokoll in der privaten Ablage)
 * bzw. `failed` (endgueltig, z. B. abgelehnt). `blocked`: wartet auf den
 * Verein (Auftrag, Hinweise, fehlende Angaben). `superseded`: durch eine
 * neuere Fassung derselben Betriebsstaette ersetzt, bevor sie raus ging.
 */
export const TAX_OFFICE_NOTIFICATION_KINDS = [
  'registration',
  'change',
  'deregistration',
] as const;
export type TaxOfficeNotificationKind =
  (typeof TAX_OFFICE_NOTIFICATION_KINDS)[number];

export const TAX_OFFICE_NOTIFICATION_STATUSES = [
  'pending',
  'blocked',
  'submitting',
  'submitted',
  'failed',
  'superseded',
] as const;
export type TaxOfficeNotificationStatus =
  (typeof TAX_OFFICE_NOTIFICATION_STATUSES)[number];

export interface TaxOfficeNotificationIssue {
  severity: 'error' | 'hint';
  code: string;
  field: string;
  message: string;
}

@Entity('tax_office_notifications')
@Index('IDX_tax_office_notifications_org', ['organizationId', 'createdAt'])
@Index('IDX_tax_office_notifications_due', ['status', 'nextAttemptAt'])
export class TaxOfficeNotification extends BaseEntity {
  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  /** Schluessel der Betriebsstaette (Anschrift, `establishmentKey`). */
  @Column({ name: 'establishment_key', type: 'varchar', length: 300 })
  establishmentKey: string;

  @Column({ type: 'varchar', length: 20 })
  kind: TaxOfficeNotificationKind;

  @Column({ type: 'varchar', length: 20 })
  status: TaxOfficeNotificationStatus;

  /** Warum `blocked` (z. B. `mandate_missing`, `notices_unacknowledged`). */
  @Column({
    name: 'blocked_reason',
    type: 'varchar',
    length: 40,
    nullable: true,
  })
  blockedReason: string | null;

  /** Ausloeser (z. B. `system_commissioned`, `tse_changed`, `data_changed`). */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  reasons: string[];

  /** Allgemeine Mitteilung (plugin-protocol `Notification`). */
  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>;

  /** SHA-256 der kanonischen `payload`. */
  @Column({ name: 'payload_hash', type: 'varchar', length: 64 })
  payloadHash: string;

  /** SHA-256 der meldepflichtigen Angaben (Aenderungserkennung). */
  @Column({ name: 'semantic_hash', type: 'varchar', length: 64 })
  semanticHash: string;

  /** Frist (ein Monat nach dem Ereignis, § 146a Abs. 4 AO). */
  @Column({ name: 'due_at', type: 'timestamp with time zone' })
  dueAt: Date;

  @Column({ name: 'attempts', type: 'int', default: 0 })
  attempts: number;

  @Column({
    name: 'next_attempt_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  nextAttemptAt: Date | null;

  @Column({
    name: 'locked_until',
    type: 'timestamp with time zone',
    nullable: true,
  })
  lockedUntil: Date | null;

  @Column({
    name: 'last_error_code',
    type: 'varchar',
    length: 60,
    nullable: true,
  })
  lastErrorCode: string | null;

  @Column({ name: 'last_error_message', type: 'text', nullable: true })
  lastErrorMessage: string | null;

  @Column({
    name: 'last_error_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  lastErrorAt: Date | null;

  /** Pruefergebnisse des Plugins (Fehler und Hinweise). */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  issues: TaxOfficeNotificationIssue[];

  /** Plugin-Name aus `/v1/health`. */
  @Column({ type: 'varchar', length: 20, nullable: true })
  provider: string | null;

  /** Referenz der Behoerde (z. B. Transferticket). */
  @Column({
    name: 'provider_reference',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  providerReference: string | null;

  @Column({
    name: 'provider_submission_id',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  providerSubmissionId: string | null;

  /** Antwort der Behoerde (Codes, Texte, Finanzamt), wie geliefert. */
  @Column({ name: 'provider_response', type: 'jsonb', nullable: true })
  providerResponse: Record<string, unknown> | null;

  /** Testfall: die Behoerde verwirft die Mitteilung. */
  @Column({ name: 'test_mode', type: 'boolean', nullable: true })
  testMode: boolean | null;

  @Column({
    name: 'submitted_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  submittedAt: Date | null;

  /** Uebertragungsprotokoll, relativ zur privaten Ablage. */
  @Column({
    name: 'receipt_path',
    type: 'varchar',
    length: 300,
    nullable: true,
  })
  receiptPath: string | null;

  @Column({
    name: 'receipt_sha256',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  receiptSha256: string | null;

  /** Plattform-Admins ueber Fehler/Fristablauf informiert. */
  @Column({
    name: 'alerted_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  alertedAt: Date | null;

  /**
   * Admins der Organisation an fehlende Angaben erinnert (gesperrt wegen
   * Angaben/Hinweisen, KassenmeldungReminderService).
   */
  @Column({
    name: 'reminded_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  remindedAt: Date | null;

  /** Wer die Mitteilung manuell angestossen hat (sonst automatisch). */
  @Column({ name: 'triggered_by_user_id', type: 'uuid', nullable: true })
  triggeredByUserId: string | null;
}
