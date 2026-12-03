import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { SupportTicket } from './support-ticket.entity';
import { User } from './user.entity';

export type SupportOutboxKind = 'create' | 'reply';
/**
 * `mailed`: Zammad stayed unreachable, the text went to the support address
 * by mail instead; `failed`: that did not work either. Both rows are kept so
 * the app can still show the message.
 */
export type SupportOutboxStatus =
  | 'pending'
  | 'sending'
  | 'mailed'
  | 'failed'
  /** reply delivered; kept (without text) for the author attribution */
  | 'done';

/**
 * Buffer for writes to Zammad. Every new ticket and every reply goes
 * through here first, so nothing is lost while Zammad is unreachable; the
 * row is deleted once Zammad has it.
 */
@Entity('support_outbox')
@Index(['status', 'nextAttemptAt'])
export class SupportOutbox {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'ticket_id', type: 'uuid' })
  ticketId: string;

  @Column({ type: 'varchar', length: 10 })
  kind: SupportOutboxKind;

  /** create: the Zammad ticket body; reply: `{ body }`. */
  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ type: 'varchar', length: 10, default: 'pending' })
  status: SupportOutboxStatus;

  @Column({ type: 'integer', default: 0 })
  attempts: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz' })
  nextAttemptAt: Date;

  /** While `sending`: until when the claim holds (crash recovery). */
  @Column({ name: 'locked_until', type: 'timestamptz', nullable: true })
  lockedUntil: Date | null;

  /**
   * The last attempt may have reached Zammad (timeout, 5xx). The next
   * attempt checks Zammad first instead of sending a duplicate.
   */
  @Column({ type: 'boolean', default: false })
  uncertain: boolean;

  /** reply: the article is in Zammad, only reopening is still due. */
  @Column({ name: 'article_done', type: 'boolean', default: false })
  articleDone: boolean;

  /** reply: the Zammad article, once posted. */
  @Column({ name: 'zammad_article_id', type: 'integer', nullable: true })
  zammadArticleId: number | null;

  @Column({ name: 'first_attempt_at', type: 'timestamptz', nullable: true })
  firstAttemptAt: Date | null;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => SupportTicket, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ticket_id' })
  ticket: SupportTicket;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'user_id' })
  user: User | null;
}
