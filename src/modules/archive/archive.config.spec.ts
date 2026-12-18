import {
  archiveSettingsFromEnv,
  berlinYear,
  retainUntil,
} from './archive.config';
import { backoffMs } from './archive.service';

const base = {
  ARCHIVE_S3_ENDPOINT: 'https://s3.eu-central-1.ionoscloud.com/',
  ARCHIVE_S3_BUCKET: 'openeos-archive',
  ARCHIVE_S3_ACCESS_KEY_ID: 'AK',
  ARCHIVE_S3_SECRET_ACCESS_KEY: 'SK',
};

describe('archiveSettingsFromEnv', () => {
  it('is off without configuration (current behaviour)', () => {
    expect(archiveSettingsFromEnv({})).toBeNull();
    expect(
      archiveSettingsFromEnv({
        ARCHIVE_S3_ENDPOINT: ' ',
        ARCHIVE_S3_BUCKET: '',
      }),
    ).toBeNull();
  });

  it('rejects half a configuration', () => {
    expect(() =>
      archiveSettingsFromEnv({ ...base, ARCHIVE_S3_SECRET_ACCESS_KEY: '' }),
    ).toThrow(/ARCHIVE_S3_SECRET_ACCESS_KEY/);
  });

  it('applies defaults', () => {
    expect(archiveSettingsFromEnv(base)).toEqual({
      endpoint: 'https://s3.eu-central-1.ionoscloud.com',
      region: 'us-east-1',
      bucket: 'openeos-archive',
      accessKeyId: 'AK',
      secretAccessKey: 'SK',
      forcePathStyle: false,
      prefix: '',
      retentionYears: 10,
      objectLock: 'governance',
      keepLocal: true,
    });
  });

  it('reads all options', () => {
    expect(
      archiveSettingsFromEnv({
        ...base,
        ARCHIVE_S3_REGION: 'eu-central-1',
        ARCHIVE_S3_FORCE_PATH_STYLE: 'true',
        ARCHIVE_S3_PREFIX: '/prod',
        ARCHIVE_RETENTION_YEARS: '11',
        ARCHIVE_OBJECT_LOCK: 'COMPLIANCE',
        ARCHIVE_KEEP_LOCAL: 'false',
      }),
    ).toMatchObject({
      region: 'eu-central-1',
      forcePathStyle: true,
      prefix: 'prod/',
      retentionYears: 11,
      objectLock: 'compliance',
      keepLocal: false,
    });
  });

  it('follows RETENTION_FISCAL_ARCHIVE_YEARS and validates', () => {
    expect(
      archiveSettingsFromEnv({ ...base, RETENTION_FISCAL_ARCHIVE_YEARS: '12' })!
        .retentionYears,
    ).toBe(12);
    expect(() =>
      archiveSettingsFromEnv({ ...base, ARCHIVE_RETENTION_YEARS: '0' }),
    ).toThrow();
    expect(() =>
      archiveSettingsFromEnv({ ...base, ARCHIVE_OBJECT_LOCK: 'yes' }),
    ).toThrow();
    expect(() =>
      archiveSettingsFromEnv({ ...base, ARCHIVE_S3_ENDPOINT: 'ftp://x' }),
    ).toThrow();
  });
});

describe('retainUntil', () => {
  it('locks until 1 January after year + N (§ 147 Abs. 4 AO)', () => {
    expect(
      retainUntil(new Date('2026-12-17T12:00:00Z'), 10).toISOString(),
    ).toBe('2037-01-01T00:00:00.000Z');
  });

  it('uses the German calendar year at New Year', () => {
    // 00:30 in Berlin on 1 January 2027 is still 2026 in UTC.
    const d = new Date('2026-12-31T23:30:00Z');
    expect(berlinYear(d)).toBe(2027);
    expect(retainUntil(d, 10).toISOString()).toBe('2038-01-01T00:00:00.000Z');
  });
});

describe('backoffMs', () => {
  it('doubles from 5 minutes and caps at 12 hours', () => {
    expect(backoffMs(1)).toBe(5 * 60_000);
    expect(backoffMs(2)).toBe(10 * 60_000);
    expect(backoffMs(20)).toBe(12 * 3600_000);
  });
});
