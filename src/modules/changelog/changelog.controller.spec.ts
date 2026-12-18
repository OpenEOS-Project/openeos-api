import { ChangelogController } from './changelog.controller';
import { CHANGELOG, RELEASES } from './changelog.data';

describe('ChangelogController', () => {
  const controller = new ChangelogController();

  it('returns the newest release first, with its version', () => {
    const { data } = controller.list();

    // Platzhalter des naechsten Release (siehe changelog.data.ts).
    expect(data.latest).toBe('2027-01-01');
    expect(data.latestVersion).toBe('2.1');
    expect(data.entries[0].version).toBe('2.1');

    const release17 = data.entries.filter((e) => e.version === '1.7');
    expect(release17.length).toBeGreaterThan(0);
    expect(release17.every((e) => e.datum === '2026-10-29')).toBe(true);
  });

  it('only returns newer entries for since', () => {
    const { data } = controller.list('2026-12-18');

    expect(data.entries.length).toBeGreaterThan(0);
    expect(data.entries.every((e) => e.version === '2.1')).toBe(true);
  });

  it('keeps the data consistent', () => {
    for (let i = 1; i < CHANGELOG.length; i++) {
      expect(CHANGELOG[i - 1].datum >= CHANGELOG[i].datum).toBe(true);
    }

    for (const e of CHANGELOG) {
      expect(RELEASES[e.datum]).toBeDefined();
      expect(['neu', 'verbessert', 'behoben']).toContain(e.art);
      for (const feld of [e.titel, e.text, e.kurz]) {
        expect(feld?.de.trim()).toBeTruthy();
        expect(feld?.en.trim()).toBeTruthy();
      }
    }
  });
});
