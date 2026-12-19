import {
  defaultPeriod,
  displayCertificationId,
  establishmentPeriod,
  summarizeOutages,
  toCsv,
  tseCertificateFacts,
  yearChunks,
} from './nachschau-overview';

/** Zertifikat einer Swissbit-Test-TSE (oeffentlich, aus dem Staging). */
const TEST_TSE_CERT =
  'MIIDWDCCAt6gAwIBAgIUFYCKFjKjU2rJFbG/SO7hgytFwnEwCgYIKoZIzj0EAwMwVjEUMBIGA1UEChMLU3dpc3NiaXQgQUcxHzAdBgNVBAsTFkVtYmVkZGVkIElvVCBTb2x1dGlvbnMxHTAbBgNVBAMTFFRTRS1UZXN0LUNBIFN3aXNzYml0MB4XDTI2MTIxNzIzMjAxMVoXDTM0MTIxNjIzNTk1OVowgYAxCzAJBgNVBAYTAkRFMUkwRwYDVQQDE0A1NTljZTEzYWNjN2VkMjkyMjU1NGQ5NGUxN2ViZjk2NjlmNWM2Y2Q5NTZiMTMwNmEzZDAwZDcwNWFiMDhlMTY0MSYwJAYJBAB/AAcDCgECMBcCAQETEkJTSS1LLVRSLTA2MTItMjAyNDBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABCCLd85zzBdGFQNGh7iTKAIS1DIc3KdbteXwoiO1kzSHdvBk8IjHoWz6Syl7lj4cgqmRIRBc6ZWLB0cns+mK+fujggFdMIIBWTAfBgNVHSMEGDAWgBS2I7hyVsfCpRp8Fx9ZZrI985wwVDAdBgNVHQ4EFgQUGJHv9SfoanFPkOrDAO/aVYir2ggwDAYDVR0TAQH/BAIwADAOBgNVHQ8BAf8EBAMCB4AwKwYDVR0QBCQwIoAPMjAyNjEyMTcyMzIwMTFagQ8yMDM0MTIxNjIzNTk1OVowegYDVR0gBHMwcTBvBgorBgEEAYOTbwIEMGEwXwYIKwYBBQUHAgEWU2h0dHBzOi8vZGEtcnouZGUvZGUvdWViZXItZGFyei91bnRlcm5laG1lbi9wa2kvdHNlLXBraS01L3plcnRpZml6aWVydW5nc3JpY2h0bGluaWUvMFAGA1UdHwRJMEcwRaBDoEGGP2h0dHA6Ly90c2Utc3dpc3NiaXQtdGVzdC5kYS1yei5uZXQvY3JsL3RzZS10ZXN0LWNhLXN3aXNzYml0LmNybDAKBggqhkjOPQQDAwNoADBlAjEA59XXDIDWCzwLjdJcv1rIZNEFiq+Y2IisWFiiGIt0X9d/7DBvcPUOucIj6bdMx78LAjA6QSnypJ5xo/ArXEpphxZMDACdQ3GlJxcRPtjz8AsDvFcPyJsigxTPUXpjtyxw+oA=';

