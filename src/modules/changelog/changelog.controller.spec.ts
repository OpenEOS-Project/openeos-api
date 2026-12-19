import { ChangelogController } from './changelog.controller';
import { CHANGELOG, RELEASES } from './changelog.data';

describe('ChangelogController', () => {
  const controller = new ChangelogController();

  it('returns the newest release first, with its version', () => {
    const { data } = controller.list();

    const newestRelease = Object.keys(RELEASES).sort().at(-1)!;
    expect(data.latest).toBe(CHANGELOG[0].datum);
    expect(data.latestVersion).toBe(RELEASES[CHANGELOG[0].datum] ?? null);
    expect(data.entries[0].version).toBe(RELEASES[CHANGELOG[0].datum] ?? null);
    expect(newestRelease >= '2026-12-18').toBe(true);

    const release17 = data.entries.filter((e) => e.version === '1.7');
    expect(release17.length).toBeGreaterThan(0);
    expect(release17.every((e) => e.datum === '2026-10-29')).toBe(true);
  });

  it('only returns newer entries for since', () => {
    const { data } = controller.list('2026-12-18');

    expect(data.entries.length).toBeGreaterThan(0);
    // Neuer als 2.0: entweder schon mit Versionsnummer oder noch ohne
    // (die Nummer vergibt erst das Release, siehe RELEASES).
    expect(
      data.entries.every((e) => e.version !== '2.0' && e.datum > '2026-12-18'),
    ).toBe(true);
  });

  it('keeps the data consistent', () => {
    for (let i = 1; i < CHANGELOG.length; i++) {
      expect(CHANGELOG[i - 1].datum >= CHANGELOG[i].datum).toBe(true);
    }

    // Eintraege bis zum letzten Release brauchen eine Version; neuere
    // duerfen bis zum naechsten Release noch ohne Nummer dastehen.
    const newestRelease = Object.keys(RELEASES).sort().at(-1)!;
    for (const e of CHANGELOG) {
      if (e.datum <= newestRelease) expect(RELEASES[e.datum]).toBeDefined();
      expect(['neu', 'verbessert', 'behoben']).toContain(e.art);
      for (const feld of [e.titel, e.text, e.kurz]) {
        expect(feld?.de.trim()).toBeTruthy();
        expect(feld?.en.trim()).toBeTruthy();
      }
    }
  });
});
