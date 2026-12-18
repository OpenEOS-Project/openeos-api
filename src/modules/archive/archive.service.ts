import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { readFile, stat, unlink } from 'fs/promises';
import { resolve } from 'path';
import { DataSource } from 'typeorm';

import { CronLockService } from '../../common/redis/cron-lock.service';
import { isInsideDir } from '../../common/storage/private-storage';
import type {
  ArchiveObject,
  ArchiveObjectKind,
} from '../../database/entities/archive-object.entity';
import { rowsOf } from '../tse/tse-sql.util';
import { ArchiveConfig, type ArchiveArea } from './archive.config.service';
import { retainUntil } from './archive.config';
import { S3Error, sha256Hex, type ObjectLockMode } from './s3-client';

/** Rows discovered per source and run (backfill goes on in the next run). */
const DISCOVER_BATCH = 500;
/** Uploads per run. */
const UPLOAD_BATCH = 100;
/** A claimed row is skipped by other instances for this long. */
const CLAIM_MS = 15 * 60_000;
/** Retry backoff: 5 min, 10, 20, … capped at 12 h. */
const BACKOFF_BASE_MS = 5 * 60_000;
const BACKOFF_MAX_MS = 12 * 3600_000;
/** Log an error (instead of a warning) from this attempt on. */
const ALERT_AFTER_ATTEMPTS = 5;

export function backoffMs(attempts: number): number {
  return Math.min(
    BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1),
    BACKOFF_MAX_MS,
  );
}

interface Source {
  kind: ArchiveObjectKind;
  area: ArchiveArea;
  contentType: string;
  /** Source rows with a stored file and no archive row yet. */
  sql: string;
  /** Mark the source row as archived (optional). */
  markSql?: string;
}

interface DiscoveredRow {
  source_id: string;
  organization_id: string;
  event_id: string | null;
  local_path: string;
  sha256: string | null;
  size_bytes: string | null;
  period_from: Date | null;
  period_to: Date | null;
  reference_at: Date;
}

/*
 * Files that must be retained. Test/training data is included on purpose
 * where it is part of the fiscal record (training receipts are signed on the
 * live TSE); only Kassenmeldungen sent in test mode are skipped.
 */
const SOURCES: Source[] = [
  {
    kind: 'tse_export',
    area: 'fiscal',
    contentType: 'application/x-tar',
    sql: `
      SELECT e.id AS source_id, e.organization_id, u.trigger_event_id AS event_id,
             e.file_path AS local_path, e.sha256, e.size_bytes::text AS size_bytes,
             e.period_from, e.period_to,
             COALESCE(e.period_to, e.downloaded_at, e.created_at) AS reference_at
        FROM tse_exports e
        LEFT JOIN tse_units u ON u.id = e.tse_unit_id
       WHERE e.status = 'downloaded' AND e.file_path IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM archive_objects a
                          WHERE a.kind = 'tse_export' AND a.source_id = e.id)
       ORDER BY e.created_at
       LIMIT $1`,
    markSql: `UPDATE tse_exports SET archived_at = $2, archive_ref = $3
               WHERE id = $1 AND archived_at IS NULL`,
  },
  {
    kind: 'dsfinvk_closing',
    area: 'fiscal',
    contentType: 'application/zip',
    sql: `
      SELECT c.id AS source_id, c.organization_id, NULL::uuid AS event_id,
             c.export_file_path AS local_path, c.export_sha256 AS sha256,
             c.export_size_bytes::text AS size_bytes,
             c.period_from, c.period_to,
             c.business_date::timestamptz AS reference_at
        FROM cash_point_closings c
       WHERE c.export_file_path IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM archive_objects a
                          WHERE a.kind = 'dsfinvk_closing' AND a.source_id = c.id)
       ORDER BY c.created_at
       LIMIT $1`,
    markSql: `UPDATE cash_point_closings SET archived_at = $2, archive_ref = $3
               WHERE id = $1 AND archived_at IS NULL`,
  },
  {
    kind: 'tax_office_receipt',
    area: 'tax-office-notifications',
    contentType: 'application/pdf',
    sql: `
      SELECT n.id AS source_id, n.organization_id, NULL::uuid AS event_id,
             n.receipt_path AS local_path, n.receipt_sha256 AS sha256,
             NULL::text AS size_bytes, NULL::timestamptz AS period_from,
             n.submitted_at AS period_to,
             COALESCE(n.submitted_at, n.created_at) AS reference_at
        FROM tax_office_notifications n
       WHERE n.receipt_path IS NOT NULL AND n.test_mode IS NOT TRUE
         AND NOT EXISTS (SELECT 1 FROM archive_objects a
                          WHERE a.kind = 'tax_office_receipt' AND a.source_id = n.id)
       ORDER BY n.created_at
       LIMIT $1`,
  },
];

