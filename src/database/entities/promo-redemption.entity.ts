import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Organization } from './organization.entity';
import { PromoCampaign } from './promo-campaign.entity';

/**
 * Eingeloeste Aktion, hoechstens eine je Organisation. Haelt fest, was bei
 * der Einloesung gewaehrt wurde.
 */
@Entity('promo_redemptions')
@Index(['organizationId'], { unique: true })
@Index(['campaignId', 'createdAt'])
export class PromoRedemption {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'campaign_id', type: 'uuid' })
  campaignId: string;

  @ManyToOne(() => PromoCampaign, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'campaign_id' })
  campaign?: PromoCampaign;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization?: Organization;

  /** Wer eingeloest hat; leer nach endgueltiger Loeschung. */
  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId: string | null;

  @Column({ type: 'int' })
  percent: number;

  /** Letzter Tag des Nachlasses (JJJJ-MM-TT, Zeitzone der Organisation). */
  @Column({ name: 'valid_until', type: 'date' })
  validUntil: string;

  /** Vom Super-Admin zurueckgenommen (Nachlass der Organisation entfernt). */
  @Column({
    name: 'revoked_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  revokedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp with time zone' })
  createdAt: Date;
}
