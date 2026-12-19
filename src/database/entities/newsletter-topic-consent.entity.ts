import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import type {
  NewsletterSource,
  NewsletterTopic,
} from '../../modules/newsletter/newsletter-topics';
import { NewsletterSubscriber } from './newsletter-subscriber.entity';
import { User } from './user.entity';

/**
 * Nachweis der Einwilligung je Newsletter-Thema (Art. 7 Abs. 1 DSGVO).
 *
 * Gehoert entweder zu einem Benutzerkonto (`userId`) oder zu einer
 * Anmeldung auf der Website (`subscriberId`), nie zu beidem. Einwilligung
 * und Widerruf werden nicht ueberschrieben, sondern je mit Zeitpunkt und
 * Herkunft gespeichert; abonniert ist ein Thema, wenn die Einwilligung
 * juenger ist als der Widerruf.
 *
 * - `requestedAt`: Anmeldung auf der Website, noch unbestaetigt
 *   (Double-Opt-in). Bei Konten leer — dort bestaetigt die verifizierte
 *   Adresse.
 * - `optedInAt`: ab hier gilt die Einwilligung (Konto: Zeitpunkt der
 *   Einwilligung; Website: Zeitpunkt der Bestaetigung).
 */
@Entity('newsletter_topic_consents')
@Index(['userId', 'topic'], { unique: true, where: '"user_id" IS NOT NULL' })
@Index(['subscriberId', 'topic'], {
  unique: true,
  where: '"subscriber_id" IS NOT NULL',
})
export class NewsletterTopicConsent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @Column({ name: 'subscriber_id', type: 'uuid', nullable: true })
  subscriberId: string | null;

  @ManyToOne(() => NewsletterSubscriber, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'subscriber_id' })
  subscriber?: NewsletterSubscriber;

  @Column({ type: 'varchar', length: 32 })
  topic: NewsletterTopic;

  @Column({
    name: 'requested_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  requestedAt: Date | null;

  @Column({
    name: 'opted_in_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  optedInAt: Date | null;

  @Column({
    name: 'opt_in_source',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  optInSource: NewsletterSource | null;

  @Column({
    name: 'opted_out_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  optedOutAt: Date | null;

  @Column({
    name: 'opt_out_source',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  optOutSource: NewsletterSource | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp with time zone' })
  updatedAt: Date;
}
