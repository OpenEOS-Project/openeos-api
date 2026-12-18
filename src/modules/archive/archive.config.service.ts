import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { join } from 'path';

import {
  PRIVATE_TAX_OFFICE_NOTIFICATION_DIR,
  privateStorageFromConfig,
} from '../../common/storage/private-storage';
import { tseSettingsFromEnv } from '../tse/tse.config';
import {
  ARCHIVE_ENV_KEYS,
  archiveSettingsFromEnv,
  type ArchiveSettings,
} from './archive.config';
import { S3Client } from './s3-client';

/**
 * Local storage areas whose files go to the archive:
 * - `fiscal`: TSE exports and DSFinV-K exports (`TSE_EXPORT_DIR`, default
 *   `<PRIVATE_STORAGE_DIR>/tse-exports`),
 * - `tax-office-notifications`: Kassenmeldung receipts.
 */
export type ArchiveArea = 'fiscal' | 'tax-office-notifications';

/** Key folder per area (mirrors the default local layout). */
const AREA_KEY: Record<ArchiveArea, string> = {
  fiscal: 'tse-exports',
  'tax-office-notifications': PRIVATE_TAX_OFFICE_NOTIFICATION_DIR,
};

@Injectable()
export class ArchiveConfig {
  readonly settings: ArchiveSettings | null;
  private readonly dirs: Record<ArchiveArea, string>;
  private s3: S3Client | null = null;

  constructor(configService: ConfigService) {
    const env: Record<string, string | undefined> = {};
    for (const key of ARCHIVE_ENV_KEYS) {
      const raw = configService.get<string | number | boolean>(key);
      env[key] = raw === undefined || raw === null ? undefined : String(raw);
    }
    this.settings = archiveSettingsFromEnv(env);
    this.dirs = {
      fiscal: tseSettingsFromEnv(process.env).exportDir,
      'tax-office-notifications': join(
        privateStorageFromConfig(configService).root,
        PRIVATE_TAX_OFFICE_NOTIFICATION_DIR,
      ),
    };
  }

  areaDir(area: ArchiveArea): string {
    return this.dirs[area];
  }

  /** Bucket key: `<prefix><area>/<local path>` (same layout as on disk). */
  objectKey(area: ArchiveArea, localPath: string): string {
    const rel = localPath
      .replace(/\\/g, '/')
      .replace(/^(\.\/)+/, '')
      .replace(/^\/+/, '');
    return `${this.settings?.prefix ?? ''}${AREA_KEY[area]}/${rel}`;
  }

  /**
   * Stored in `archive_ref` of the source rows (varchar 255): the object
   * URL, or a pointer to the `archive_objects` row if that is too long.
   * Always starts with `s3:`.
   */
  archiveRef(objectKey: string, archiveObjectId: string): string {
    const url = `s3://${this.settings?.bucket ?? ''}/${objectKey}`;
    return url.length <= 255 ? url : `s3:archive_objects/${archiveObjectId}`;
  }

  client(): S3Client {
    if (!this.settings) throw new Error('Archive storage is not configured');
    if (!this.s3) {
      const s = this.settings;
      this.s3 = new S3Client({
        endpoint: s.endpoint,
        region: s.region,
        bucket: s.bucket,
        accessKeyId: s.accessKeyId,
        secretAccessKey: s.secretAccessKey,
        forcePathStyle: s.forcePathStyle,
      });
    }
    return this.s3;
  }
}