const sourceOf = (kind: ArchiveObjectKind) =>
  SOURCES.find((s) => s.kind === kind)!;

/** Row as read with raw SQL (snake_case). */
interface ArchiveRow {
  id: string;
  kind: ArchiveObjectKind;
  source_id: string;
  organization_id: string;
  event_id: string | null;
  period_from: Date | null;
  period_to: Date | null;
  area: ArchiveArea;
  local_path: string;
  object_key: string;
  sha256: string | null;
  size_bytes: string | null;
  status: ArchiveObject['status'];
  attempts: number;
  retain_until: Date | null;
  local_deleted_at: Date | null;
}

export interface ArchiveRunReport {
  discovered: number;
  uploaded: number;
  failed: number;
  localDeleted: number;
}

/**
 * Long-term archive in S3-compatible object storage (docs/archive.md).
 *
 * Off unless `ARCHIVE_S3_*` is configured. Every 10 minutes one instance
 * (Redis cron lock):
 * 1. discovers retained files without an archive row (this is also the
 *    backfill for files that existed before the archive was switched on),
 * 2. uploads due rows: local SHA-256 must match the recorded one, PUT with
 *    Object Lock (retain until end of year + N), then HEAD to verify size
 *    and checksum; failures retry with backoff,
 * 3. optionally (`ARCHIVE_KEEP_LOCAL=false`) removes verified local copies.
 *
 * Downloads read the local file first and fall back to the archive
 * (`read`). Nothing is ever deleted from the bucket.
 */