describe('nachschau overview helpers', () => {
  it('reads the manufacturer and BSI id from the TSE certificate', () => {
    expect(tseCertificateFacts(TEST_TSE_CERT)).toEqual({
      manufacturer: 'Swissbit AG',
      certificationId: 'BSI-K-TR-0612-2024',
    });
    expect(tseCertificateFacts(null)).toEqual({
      manufacturer: null,
      certificationId: null,
    });
    expect(tseCertificateFacts('bm90IGEgY2VydA==')).toEqual({
      manufacturer: null,
      certificationId: null,
    });
  });

  it('prefers a well-formed reported certification id', () => {
    expect(
      displayCertificationId('BSI-K-TR-0000-2024', 'BSI-K-TR-0612-2024'),
    ).toBe('BSI-K-TR-0000-2024');
    expect(
      displayCertificationId(
        '--- NOT CERTIFIED DEV TSE ---',
        'BSI-K-TR-0612-2024',
      ),
    ).toBe('BSI-K-TR-0612-2024');
    expect(displayCertificationId('--- NOT CERTIFIED DEV TSE ---', null)).toBe(
      '--- NOT CERTIFIED DEV TSE ---',
    );
    expect(displayCertificationId(null, null)).toBeNull();
  });

  it('summarizes outages per year with open ones until now', () => {
    const now = new Date('2026-12-19T12:00:00Z');
    const summary = summarizeOutages(
      [
        {
          startedAt: new Date('2025-12-31T23:30:00Z'), // 2026 in Berlin
          endedAt: new Date('2025-12-31T23:40:00Z'),
          reason: 'E_TIMEOUT',
          failedCount: 2,
        },
        {
          startedAt: new Date('2026-12-19T11:00:00Z'),
          endedAt: null,
          reason: 'E_TIMEOUT',
          failedCount: 3,
        },
        {
          startedAt: new Date('2025-06-01T10:00:00Z'),
          endedAt: new Date('2025-06-01T10:05:00Z'),
          reason: 'E_UNAVAILABLE',
          failedCount: 1,
        },
      ],
      now,
    );
    expect(summary).toEqual({
      total: 3,
      open: 1,
      durationMinutes: 75,
      failedTransactions: 6,
      byYear: [
        { year: 2026, count: 2, durationMinutes: 70, topReason: 'E_TIMEOUT' },
        {
          year: 2025,
          count: 1,
          durationMinutes: 5,
          topReason: 'E_UNAVAILABLE',
        },
      ],
    });
  });

  it('suggests the current year, from the first TSE at the earliest', () => {
    const now = new Date('2026-12-19T12:00:00Z');
    expect(defaultPeriod(null, null, now)).toEqual({
      from: '2026-01-01',
      to: '2026-12-19',
    });
    expect(defaultPeriod(new Date('2026-07-01T09:00:00Z'), now, now)).toEqual({
      from: '2026-07-01',
      to: '2026-12-19',
    });
    expect(defaultPeriod(new Date('2025-03-01T09:00:00Z'), now, now)).toEqual({
      from: '2026-01-01',
      to: '2026-12-19',
    });
    // Letzte TSE lief schon voriges Jahr aus: ab ihrem ersten Tag.
    expect(
      defaultPeriod(
        new Date('2025-03-01T09:00:00Z'),
        new Date('2025-08-31T18:00:00Z'),
        now,
      ),
    ).toEqual({ from: '2025-03-01', to: '2026-12-19' });
  });

  it('splits a period into calendar years', () => {
    expect(yearChunks('2024-11-03', '2026-02-01')).toEqual([
      { from: '2024-11-03', to: '2024-12-31' },
      { from: '2025-01-01', to: '2025-12-31' },
      { from: '2026-01-01', to: '2026-02-01' },
    ]);
    expect(yearChunks('2026-05-01', '2026-05-01')).toEqual([
      { from: '2026-05-01', to: '2026-05-01' },
    ]);
  });

  it('derives the period of an establishment from its events', () => {
    expect(
      establishmentPeriod([
        { startDate: '2026-07-04T10:00:00Z', endDate: null },
        { startDate: '2026-05-01T10:00:00Z', endDate: '2026-05-02T10:00:00Z' },
      ]),
    ).toEqual({ from: '2026-05-01T10:00:00Z', to: '2026-07-04T10:00:00Z' });
    expect(establishmentPeriod([])).toEqual({ from: null, to: null });
  });

  it('writes semicolon CSV with BOM and quoting', () => {
    const csv = toCsv(
      ['a', 'b'],
      [
        ['x;y', 'say "hi"'],
        [1, null],
      ],
    ).toString('utf8');
    expect(csv).toBe('﻿a;b\r\n"x;y";"say ""hi"""\r\n1;\r\n');
  });
});
