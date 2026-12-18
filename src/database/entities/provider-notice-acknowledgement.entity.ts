import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Bestaetigte Kenntnisnahme eines Hinweises, den ein Plugin vor der
 * ersten Uebermittlung verlangt (`GET /v1/notices`,
 * `requiresAcknowledgement`), z. B. die Datenschutz-Informationen der
 * Steuerverwaltung. Nur anhaengen: wer, wann, IP, Browser, Fassung und
 * Pruefsumme des angezeigten Textes.
 */
@Entity('provider_notice_acknowledgements')
@Index('IDX_provider_notice_ack_org', [
  'organizationId',
  'provider',
  'noticeId',
])
export class ProviderNoticeAcknowledgement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid', nullable: true })
  organizationId: string | null;

  /** Plugin-Art, z. B. `kassenmeldung`. */
  @Column({ type: 'varchar', length: 30 })
  provider: string;

  @Column({ name: 'notice_id', type: 'varchar', length: 80 })
  noticeId: string;

  @Column({ name: 'notice_version', type: 'varchar', length: 40 })
  noticeVersion: string;

  @Column({ name: 'body_sha256', type: 'varchar', length: 64 })
  bodySha256: string;

  @Column({ type: 'varchar', length: 300 })
  title: string;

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
