import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * Bei der Registrierung mitgegebene Aktion, bis sie eingeloest werden kann:
 * mit `organizationId`, sobald die Adresse bestaetigt ist, sonst beim
 * Anlegen der ersten Organisation. Danach faellt die Zeile weg.
 */
@Entity('promo_pending_codes')
export class PromoPendingCode {
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ name: 'campaign_id', type: 'uuid' })
  campaignId: string;

  @Column({ name: 'organization_id', type: 'uuid', nullable: true })
  organizationId: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp with time zone' })
  createdAt: Date;
}
