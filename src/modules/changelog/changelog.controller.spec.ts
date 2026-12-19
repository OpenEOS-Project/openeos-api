import { ChangelogController } from './changelog.controller';
import {
  CHANGELOG,
  LEGACY_RELEASES,
  LETZTES_LEGACY_RELEASE,
  versionFuer,
} from './changelog.data';

describe('ChangelogController', () => {
  const controller = new ChangelogController();

  it('returns the newest entry first, with its version', () => {
    const { data } = controller.list();

    expect(data.latest).toBe(CHANGELOG[0].datum);
    expect(data.latestVersion).toBeTruthy();
    expect(data.latestVersion).toBe(data.entries[0].version);
    expect(data.latestVersionType).toBe(data.entries[0].versionType);

    const release17 = data.entries.filter((e) => e.version === '1.7');
    expect(release17.length).toBeGreaterThan(0);
    expect(release17.every((e) => e.datum === '2026-10-29')).toBe(true);
    expect(release17.every((e) => e.versionType === 'legacy')).toBe(true);
  });

  it('labels entries after 2.0 with their date', () => {
    const { data } = controller.list('2026-12-18');

    expect(data.entries.length).toBeGreaterThan(0);
    for (const e of data.entries) {
      expect(e.datum > '2026-12-18').toBe(true);
      expect(e.versionType).toBe('date');
      expect(e.version).toBe(e.datum.replaceAll('-', '.'));
    }
  });

  it('derives versions from the date', () => {
    expect(versionFuer('2026-12-18')).toEqual({
      version: '2.0',
      versionType: 'legacy',
    });
    expect(versionFuer('2026-09-02')).toEqual({
      version: '1.0',
      versionType: 'legacy',
    });
    expect(versionFuer('2026-12-19')).toEqual({
      version: '2026.12.19',
      versionType: 'date',
    });
    expect(versionFuer('2027-01-05')).toEqual({
      version: '2027.01.05',
      versionType: 'date',
    });
    // Vor 2.0 ohne Nummer: lieber keine Version als eine erfundene
    expect(versionFuer('2026-10-01')).toEqual({
      version: null,
      versionType: null,
    });
  });

  it('keeps the data consistent', () => {
    for (let i = 1; i < CHANGELOG.length; i++) {
      expect(CHANGELOG[i - 1].datum >= CHANGELOG[i].datum).toBe(true);
    }

    // Die nummerierten Releases sind eingefroren: 2.0 war das letzte.
    expect(Object.keys(LEGACY_RELEASES).sort().at(-1)).toBe(
      LETZTES_LEGACY_RELEASE,
    );

    for (const e of CHANGELOG) {
      expect(e.datum).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      // Jeder Eintrag hat eine Version: alte aus LEGACY_RELEASES, neue
      // aus dem Datum.
      expect(versionFuer(e.datum).version).toBeTruthy();
      expect(['neu', 'verbessert', 'behoben']).toContain(e.art);
      for (const feld of [e.titel, e.text, e.kurz]) {
        expect(feld?.de.trim()).toBeTruthy();
        expect(feld?.en.trim()).toBeTruthy();
      }
    }
  });
});
