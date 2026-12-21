import { Column, Entity } from 'typeorm';
import { BaseEntity } from './base.entity';

/**
 * Aktion: Nachlass fuer Organisationen, die ueber den Link eines Partners
 * kommen (`/aktion/<code>`). Einloesungen stehen in `promo_redemptions`; der
 * Nachlass selbst liegt wie jeder andere an der Organisation.
 */
@Entity('promo_campaigns')
export class PromoCampaign extends BaseEntity {
  /** Interner Name, nur fuer Super-Admins. */
  @Column({ type: 'varchar', length: 120 })
  name: string;

  /** Oeffentlich gezeigter Name des Partners. */
  @Column({ name: 'partner_name', type: 'varchar', length: 120 })
  partnerName: string;

  /** Code im Link, klein geschrieben; nach der ersten Einloesung fest. */
  @Column({ type: 'varchar', length: 40, unique: true })
  code: string;

  @Column({ type: 'int' })
  percent: number;

  @Column({ name: 'duration_months', type: 'int' })
  durationMonths: number;

  /** Letzter Tag zum Einloesen (JJJJ-MM-TT, Europe/Berlin). */
  @Column({ name: 'redeemable_until', type: 'date', nullable: true })
  redeemableUntil: string | null;

  @Column({ name: 'max_redemptions', type: 'int', nullable: true })
  maxRedemptions: number | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  /** Nur Organisationen, die noch nie eine Veranstaltung bezahlt haben. */
  @Column({ name: 'new_customers_only', type: 'boolean', default: true })
  newCustomersOnly: boolean;
}
