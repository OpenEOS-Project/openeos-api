/**
 * Ist die automatische Kassenmeldung (§ 146a Abs. 4 AO) eingerichtet?
 * Nur mit `KASSENMELDUNG_PLUGIN_URL` + `KASSENMELDUNG_PLUGIN_SECRET` und
 * nicht `KASSENMELDUNG_ENABLED=false`. Ohne Imports, damit auch Module
 * ausserhalb der Kassenmeldung (Kauf, Auftrag, Buchungsmail) es pruefen
 * koennen, ohne einen Importzyklus.
 */
export function kassenmeldungConfig(get: (key: string) => string | undefined): {
  url: string;
  secret: string;
} | null {
  const url = get('KASSENMELDUNG_PLUGIN_URL')?.trim();
  const secret = get('KASSENMELDUNG_PLUGIN_SECRET')?.trim();
  const enabled =
    (get('KASSENMELDUNG_ENABLED') ?? 'true').trim().toLowerCase() !== 'false';
  if (!url || !secret || !enabled) return null;
  return { url, secret };
}

/** Kurzform: `true`, wenn OpenEOS die Mitteilung selbst uebermittelt. */
export function isKassenmeldungAutomatic(
  get: (key: string) => string | undefined,
): boolean {
  return kassenmeldungConfig(get) !== null;
}
