import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Organization } from './organization.entity';
import { User } from './user.entity';
import { ContactRequest } from './contact-request.entity';

/** Where the request came from: the in-app support area or a public form. */
export type SupportTicketSource = 'app' | 'website';

/**
 * Delivery to the ticket system:
 * - `pending`: buffered in the outbox, not yet in Zammad
 * - `delivered`: the ticket exists in Zammad (`zammadTicketId` is set)
 * - `mailed`: Zammad stayed unreachable, the request went out by mail
 * - `failed`: neither worked (logged, visible in the monitoring)
 */
export type SupportTicketDeliveryStatus =
  | 'pending'
  | 'delivered'
  | 'mailed'
  | 'failed';

/**
 * A support request that lives as a ticket in Zammad.
 *
 * This row is the only authority on which organization (and which user)
 * a Zammad ticket belongs to. The API token can read every ticket of the
 * Zammad group, so every read goes through this mapping first.
 */
@Entity('support_tickets')
@Index(['organizationId', 'lastActivityAt'])
export class SupportTicket {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** `null` for public forms (website) — never visible in the app. */
  @Column({ name: 'organization_id', type: 'uuid', nullable: true })
  organizationId: string | null;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ name: 'contact_request_id', type: 'uuid', nullable: true })
  contactRequestId: string | null;

  @Column({ type: 'varchar', length: 20 })
  source: SupportTicketSource;

  @Column({ type: 'varchar', length: 255 })
  title: string;

  @Column({ name: 'customer_email', type: 'varchar', length: 255 })
  customerEmail: string;

  @Column({ name: 'zammad_ticket_id', type: 'integer', nullable: true })
  zammadTicketId: number | null;

  @Column({
    name: 'zammad_number',
    type: 'varchar',
    length: 40,
    nullable: true,
  })
  zammadNumber: string | null;

  @Column({ name: 'delivery_status', type: 'varchar', length: 20 })
  deliveryStatus: SupportTicketDeliveryStatus;

  /** Last known Zammad state name (`new`, `open`, `pending reminder`, …). */
  @Column({ type: 'varchar', length: 40, nullable: true })
  state: string | null;

  @Column({ name: 'last_activity_at', type: 'timestamptz' })
  lastActivityAt: Date;

  /**
   * When the Zammad data behind `state`, `lastActivityAt` and
   * `lastPublicSender` was read. A write from an older read (another API
   * instance's cache) never overwrites a newer one.
   */
  @Column({ name: 'state_checked_at', type: 'timestamptz', nullable: true })
  stateCheckedAt: Date | null;

  /** Zammad's `updated_at` at the last sync (articles are reread on change). */
  @Column({ name: 'remote_updated_at', type: 'timestamptz', nullable: true })
  remoteUpdatedAt: Date | null;

  /** Who wrote the newest public article (`answered` in the app). */
  @Column({
    name: 'last_public_sender',
    type: 'varchar',
    length: 10,
    nullable: true,
  })
  lastPublicSender: 'customer' | 'support' | null;

  /** Newest public article of the support team (unread badge). */
  @Column({ name: 'last_agent_article_id', type: 'integer', nullable: true })
  lastAgentArticleId: number | null;

  /** Newest support article the creator got a mail for (idempotency). */
  @Column({ name: 'notified_article_id', type: 'integer', nullable: true })
  notifiedArticleId: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @ManyToOne(() => Organization, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'user_id' })
  user: User | null;

  @ManyToOne(() => ContactRequest, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'contact_request_id' })
  contactRequest: ContactRequest | null;
}
