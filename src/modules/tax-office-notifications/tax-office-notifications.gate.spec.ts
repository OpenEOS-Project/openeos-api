import { backoffMs, gate } from './tax-office-notifications.service';
import { kassenmeldungProviderFromConfig } from './kassenmeldung-provider.factory';

describe('gate', () => {
  it('blocks without mandate first', () => {
    expect(
      gate({
        mandate: 'revoked',
        noticesAcknowledged: false,
        missing: ['legalForm'],
      }),
    ).toEqual({
      status: 'blocked',
      blockedReason: 'mandate_missing',
    });
  });

  it('blocks for missing data, then for unacknowledged notices', () => {
    expect(
      gate({
        mandate: 'granted',
        noticesAcknowledged: false,
        missing: ['taxNumber'],
      }).blockedReason,
    ).toBe('data_incomplete');
    expect(
      gate({ mandate: 'granted', noticesAcknowledged: false, missing: [] })
        .blockedReason,
    ).toBe('notices_unacknowledged');
  });

  it('blocks a TSE without valid certification id after the club items', () => {
    expect(
      gate({
        mandate: 'granted',
        noticesAcknowledged: true,
        missing: [],
        certificationInvalid: true,
      }),
    ).toEqual({
      status: 'blocked',
      blockedReason: 'tse_certification_invalid',
    });
    expect(
      gate({
        mandate: 'granted',
        noticesAcknowledged: true,
        missing: ['legalForm'],
        certificationInvalid: true,
      }).blockedReason,
    ).toBe('data_incomplete');
  });

  it('lets a complete notification through', () => {
    expect(
      gate({ mandate: 'granted', noticesAcknowledged: true, missing: [] }),
    ).toEqual({
      status: 'pending',
      blockedReason: null,
    });
  });
});

describe('backoffMs', () => {
  it('grows and caps at one day', () => {
    expect(backoffMs(1)).toBe(5 * 60_000);
    expect(backoffMs(3)).toBe(60 * 60_000);
    expect(backoffMs(20)).toBe(24 * 60 * 60_000);
  });
});

describe('kassenmeldungProviderFromConfig', () => {
  const env = (values: Record<string, string>) => (key: string) => values[key];

  it('is null without URL or secret (self-hosted default)', () => {
    expect(kassenmeldungProviderFromConfig(env({}))).toBeNull();
    expect(
      kassenmeldungProviderFromConfig(
        env({ KASSENMELDUNG_PLUGIN_URL: 'http://x' }),
      ),
    ).toBeNull();
  });

  it('can be switched off explicitly', () => {
    expect(
      kassenmeldungProviderFromConfig(
        env({
          KASSENMELDUNG_PLUGIN_URL: 'http://x',
          KASSENMELDUNG_PLUGIN_SECRET: 's'.repeat(40),
          KASSENMELDUNG_ENABLED: 'false',
        }),
      ),
    ).toBeNull();
  });

  it('creates a client when configured', () => {
    expect(
      kassenmeldungProviderFromConfig(
        env({
          KASSENMELDUNG_PLUGIN_URL: 'http://x',
          KASSENMELDUNG_PLUGIN_SECRET: 's'.repeat(40),
        }),
      ),
    ).not.toBeNull();
  });
});
