import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { SupportOutbox } from './support-outbox.entity';

/**
 * A file a customer attached to a new request or a reply. Kept only until
 * Zammad has it: deleted on delivery (with the outbox row for new
 * tickets), otherwise by the nightly retention run (`support_messages`).
 * Stored apart from the outbox payload so the payload stays small and
 * readable.
 */
@Entity('support_attachments')
@Index(['outboxId'])
export class SupportAttachment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'outbox_id', type: 'uuid' })
  outboxId: string;

  @Column({ type: 'varchar', length: 255 })
  filename: string;

  @Column({ name: 'content_type', type: 'varchar', length: 120 })
  contentType: string;

  @Column({ type: 'integer' })
  size: number;

  @Column({ type: 'bytea' })
  data: Buffer;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => SupportOutbox, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'outbox_id' })
  outbox: SupportOutbox;
}
