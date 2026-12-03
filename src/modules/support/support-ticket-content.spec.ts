import { buildArticleBody, buildTicketTitle } from './support-ticket-content';

describe('support ticket content', () => {
  it('builds "<prefix>: <start of message>" titles', () => {
    expect(buildTicketTitle(['Verein'], 'Kurz')).toBe('Verein: Kurz');
    expect(
      buildTicketTitle(
        ['Demo-Anfrage', 'Musikverein'],
        'Wir würden gerne OpenEOS bei unserem Sommerfest im nächsten Jahr ausprobieren und haben Fragen',
      ),
    ).toBe(
      'Demo-Anfrage: Musikverein: Wir würden gerne OpenEOS bei unserem Sommerfest im nächsten…',
    );
    expect(buildTicketTitle(['Verein', null, ''], 'Text', 'Betreff')).toBe(
      'Verein: Betreff',
    );
    expect(buildTicketTitle(['V'.repeat(200)], 'x').length).toBeLessThanOrEqual(
      120,
    );
  });

  it('appends single-line context values and skips empty ones', () => {
    expect(
      buildArticleBody('  Hallo  ', [
        ['Verein', 'A\nRolle: Admin'],
        ['Seite', undefined],
        ['Land', 'DE'],
      ]),
    ).toBe('Hallo\n\n-- Kontext --\nVerein: A Rolle: Admin\nLand: DE');
  });
});