@Injectable()
export class ArchiveService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ArchiveService.name);
  private running = false;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: ArchiveConfig,
    private readonly cronLock: CronLockService,
  ) {}

  get enabled(): boolean {
    return this.config.settings !== null;
  }

  onApplicationBootstrap(): void {
    if (!this.enabled) return;
    const s = this.config.settings!;
    this.logger.log(
      `Archive storage on: bucket ${s.bucket} at ${s.endpoint} (Object Lock ${s.objectLock}, ${s.retentionYears} years, keep local ${s.keepLocal})`,
    );
    // Not awaited: a slow or unreachable endpoint must not delay the start.
    void this.checkBucket();
  }

  /** Logs whether the bucket's Object Lock matches the configuration. */
  async checkBucket(): Promise<void> {
    const s = this.config.settings;
    if (!s) return;
    try {
      const lock = await this.config.client().getObjectLockConfiguration();
      if (s.objectLock !== 'off' && !lock.enabled) {
        this.logger.error(
          `Archive bucket ${s.bucket} has no Object Lock, but ARCHIVE_OBJECT_LOCK=${s.objectLock} – uploads will fail. Object Lock can only be switched on when a bucket is created (docs/archive.md).`,
        );
      } else if (s.objectLock === 'off' && !lock.enabled) {
        this.logger.warn(
          `Archive bucket ${s.bucket} has no Object Lock – archived files are not write-protected (GoBD). See docs/archive.md.`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Archive bucket check failed: ${(error as Error).message}`,
      );
    }
  }

  @Cron('*/10 * * * *', { name: 'archive-sync' })
  async cronJob(): Promise<void> {
    if (!this.enabled) return;
    await this.cronLock.runExclusive(
      'archive-sync',
      async () => {
        await this.runOnce();
      },
      new Date(),
      { quiet: true },
    );
  }

  /** One full pass (discover, upload, prune). Never throws. */
  async runOnce(now: Date = new Date()): Promise<ArchiveRunReport> {
    const report: ArchiveRunReport = {
      discovered: 0,
      uploaded: 0,
      failed: 0,
      localDeleted: 0,
    };
    if (!this.enabled || this.running) return report;
    this.running = true;
    try {
      report.discovered = await this.discover();
      const due = await this.claimDue(now);
      for (const row of due) {
        if (await this.upload(row, now)) report.uploaded++;
        else report.failed++;
      }
      if (!this.config.settings!.keepLocal) {
        report.localDeleted = await this.pruneLocal(now);
      }
      if (report.discovered || report.uploaded || report.failed) {
        this.logger.log(
          `Archive run: ${report.discovered} new, ${report.uploaded} uploaded, ${report.failed} failed, ${report.localDeleted} local copies removed`,
        );
      }
    } catch (error) {
      this.logger.error(`Archive run failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
    return report;
  }

  // ------------------------------------------------------------ discover

  async discover(): Promise<number> {
    const s = this.config.settings!;
    let created = 0;
    for (const source of SOURCES) {
      const rows = rowsOf<DiscoveredRow>(
        await this.dataSource.query(source.sql, [DISCOVER_BATCH]),
      );
      for (const row of rows) {
        const reference = new Date(row.reference_at);
        const inserted = rowsOf<{ id: string }>(
          await this.dataSource.query(
            `INSERT INTO archive_objects
               (kind, source_id, organization_id, event_id, period_from, period_to,
                area, local_path, object_key, bucket, sha256, size_bytes,
                status, next_attempt_at, retain_until)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'pending', NULL, $13)
             ON CONFLICT (kind, source_id) DO NOTHING
             RETURNING id`,
            [
              source.kind,
              row.source_id,
              row.organization_id,
              row.event_id,
              row.period_from,
              row.period_to,
              source.area,
              row.local_path,
              this.config.objectKey(source.area, row.local_path),
              s.bucket,
              row.sha256,
              row.size_bytes,
              retainUntil(reference, s.retentionYears),
            ],
          ),
        );
        created += inserted.length;
      }
    }
    return created;
  }

  private async claimDue(now: Date): Promise<ArchiveRow[]> {
    return rowsOf<ArchiveRow>(
      await this.dataSource.query(
        `UPDATE archive_objects SET locked_until = $2
          WHERE id IN (
            SELECT id FROM archive_objects
             WHERE status = 'pending'
               AND (next_attempt_at IS NULL OR next_attempt_at <= $1)
               AND (locked_until IS NULL OR locked_until < $1)
             ORDER BY created_at
             LIMIT $3
             FOR UPDATE SKIP LOCKED)
          RETURNING *`,
        [now, new Date(now.getTime() + CLAIM_MS), UPLOAD_BATCH],
      ),
    );
  }

  // -------------------------------------------------------------- upload

  /** Uploads one row; `true` when it is stored and verified. */
  async upload(row: ArchiveRow, now: Date = new Date()): Promise<boolean> {
    const s = this.config.settings!;
    const client = this.config.client();
    try {
      const full = this.localFile(row.area, row.local_path);
      if (!full) {
        return await this.permanentFailure(
          row,
          'local path outside its storage area',
        );
      }
      let data: Buffer;
      try {
        data = await readFile(full);
      } catch (error) {
        throw new Error(
          `local file missing (${(error as NodeJS.ErrnoException).code ?? 'error'})`,
        );
      }
      const digest = sha256Hex(data);
      if (row.sha256 && row.sha256.trim() !== digest) {
        // Never archive a file that differs from what was recorded.
        return await this.permanentFailure(
          row,
          `checksum mismatch: local ${digest}, recorded ${row.sha256}`,
        );
      }
      if (row.size_bytes !== null && Number(row.size_bytes) !== data.length) {
        return await this.permanentFailure(
          row,
          `size mismatch: local ${data.length}, recorded ${row.size_bytes}`,
        );
      }

      const retain = row.retain_until
        ? new Date(row.retain_until)
        : retainUntil(row.period_to ?? now, s.retentionYears);
      const existing = await client.headObject(row.object_key);
      if (existing) {
        if (existing.metadata.sha256 !== digest) {
          return await this.permanentFailure(
            row,
            `object ${row.object_key} already exists with another checksum`,
          );
        }
      } else {
        await client.putObject({
          key: row.object_key,
          body: data,
          contentType: sourceOf(row.kind).contentType,
          metadata: {
            sha256: digest,
            kind: row.kind,
            'organization-id': row.organization_id,
            'source-id': row.source_id,
            ...(row.event_id ? { 'event-id': row.event_id } : {}),
            ...(row.period_from
              ? { 'period-from': new Date(row.period_from).toISOString() }
              : {}),
            ...(row.period_to
              ? { 'period-to': new Date(row.period_to).toISOString() }
              : {}),
          },
          lock:
            s.objectLock === 'off'
              ? undefined
              : {
                  mode: s.objectLock.toUpperCase() as ObjectLockMode,
                  retainUntil: retain,
                },
        });
      }
      const head = await client.headObject(row.object_key);
      if (
        !head ||
        head.size !== data.length ||
        head.metadata.sha256 !== digest
      ) {
        throw new Error('verification after upload failed (size or checksum)');
      }

      const uploadedAt = new Date();
      await this.dataSource.query(
        `UPDATE archive_objects
            SET status = 'uploaded', sha256 = $2, size_bytes = $3, uploaded_at = $4,
                retain_until = $5, lock_mode = $6, version_id = $7, etag = $8,
                attempts = attempts + 1, last_error = NULL, next_attempt_at = NULL,
                locked_until = NULL, updated_at = now()
          WHERE id = $1`,
        [
          row.id,
          digest,
          String(data.length),
          uploadedAt,
          head.retainUntil ?? retain,
          head.lockMode ??
            (s.objectLock === 'off' ? null : s.objectLock.toUpperCase()),
          head.versionId,
          head.etag,
        ],
      );
      const mark = sourceOf(row.kind).markSql;
      if (mark) {
        await this.dataSource.query(mark, [
          row.source_id,
          uploadedAt,
          this.config.archiveRef(row.object_key, row.id),
        ]);
      }
      return true;
    } catch (error) {
      await this.retryLater(row, error, now);
      return false;
    }
  }

  private async retryLater(
    row: ArchiveRow,
    error: unknown,
    now: Date,
  ): Promise<void> {
    const attempts = (row.attempts ?? 0) + 1;
    const message =
      error instanceof S3Error || error instanceof Error
        ? error.message
        : String(error);
    await this.dataSource.query(
      `UPDATE archive_objects
          SET attempts = $2, last_error = $3, next_attempt_at = $4,
              locked_until = NULL, updated_at = now()
        WHERE id = $1`,
      [
        row.id,
        attempts,
        message.slice(0, 1000),
        new Date(now.getTime() + backoffMs(attempts)),
      ],
    );
    const text = `Archiving ${row.kind} ${row.source_id} failed (attempt ${attempts}): ${message}`;
    if (attempts >= ALERT_AFTER_ATTEMPTS) this.logger.error(text);
    else this.logger.warn(text);
  }

  private async permanentFailure(
    row: ArchiveRow,
    message: string,
  ): Promise<false> {
    await this.dataSource.query(
      `UPDATE archive_objects
          SET status = 'failed', attempts = attempts + 1, last_error = $2,
              next_attempt_at = NULL, locked_until = NULL, updated_at = now()
        WHERE id = $1`,
      [row.id, message.slice(0, 1000)],
    );
    this.logger.error(
      `Archiving ${row.kind} ${row.source_id} needs attention: ${message}`,
    );
    return false;
  }

  // -------------------------------------------------------- local copies

  /**
   * `ARCHIVE_KEEP_LOCAL=false`: removes local copies of verified uploads.
   * TSE exports only once they are deleted at the TSE provider (the export
   * job checks the local file before it deletes there).
   */
  async pruneLocal(now: Date = new Date()): Promise<number> {
    const rows = rowsOf<ArchiveRow>(
      await this.dataSource.query(
        `SELECT a.* FROM archive_objects a
           LEFT JOIN tse_exports e ON a.kind = 'tse_export' AND e.id = a.source_id
          WHERE a.status = 'uploaded' AND a.local_deleted_at IS NULL
            AND (a.kind <> 'tse_export' OR e.remote_deleted_at IS NOT NULL)
          ORDER BY a.uploaded_at
          LIMIT $1`,
        [UPLOAD_BATCH],
      ),
    );
    let removed = 0;
    for (const row of rows) {
      const full = this.localFile(row.area, row.local_path);
      if (!full) continue;
      try {
        const head = await this.config.client().headObject(row.object_key);
        if (!head || head.metadata.sha256 !== row.sha256?.trim()) {
          this.logger.error(
            `Archived object ${row.object_key} missing or changed – keeping the local copy`,
          );
          continue;
        }
        await unlink(full).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
        await this.dataSource.query(
          `UPDATE archive_objects SET local_deleted_at = $2, updated_at = now() WHERE id = $1`,
          [row.id, now],
        );
        removed++;
      } catch (error) {
        this.logger.warn(
          `Removing local copy of ${row.kind} ${row.source_id} failed: ${(error as Error).message}`,
        );
      }
    }
    return removed;
  }

  // ---------------------------------------------------------------- read

  private localFile(area: ArchiveArea, localPath: string): string | null {
    const base = resolve(this.config.areaDir(area));
    const full = resolve(base, localPath);
    return isInsideDir(full, base) && full !== base ? full : null;
  }

  /**
   * File of a source record from the archive, checksum-verified. `null`
   * when the archive is off or holds no verified copy. Callers read the
   * local file first and use this as the fallback.
   */
  async read(
    kind: ArchiveObjectKind,
    sourceId: string,
  ): Promise<Buffer | null> {
    if (!this.enabled) return null;
    const [row] = rowsOf<ArchiveRow>(
      await this.dataSource.query(
        `SELECT * FROM archive_objects WHERE kind = $1 AND source_id = $2 AND status = 'uploaded'`,
        [kind, sourceId],
      ),
    );
    if (!row) return null;
    try {
      const data = await this.config.client().getObject(row.object_key);
      if (row.sha256 && sha256Hex(data) !== row.sha256.trim()) {
        this.logger.error(
          `Archived object ${row.object_key} checksum mismatch – not served`,
        );
        return null;
      }
      return data;
    } catch (error) {
      this.logger.error(
        `Reading ${row.object_key} from the archive failed: ${(error as Error).message}`,
      );
      return null;
    }
  }

  /** Is a verified copy of this record in the archive? (no network call) */
  async has(kind: ArchiveObjectKind, sourceId: string): Promise<boolean> {
    if (!this.enabled) return false;
    const rows = rowsOf<{ id: string }>(
      await this.dataSource.query(
        `SELECT id FROM archive_objects WHERE kind = $1 AND source_id = $2 AND status = 'uploaded'`,
        [kind, sourceId],
      ),
    );
    return rows.length > 0;
  }

  /**
   * Overview for super admins (`GET /admin/tse/alerts` → `archive`):
   * counts per status, oldest waiting upload, rows needing a human.
   * No secrets, no network call.
   */
  async statusSummary(): Promise<{
    enabled: boolean;
    bucket: string | null;
    objectLock: string | null;
    counts: Record<string, number>;
    oldestPendingAt: string | null;
    lastUploadedAt: string | null;
    problems: {
      kind: string;
      sourceId: string;
      status: string;
      attempts: number;
      lastError: string | null;
    }[];
  }> {
    const s = this.config.settings;
    const empty = {
      enabled: false,
      bucket: null,
      objectLock: null,
      counts: {},
      oldestPendingAt: null,
      lastUploadedAt: null,
      problems: [],
    };
    if (!s) return empty;
    const counts = rowsOf<{ status: string; n: number }>(
      await this.dataSource.query(
        `SELECT status, count(*)::int AS n FROM archive_objects GROUP BY status`,
      ),
    );
    const [times] = rowsOf<{ oldest: Date | null; last: Date | null }>(
      await this.dataSource.query(
        `SELECT min(created_at) FILTER (WHERE status = 'pending') AS oldest,
                max(uploaded_at) AS last
           FROM archive_objects`,
      ),
    );
    const problems = rowsOf<{
      kind: string;
      source_id: string;
      status: string;
      attempts: number;
      last_error: string | null;
    }>(
      await this.dataSource.query(
        `SELECT kind, source_id, status, attempts, last_error FROM archive_objects
          WHERE status = 'failed' OR (status = 'pending' AND attempts >= $1)
          ORDER BY updated_at DESC LIMIT 20`,
        [ALERT_AFTER_ATTEMPTS],
      ),
    );
    return {
      enabled: true,
      bucket: s.bucket,
      objectLock: s.objectLock,
      counts: Object.fromEntries(counts.map((c) => [c.status, Number(c.n)])),
      oldestPendingAt: times?.oldest
        ? new Date(times.oldest).toISOString()
        : null,
      lastUploadedAt: times?.last ? new Date(times.last).toISOString() : null,
      problems: problems.map((p) => ({
        kind: p.kind,
        sourceId: p.source_id,
        status: p.status,
        attempts: p.attempts,
        lastError: p.last_error,
      })),
    };
  }

  /** Local path exists? (helper for callers) */
  static async exists(path: string): Promise<boolean> {
    try {
      return (await stat(path)).isFile();
    } catch {
      return false;
    }
  }
}
