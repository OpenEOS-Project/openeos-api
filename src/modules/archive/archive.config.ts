/**
 * Long-term archive (S3-compatible object storage), off by default.
 *
 * Enabled when endpoint, bucket and both keys are set. Empty values count as
 * not set. See docs/archive.md.
 */

export type ArchiveLockMode = 'compliance' | 'governance' | 'off';

export interface ArchiveSettings {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  /** Key prefix, '' or ending in '/'. */
  prefix: string;
  /** Years after the end of the calendar year the record belongs to. */
  retentionYears: number;
  objectLock: ArchiveLockMode;
  /** Keep the local copy after a verified upload (default true). */
  keepLocal: boolean;
}

export const DEFAULT_ARCHIVE_RETENTION_YEARS = 10;
export const MAX_ARCHIVE_RETENTION_YEARS = 30;

type Env = Record<string, string | undefined>;

function value(env: Env, key: string): string | undefined {
  const raw = env[key];
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : undefined;
}

function bool(env: Env, key: string, fallback: boolean): boolean {
  const raw = value(env, key)?.toLowerCase();
  if (raw === undefined) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  throw new Error(`${key} must be true or false`);
}

/** All env keys the archive reads (ConfigService pass-through). */
export const ARCHIVE_ENV_KEYS = [
  'ARCHIVE_S3_ENDPOINT',
  'ARCHIVE_S3_REGION',
  'ARCHIVE_S3_BUCKET',
  'ARCHIVE_S3_ACCESS_KEY_ID',
  'ARCHIVE_S3_SECRET_ACCESS_KEY',
  'ARCHIVE_S3_FORCE_PATH_STYLE',
  'ARCHIVE_S3_PREFIX',
  'ARCHIVE_RETENTION_YEARS',
  'ARCHIVE_OBJECT_LOCK',
  'ARCHIVE_KEEP_LOCAL',
  'RETENTION_FISCAL_ARCHIVE_YEARS',
] as const;

/**
 * `null` = archive off (no endpoint/bucket/keys). Half a configuration is an
 * error, so a typo does not silently switch the archive off.
 */
export function archiveSettingsFromEnv(env: Env): ArchiveSettings | null {
  const endpoint = value(env, 'ARCHIVE_S3_ENDPOINT');
  const bucket = value(env, 'ARCHIVE_S3_BUCKET');
  const accessKeyId = value(env, 'ARCHIVE_S3_ACCESS_KEY_ID');
  const secretAccessKey = value(env, 'ARCHIVE_S3_SECRET_ACCESS_KEY');
  const required = { endpoint, bucket, accessKeyId, secretAccessKey };
  const missing = Object.entries(required)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length === 4) return null;
  if (missing.length > 0) {
    throw new Error(
      `Archive storage is partly configured – missing ${missing
        .map(
          (k) =>
            `ARCHIVE_S3_${k.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`,
        )
        .join(', ')}`,
    );
  }
  let url: URL;
  try {
    url = new URL(endpoint!);
  } catch {
    throw new Error('ARCHIVE_S3_ENDPOINT must be a URL (https://…)');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('ARCHIVE_S3_ENDPOINT must be an http(s) URL');
  }

  const fallbackYears = Number(
    value(env, 'RETENTION_FISCAL_ARCHIVE_YEARS') ??
      DEFAULT_ARCHIVE_RETENTION_YEARS,
  );
  const years = Number(value(env, 'ARCHIVE_RETENTION_YEARS') ?? fallbackYears);
  if (
    !Number.isInteger(years) ||
    years < 1 ||
    years > MAX_ARCHIVE_RETENTION_YEARS
  ) {
    throw new Error(
      `ARCHIVE_RETENTION_YEARS must be an integer between 1 and ${MAX_ARCHIVE_RETENTION_YEARS}`,
    );
  }

  const lock = (
    value(env, 'ARCHIVE_OBJECT_LOCK') ?? 'governance'
  ).toLowerCase();
  if (lock !== 'compliance' && lock !== 'governance' && lock !== 'off') {
    throw new Error(
      'ARCHIVE_OBJECT_LOCK must be compliance, governance or off',
    );
  }

  let prefix = value(env, 'ARCHIVE_S3_PREFIX') ?? '';
  prefix = prefix.replace(/^\/+/, '');
  if (prefix && !prefix.endsWith('/')) prefix += '/';

  return {
    endpoint: endpoint!.replace(/\/+$/, ''),
    region: value(env, 'ARCHIVE_S3_REGION') ?? 'us-east-1',
    bucket: bucket!,
    accessKeyId: accessKeyId!,
    secretAccessKey: secretAccessKey!,
    forcePathStyle: bool(env, 'ARCHIVE_S3_FORCE_PATH_STYLE', false),
    prefix,
    retentionYears: years,
    objectLock: lock,
    keepLocal: bool(env, 'ARCHIVE_KEEP_LOCAL', true),
  };
}

/** Calendar year in Germany (the retention period starts at its end). */
export function berlinYear(date: Date): number {
  return Number(
    new Intl.DateTimeFormat('en', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
    }).format(date),
  );
}

/**
 * § 147 Abs. 4 AO: the period starts at the end of the calendar year in
 * which the record was made. Kept until the end of year + `years`, i.e.
 * locked until 1 January of year + `years` + 1 (UTC midnight; one hour of
 * extra margin against Berlin time is harmless).
 */
export function retainUntil(reference: Date, years: number): Date {
  return new Date(Date.UTC(berlinYear(reference) + years + 1, 0, 1));
}
