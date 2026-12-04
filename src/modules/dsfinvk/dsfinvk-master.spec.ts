import type { Organization } from '../../database/entities/organization.entity';
import { missingMasterData } from './dsfinvk-master';

const address = {
  contact: { address: 'Sportplatzweg 1', zipCode: '12345', city: 'Musterdorf' },
};

function org(
  settings: Record<string, unknown>,
  country?: string | null,
): {
  name: string;
  settings: Organization['settings'];
  country?: string | null;
} {
  return {
    name: 'TSV Musterdorf',
    settings: settings as unknown as Organization['settings'],
    ...(country !== undefined ? { country } : {}),
  };
}

/**
 * Cloud-TSE-Stammdaten: in Deutschland ist die Steuernummer Pflicht (wie
 * beim Kauf), die USt-IdNr. ersetzt sie nicht. Andere Laender: eines von
 * beiden.
 */
describe('missingMasterData', () => {
  it('Germany: a VAT ID alone is not enough', () => {
    expect(
      missingMasterData(org({ ...address, vatId: 'DE123456789' }, 'DE')),
    ).toEqual(['taxNumber']);
  });

  it('Germany: tax number is enough, VAT ID optional on top', () => {
    expect(
      missingMasterData(org({ ...address, taxNumber: '12/345/67890' }, 'DE')),
    ).toEqual([]);
    expect(
      missingMasterData(
        org(
          { ...address, taxNumber: '12/345/67890', vatId: 'DE123456789' },
          'de',
        ),
      ),
    ).toEqual([]);
  });

  it('Germany: a malformed tax number counts as missing', () => {
    expect(
      missingMasterData(org({ ...address, taxNumber: '1234' }, 'DE')),
    ).toEqual(['taxNumber']);
  });

  it('without a country the German rule applies (as at checkout)', () => {
    expect(
      missingMasterData(org({ ...address, vatId: 'DE123456789' })),
    ).toEqual(['taxNumber']);
    expect(
      missingMasterData(org({ ...address, vatId: 'DE123456789' }, null)),
    ).toEqual(['taxNumber']);
  });

  it('other countries: tax number or VAT ID', () => {
    expect(
      missingMasterData(org({ ...address, vatId: 'ATU12345678' }, 'AT')),
    ).toEqual([]);
    expect(
      missingMasterData(org({ ...address, taxNumber: '123' }, 'AT')),
    ).toEqual([]);
    expect(missingMasterData(org({ ...address }, 'AT'))).toEqual(['taxNumber']);
  });

  it('reports the address fields', () => {
    expect(missingMasterData(org({ taxNumber: '12/345/67890' }, 'DE'))).toEqual(
      ['street', 'zip', 'city'],
    );
  });
});
