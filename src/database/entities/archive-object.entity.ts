import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';

/** What the archived file is. */
export type ArchiveObjectKind =
  | 'tse_export'
  | 'dsfinvk_closing'
  | 'tax_office_receipt';

/**
 * `pending`: waiting for (another) upload attempt; `uploaded`: stored and
 * verified in the object storage; `failed`: needs a human (checksum of the
 * local file does not match the recorded one, key conflict).
 */
export type ArchiveObjectStatus = 'pending' | 'uploaded' | 'failed';

/**
 * A file that must be retained (TSE TAR export, DSFinV-K export of a cash
 * point closing, Kassenmeldung receipt) and its copy in the S3-compatible
 * long-term archive (docs/archive.md). One row per source record.
 *
 * `local_path` is relative to the local storage area (`area`), `object_key`
 * is the full key in the bucket. `retain_until` is the Object Lock date
 * (or the computed end of the retention period without lock).
 */
@Entity('archive_objects')
@Index('UQ_archive_objects_source', ['kind', 'sourceId'], { unique: true })
@Index('IDX_archive_objects_due', ['status', 'nextAttemptAt'])
@Index('IDX_archive_objects_org', ['organizationId', 'createdAt'])
export class ArchiveObject extends BaseEntity {
  @Column({ type: 'varchar', length: 30 })
  kind: ArchiveObjectKind;

  @Column({ name: 'source_id', type: 'uuid' })
  sourceId: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column({ name: 'event_id', type: 'uuid', nullable: true })
  eventId: string | null;

  @Column({
    name: 'period_from',
    type: 'timestamp with time zone',
    nullable: true,
  })
  periodFrom: Date | null;

  @Column({
    name: 'period_to',
    type: 'timestamp with time zone',
    nullable: true,
  })
  periodTo: Date | null;

  @Column({ type: 'varchar', length: 40 })
  area: string;

  @Column({ name: 'local_path', type: 'text' })
  localPath: string;

  @Column({ name: 'object_key', type: 'text' })
  objectKey: string;

  @Column({ type: 'varchar', length: 255 })
  bucket: string;

  @Column({ type: 'char', length: 64, nullable: true })
  sha256: string | null;

  @Column({ name: 'size_bytes', type: 'bigint', nullable: true })
  sizeBytes: string | null;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status: ArchiveObjectStatus;

  @Column({ type: 'int', default: 0 })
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

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @Column({
    name: 'uploaded_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  uploadedAt: Date | null;

  @Column({
    name: 'retain_until',
    type: 'timestamp with time zone',
    nullable: true,
  })
  retainUntil: Date | null;

  @Column({ name: 'lock_mode', type: 'varchar', length: 20, nullable: true })
  lockMode: string | null;

  @Column({ name: 'version_id', type: 'varchar', length: 255, nullable: true })
  versionId: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  etag: string | null;

  @Column({
    name: 'local_deleted_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  localDeletedAt: Date | null;
}
