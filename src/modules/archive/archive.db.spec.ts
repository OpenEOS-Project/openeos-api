import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { DataSource } from 'typeorm';

import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import { resetPrivateStorageCache } from '../../common/storage/private-storage';
import type { CronLockService } from '../../common/redis/cron-lock.service';
import { exportView } from '../tse/tse-export.service';
import type { TseExport } from '../../database/entities/tse-export.entity';
import { ArchiveConfig } from './archive.config.service';
import { ArchiveService } from './archive.service';
import { sha256Hex } from './s3-client';
import { FakeS3 } from './testing/fake-s3';

/**
 * Archive against a real Postgres and an in-process S3 stand-in. Only with
 * a throw-away database, e.g.
 *
 *   TEST_ARCHIVE_DATABASE_URL=postgres://openeos:openeos@127.0.0.1:55491/openeos_archive_scratch pnpm test archive.db
 *
 * Name must end in `_test` or `_scratch`; the schema is dropped first.
 */
const TEST_DB = process.env.TEST_ARCHIVE_DATABASE_URL;
const describeWithDb = TEST_DB ? describe : describe.skip;

type Row = Record<string, unknown>;

describeWithDb('Archive storage against Postgres', () => {
  let ds: DataSource;
  let root: string;
  let fiscalDir: string;
  let receiptDir: string;
  let endpoint: string;
  const fake = new FakeS3('openeos-archive', 'AK', 'SK');
  const savedEnv = { ...process.env };
  const orgId = randomUUID();
  let unitId: string;

  const sql = async (text: string, params: unknown[] = []): Promise<Row[]> =>
    await ds.query(text, params);

  function service(env: Record<string, string> = {}): ArchiveService {
    const values: Record<string, string> = {
      UPLOAD_DIR: path.join(root, 'uploads'),
      PRIVATE_STORAGE_DIR: path.join(root, 'private'),
      ARCHIVE_S3_ENDPOINT: endpoint,
      ARCHIVE_S3_REGION: 'eu-central-1',
      ARCHIVE_S3_BUCKET: 'openeos-archive',
      ARCHIVE_S3_ACCESS_KEY_ID: 'AK',
      ARCHIVE_S3_SECRET_ACCESS_KEY: 'SK',
      ARCHIVE_S3_FORCE_PATH_STYLE: 'true',
      ARCHIVE_S3_PREFIX: 'test',
      ARCHIVE_OBJECT_LOCK: 'compliance',
      ...env,
    };
    const config = {
      get: (key: string) => values[key] || undefined,
    } as unknown as ConfigService;
    return new ArchiveService(
      ds,
      new ArchiveConfig(config),
      {} as CronLockService,
    );
  }

  async function seedTseExport(
    content: string,
    options: { sha256?: string; remoteDeleted?: boolean } = {},
  ): Promise<{ id: string; file: string }> {
    const id = randomUUID();
    const rel = path.join(orgId, 'SERIAL', `${id}.tar`);
    const file = path.join(fiscalDir, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
    await sql(
      `INSERT INTO tse_exports (id, organization_id, tse_unit_id, serial_number,
         swissbit_export_id, status, trigger, file_path, sha256, size_bytes,
         period_from, period_to, downloaded_at, remote_deleted_at)
       VALUES ($1, $2, $3, 'SERIAL', $4, 'downloaded', 'scheduled', $5, $6, $7,
         '2026-12-01T00:00:00Z', '2026-12-16T05:15:00Z', now(), $8)`,
      [
        id,
        orgId,
        unitId,
        `exp-${id}`,
        rel,
        options.sha256 ?? sha256Hex(content),
        Buffer.byteLength(content),
        options.remoteDeleted === false ? null : new Date(),
      ],
    );
    return { id, file };
  }

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const name = new URL(TEST_DB!).pathname.replace(/^\//, '');
    if (!/_(test|scratch)$/.test(name))
      throw new Error(`Database "${name}" does not end in _test/_scratch`);
    // Fresh schema: rows of earlier runs point to deleted temp files.
    const reset = new DataSource({ type: 'postgres', url: TEST_DB });
    await reset.initialize();
    await reset.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    await reset.destroy();
    ds = new DataSource({
      invalidWhereValuesBehavior: INVALID_WHERE_VALUES_BEHAVIOR,
      type: 'postgres',
      url: TEST_DB,
      entities: [path.join(__dirname, '../../database/entities/*.entity.ts')],
      migrations: [path.join(__dirname, '../../database/migrations/*.ts')],
      migrationsRun: true,
      logging: false,
    });
    await ds.initialize();

    root = mkdtempSync(path.join(tmpdir(), 'archive-'));
    fiscalDir = path.join(root, 'private', 'tse-exports');
    receiptDir = path.join(root, 'private', 'tax-office-notifications');
    process.env.UPLOAD_DIR = path.join(root, 'uploads');
    process.env.PRIVATE_STORAGE_DIR = path.join(root, 'private');
    delete process.env.TSE_EXPORT_DIR;
    resetPrivateStorageCache();
    endpoint = await fake.start();

    await sql(
      `INSERT INTO organizations (id, name, slug, support_pin) VALUES ($1, 'Archivverein', $2, '123456')`,
      [orgId, `archiv-${orgId}`],
    );
    const [unit] = await sql(
      `INSERT INTO tse_units (organization_id, state, product_type, client_id, trigger)
       VALUES ($1, 'active', '850007', 'OEOS-TEST', 'manual') RETURNING id`,
      [orgId],
    );
    unitId = unit.id as string;
  }, 120_000);

  afterAll(async () => {
    jest.restoreAllMocks();
    await fake.stop();
    if (ds?.isInitialized) await ds.destroy();
    if (root) rmSync(root, { recursive: true, force: true });
    process.env = savedEnv;
    resetPrivateStorageCache();
  });

  it('does nothing while not configured', async () => {
    const archive = service({
      ARCHIVE_S3_ENDPOINT: '',
      ARCHIVE_S3_BUCKET: '',
      ARCHIVE_S3_ACCESS_KEY_ID: '',
      ARCHIVE_S3_SECRET_ACCESS_KEY: '',
    });
    await seedTseExport('ustar-before-archive');
    expect(archive.enabled).toBe(false);
    expect(await archive.runOnce()).toEqual({
      discovered: 0,
      uploaded: 0,
      failed: 0,
      localDeleted: 0,
    });
    expect(await sql(`SELECT * FROM archive_objects`)).toHaveLength(0);
    expect(fake.requests).toHaveLength(0);
  });

  it('backfills existing files and uploads them with Object Lock', async () => {
    // DSFinV-K export of a closing
    const closingId = randomUUID();
    const zip = 'PK-dsfinvk';
    const zipRel = path.join(orgId, 'dsfinvk', `Z000001_${closingId}.zip`);
    mkdirSync(path.join(fiscalDir, orgId, 'dsfinvk'), { recursive: true });
    writeFileSync(path.join(fiscalDir, zipRel), zip);
    await sql(
      `INSERT INTO cash_point_closings (id, organization_id, register_id, z_nr,
         business_date, period_to, closing_created_at, trigger, totals, master_data,
         rows, content_sha256, export_file_path, export_sha256, export_size_bytes, exported_at)
       VALUES ($1, $2, 'K1', 1, '2026-12-15', '2026-12-16T05:00:00Z', now(), 'scheduled',
         '{}', '{}', '{}', $3, $4, $5, $6, now())`,
      [closingId, orgId, 'a'.repeat(64), zipRel, sha256Hex(zip), zip.length],
    );
    // Kassenmeldung receipt (live) and one sent in test mode (skipped)
    const receiptId = randomUUID();
    const testReceiptId = randomUUID();
    mkdirSync(path.join(receiptDir, orgId), { recursive: true });
    for (const [id, test] of [
      [receiptId, false],
      [testReceiptId, true],
    ] as const) {
      writeFileSync(path.join(receiptDir, orgId, `${id}.pdf`), `%PDF-${id}`);
      await sql(
        `INSERT INTO tax_office_notifications (id, organization_id, establishment_key,
           kind, status, payload, payload_hash, semantic_hash, due_at, receipt_path,
           receipt_sha256, submitted_at, test_mode)
         VALUES ($1, $2, 'main', 'registration', 'submitted', '{}', 'h', 's', now(),
           $3, $4, '2026-12-10T10:00:00Z', $5)`,
        [
          id,
          orgId,
          path.join(orgId, `${id}.pdf`),
          sha256Hex(`%PDF-${id}`),
          test,
        ],
      );
    }

    const archive = service();
    const report = await archive.runOnce();
    // TSE export from the previous test + closing + live receipt
    expect(report).toMatchObject({ discovered: 3, uploaded: 3, failed: 0 });

    const rows = await sql(
      `SELECT kind, status, object_key, sha256, size_bytes, retain_until, lock_mode, version_id, organization_id
         FROM archive_objects ORDER BY kind`,
    );
    expect(rows.map((r) => r.kind)).toEqual([
      'dsfinvk_closing',
      'tax_office_receipt',
      'tse_export',
    ]);
    for (const row of rows) {
      expect(row.status).toBe('uploaded');
      expect(row.lock_mode).toBe('COMPLIANCE');
      expect((row.retain_until as Date).toISOString()).toBe(
        '2037-01-01T00:00:00.000Z',
      );
      expect(row.organization_id).toBe(orgId);
      const object = fake.objects.get(row.object_key as string)!;
      expect(object).toBeDefined();
      expect(sha256Hex(object.body)).toBe(row.sha256);
      expect(object.headers['x-amz-object-lock-mode']).toBe('COMPLIANCE');
      expect(object.headers['x-amz-meta-sha256']).toBe(row.sha256);
    }
    expect(rows[0].object_key).toBe(`test/tse-exports/${zipRel}`);
    expect(rows[1].object_key).toBe(
      `test/tax-office-notifications/${orgId}/${receiptId}.pdf`,
    );

    const [closing] = await sql(
      `SELECT archived_at, archive_ref FROM cash_point_closings WHERE id = $1`,
      [closingId],
    );
    expect(closing.archive_ref).toBe(
      `s3://openeos-archive/test/tse-exports/${zipRel}`,
    );
    const [tse] = await sql(
      `SELECT archived_at, archive_ref FROM tse_exports WHERE organization_id = $1`,
      [orgId],
    );
    expect(tse.archived_at).not.toBeNull();

    // Second run: nothing new, no further uploads.
    const puts = fake.requests.filter((r) => r.method === 'PUT').length;
    expect(await archive.runOnce()).toMatchObject({
      discovered: 0,
      uploaded: 0,
    });
    expect(fake.requests.filter((r) => r.method === 'PUT').length).toBe(puts);
  });

  it('retries with backoff when the storage is unavailable', async () => {
    const archive = service();
    const { id } = await seedTseExport('ustar-retry');
    fake.failNext = 2; // HEAD fails, the row stays pending
    const now = new Date();
    const first = await archive.runOnce(now);
    expect(first).toMatchObject({ discovered: 1, uploaded: 0, failed: 1 });
    const [row] = await sql(
      `SELECT status, attempts, last_error, next_attempt_at FROM archive_objects WHERE source_id = $1`,
      [id],
    );
    expect(row).toMatchObject({ status: 'pending', attempts: 1 });
    expect(String(row.last_error)).toMatch(/503/);
    expect((row.next_attempt_at as Date).getTime()).toBeGreaterThan(
      now.getTime(),
    );
    fake.failNext = 0;
    // Not yet due
    expect(await archive.runOnce(now)).toMatchObject({
      uploaded: 0,
      failed: 0,
    });
    // Due after the backoff
    expect(
      await archive.runOnce(new Date(now.getTime() + 3600_000)),
    ).toMatchObject({ uploaded: 1 });
  });

  it('never archives a file whose checksum does not match the record', async () => {
    const archive = service();
    const { id } = await seedTseExport('ustar-tampered', {
      sha256: 'b'.repeat(64),
    });
    const before = fake.objects.size;
    expect(await archive.runOnce()).toMatchObject({ failed: 1 });
    const [row] = await sql(
      `SELECT status, last_error FROM archive_objects WHERE source_id = $1`,
      [id],
    );
    expect(row.status).toBe('failed');
    expect(String(row.last_error)).toMatch(/checksum mismatch/);
    expect(fake.objects.size).toBe(before);
  });

  it('adopts an object that was uploaded before a crash', async () => {
    const archive = service();
    const content = 'ustar-crash';
    const { id } = await seedTseExport(content);
    await archive.discover();
    const [row] = await sql(
      `SELECT object_key FROM archive_objects WHERE source_id = $1`,
      [id],
    );
    // Upload happened, but the database update was lost.
    fake.objects.set(row.object_key as string, {
      body: Buffer.from(content),
      headers: { 'x-amz-meta-sha256': sha256Hex(content) },
      versionId: 'v-crash',
    });
    const puts = fake.requests.filter((r) => r.method === 'PUT').length;
    expect(await archive.runOnce()).toMatchObject({ uploaded: 1 });
    expect(fake.requests.filter((r) => r.method === 'PUT').length).toBe(puts);
  });

  it('serves the archived copy when the local file is gone', async () => {
    const archive = service();
    const content = 'ustar-read';
    const { id, file } = await seedTseExport(content);
    await archive.runOnce();
    rmSync(file);
    expect((await archive.read('tse_export', id))?.toString()).toBe(content);
    expect(await archive.has('tse_export', id)).toBe(true);
    const [row] = await sql(
      `SELECT id, status, file_path AS "filePath", archive_ref AS "archiveRef",
              serial_number AS "serialNumber", trigger, swissbit_export_id AS "providerExportId",
              created_at AS "createdAt"
         FROM tse_exports WHERE id = $1`,
      [id],
    );
    expect(
      exportView(row as unknown as TseExport, fiscalDir).downloadable,
    ).toBe(true);
    // Archive switched off: no fallback.
    expect(
      await service({
        ARCHIVE_S3_ENDPOINT: '',
        ARCHIVE_S3_BUCKET: '',
        ARCHIVE_S3_ACCESS_KEY_ID: '',
        ARCHIVE_S3_SECRET_ACCESS_KEY: '',
      }).read('tse_export', id),
    ).toBeNull();
  });

  it('removes local copies only with ARCHIVE_KEEP_LOCAL=false and after the provider deleted the export', async () => {
    const kept = await seedTseExport('ustar-keep');
    const notRemote = await seedTseExport('ustar-not-remote', {
      remoteDeleted: false,
    });
    await service().runOnce();
    expect(existsSync(kept.file)).toBe(true);

    const report = await service({ ARCHIVE_KEEP_LOCAL: 'false' }).runOnce();
    expect(report.localDeleted).toBeGreaterThanOrEqual(1);
    expect(existsSync(kept.file)).toBe(false);
    expect(existsSync(notRemote.file)).toBe(true);
    const [row] = await sql(
      `SELECT local_deleted_at FROM archive_objects WHERE source_id = $1`,
      [kept.id],
    );
    expect(row.local_deleted_at).not.toBeNull();
  });

  it('reports a bucket without Object Lock', async () => {
    const error = jest.spyOn(Logger.prototype, 'error');
    fake.objectLockEnabled = false;
    await service().checkBucket();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('has no Object Lock'),
    );
    fake.objectLockEnabled = true;
  });

  it('summarises the archive for super admins', async () => {
    const summary = await service().statusSummary();
    expect(summary).toMatchObject({
      enabled: true,
      bucket: 'openeos-archive',
      objectLock: 'compliance',
    });
    expect(summary.counts.uploaded).toBeGreaterThan(0);
    expect(summary.counts.failed).toBe(1);
    expect(summary.problems[0]).toMatchObject({
      kind: 'tse_export',
      status: 'failed',
    });
    expect(JSON.stringify(summary)).not.toContain('SK');
    expect(
      (
        await service({
          ARCHIVE_S3_ENDPOINT: '',
          ARCHIVE_S3_BUCKET: '',
          ARCHIVE_S3_ACCESS_KEY_ID: '',
          ARCHIVE_S3_SECRET_ACCESS_KEY: '',
        }).statusSummary()
      ).enabled,
    ).toBe(false);
  });
});
