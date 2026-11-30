import { establishmentKey, groupEstablishments } from './elster-establishments';

const d = (s: string) => new Date(s);
const org = {
  name: 'MV Harmonie e.V.',
  street: 'Hauptstr. 1',
  zip: '12345',
  city: 'Musterstadt',
};

describe('ELSTER establishments (Betriebsstätten)', () => {
  it('groups events by venue; events without venue belong to the organization address', () => {
    const groups = groupEstablishments(
      org,
      [
        {
          id: 'e1',
          name: 'Sommerfest',
          startDate: d('2026-07-10T10:00:00Z'),
          endDate: d('2026-07-12T22:00:00Z'),
          venue: null,
        },
        {
          id: 'e2',
          name: 'Seefest',
          startDate: d('2026-08-01T10:00:00Z'),
          endDate: null,
          venue: {
            name: 'Festplatz am See',
            street: 'Seeweg 3',
            zip: '12345',
            city: 'Musterstadt',
          },
        },
        {
          id: 'e3',
          name: 'Seefest II',
          startDate: d('2026-12-01T10:00:00Z'),
          endDate: null,
          // gleiche Anschrift, andere Schreibweise → dieselbe Gruppe
          venue: {
            name: 'See',
            street: ' seeweg  3',
            zip: '12345',
            city: 'MUSTERSTADT',
          },
        },
        {
          id: 'e4',
          name: 'Am Vereinsheim',
          startDate: d('2026-09-01T10:00:00Z'),
          endDate: null,
          // Festort = Vereinsanschrift → keine eigene Gruppe
          venue: { name: 'Heim', ...org },
        },
      ],
      [
        {
          serialNumber: 'tse-jul',
          activatedAt: d('2026-07-01T00:00:00Z'),
          deactivatedAt: d('2026-07-31T18:00:00Z'),
        },
        {
          serialNumber: 'tse-aug',
          activatedAt: d('2026-08-01T04:00:00Z'),
          deactivatedAt: null,
        },
      ],
    );
    expect(
      groups.map((g) => [
        g.kind,
        g.name,
        g.events.map((e) => e.id),
        g.tseSerialNumbers,
      ]),
    ).toEqual([
      [
        'organization',
        'MV Harmonie e.V.',
        ['e1', 'e4'],
        ['tse-jul', 'tse-aug'],
      ],
      ['venue', 'Festplatz am See', ['e2', 'e3'], ['tse-aug']],
    ]);
    expect(groups[1].key).toBe(
      establishmentKey({
        street: 'Seeweg 3',
        zip: '12345',
        city: 'Musterstadt',
      }),
    );
  });

  it('always lists the organization address, flags it incomplete when empty', () => {
    const [home] = groupEstablishments(
      { name: 'X', street: '', zip: '', city: '' },
      [],
      [],
    );
    expect(home).toMatchObject({
      kind: 'organization',
      complete: false,
      events: [],
    });
  });
});
