import { TaxNotificationMandateService } from '../legal/tax-notification-mandate.service';
import { isKassenmeldungAutomatic } from './kassenmeldung-availability';
import { kassenmeldungProviderFromConfig } from './kassenmeldung-provider.factory';

const env =
  (values: Record<string, string>) =>
  (key: string): string | undefined =>
    values[key];

const plugin = {
  KASSENMELDUNG_PLUGIN_URL: 'http://plugin.test',
  KASSENMELDUNG_PLUGIN_SECRET: 's3cret',
};

describe('Kassenmeldung availability', () => {
  it('automatic only with URL + secret and not disabled — same rule as the provider', () => {
    const cases: [Record<string, string>, boolean][] = [
      [{}, false],
      [{ KASSENMELDUNG_PLUGIN_URL: 'http://plugin.test' }, false],
      [plugin, true],
      [{ ...plugin, KASSENMELDUNG_ENABLED: 'false' }, false],
      [{ ...plugin, KASSENMELDUNG_ENABLED: ' FALSE ' }, false],
      [{ ...plugin, KASSENMELDUNG_ENABLED: 'true' }, true],
    ];
    for (const [values, expected] of cases) {
      expect(isKassenmeldungAutomatic(env(values))).toBe(expected);
      expect(kassenmeldungProviderFromConfig(env(values)) !== null).toBe(
        expected,
      );
    }
  });

  it('the mandate view tells the web whether the notification is automatic', async () => {
    const repo = {
      find: jest.fn(() => Promise.resolve([])),
      findOne: jest.fn(() => Promise.resolve(null)),
    };
    const make = (values: Record<string, string>) =>
      new TaxNotificationMandateService(
        repo as never,
        {} as never,
        {} as never,
        { get: env(values) } as never,
      );
    expect((await make({}).view('org')).automatic).toBe(false);
    expect((await make(plugin).view('org')).automatic).toBe(true);
    // Ohne Konfiguration (Tests): wie bisher mit Auftrag.
    expect(
      new TaxNotificationMandateService(repo as never, {} as never, {} as never)
        .automatic,
    ).toBe(true);
  });
});
