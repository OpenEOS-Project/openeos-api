import {
  Entity,
  Column,
  CreateDateColumn,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Event } from './event.entity';
import { Organization } from './organization.entity';
import { User } from './user.entity';

/**
 * Verlauf der Betriebsart je Veranstaltung (event-operating-mode.ts):
 * Zeitpunkt, Person, alter und neuer Wert. `from_mode` NULL = beim Anlegen
 * gewaehlt. Nur anhaengen, nie aendern; Namen bleiben als Kopie. Der
 * Verlauf der Vorgabe steht in `organization_operating_mode_changes`.
 */
@Entity('event_operating_mode_changes')
@Index(['organizationId', 'createdAt'])
@Index(['eventId'])
export class EventOperatingModeChange {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp with time zone' })
  createdAt: Date;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column({ name: 'event_id', type: 'uuid' })
  eventId: string;

  /** Name der Veranstaltung zum Zeitpunkt des Wechsels. */
  @Column({ name: 'event_name', type: 'varchar', length: 255 })
  eventName: string;

  @Column({ name: 'from_mode', type: 'varchar', length: 20, nullable: true })
  fromMode: string | null;

  @Column({ name: 'to_mode', type: 'varchar', length: 20 })
  toMode: string;

  @Column({ name: 'changed_by_user_id', type: 'uuid', nullable: true })
  changedByUserId: string | null;

  /** Name und E-Mail zum Zeitpunkt der Aenderung. */
  @Column({
    name: 'changed_by_name',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  changedByName: string | null;

  @Column({ name: 'ip_address', type: 'varchar', length: 45, nullable: true })
  ipAddress: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 500, nullable: true })
  userAgent: string | null;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;

  @ManyToOne(() => Event, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'event_id' })
  event: Event;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'changed_by_user_id' })
  changedByUser: User | null;
}
