/**
 * Zentrale fachliche Entscheidungen fuer die Kassenmeldung (Mitteilung
 * ueber elektronische Aufzeichnungssysteme, § 146a Abs. 4 AO).
 *
 * Alles, was steuerlich noch nicht abschliessend geklaert ist, steht hier
 * an einer Stelle — mit Verweis auf die offene Frage an die
 * Steuerberatung. Aendert sich eine Antwort, wird nur diese Datei
 * angepasst (und die Doku „Kassenmeldung“).
 *
 * Offene Fragen (Stand 2026-12-04, Fragenliste an die Steuerberatung):
 * - S-K1 Was ist „das System“ einer Cloud-Kasse? Heute: **eine** Kasse je
 *   Organisation (Seriennummer = TSE-Client `OEOS-…`), Endgeraete sind
 *   Eingabegeraete (`SYSTEM_KIND`, `systemsPerOrganization`).
 * - S-K2 Betriebsstaette bei Festen: Festort mit abweichender Anschrift =
 *   eigene Betriebsstaette (`venueEstablishments`), und wann sie wieder
 *   abgemeldet wird (`venueLifecycle`).
 * - S-K3 Reiner TSE-Wechsel meldepflichtig? Heute nein (BMF-FAQ), deshalb
 *   loest ein TSE-Wechsel allein keine Mitteilung aus (`notifyTseChange`).
 * - S-K4 Genuegt das Haekchen beim Kauf als Auftrag (`requireMandate`)?
 * - S-K5 Kleine Vereine ohne Steuernummer: keine automatische Mitteilung,
 *   Steuernummer ist Pflicht.
 * - S-K6 Anschaffung = Beginn der Zurverfuegungstellung (erste Freischaltung
 *   mit TSE) oder Vertragsbeginn (`acquisitionDate`); Ausserbetriebnahme =
 *   Abschalten der Cloud-TSE-Integration (`decommissionTrigger`).
 */

/** Art des Systems im allgemeinen Modell (`pc` | `tablet` | `register`). */
export type RecordingSystemKind = 'pc' | 'tablet' | 'register';

export interface TaxOfficeNotificationPolicy {
  /**
   * Art der Cloud-Kasse. „Tablet-/App-Kassen-Systeme“ passt zu Kasse im
   * Browser bzw. in der App auf Tablets/Smartphones (S-K1).
   */
  systemKind: RecordingSystemKind;
  /** Bezeichnung des Modells in der Mitteilung. */
  model: string;
  /** Software-Name in der Mitteilung. */
  software: string;
  /**
   * Anschaffung: `first_tse_activation` (erste aktive Cloud-TSE der
   * Organisation, „Beginn der Zurverfuegungstellung“, Steuerberatung
   * 2026-11-10 S4) oder `organization_created` (Registrierung) (S-K6).
   */
  acquisitionDate: 'first_tse_activation' | 'organization_created';
  /**
   * Ausserbetriebnahme der Kasse an der Vereinsanschrift: wenn die
   * Integration Cloud-TSE aus ist und keine TSE mehr laeuft — Datum =
   * Abmeldung der letzten TSE (S-K6). Monatliche TSE-Wechsel sind keine
   * Ausserbetriebnahme der Kasse.
   */
  decommissionTrigger: 'tse_integration_disabled';
  /**
   * Abweichende Festorte bilden eigene Betriebsstaetten (Doku „Cloud-TSE →
   * Mitteilung“, S-K2). `false` = alles an der Vereinsanschrift.
   */
  venueEstablishments: boolean;
  /**
   * Festort-Betriebsstaette nach dem letzten Fest dort wieder abmelden
   * (`after_last_event`: Ausserbetriebnahme = Ende des letzten Festes,
   * wenn dort keine weitere Veranstaltung ansteht) oder angemeldet lassen
   * (`keep`) (S-K2).
   */
  venueLifecycle: 'after_last_event' | 'keep';
  /** Ein reiner TSE-Wechsel loest keine Mitteilung aus (S-K3). */
  notifyTseChange: boolean;
  /** Eine neue Software-Version loest keine Mitteilung aus. */
  notifySoftwareVersionChange: boolean;
  /** Ohne erteilten Auftrag wird nichts uebermittelt (S-K4). */
  requireMandate: true;
  /** Frist nach dem Ereignis in Monaten (§ 146a Abs. 4 Satz 1 AO). */
  deadlineMonths: number;
}

export const TAX_OFFICE_NOTIFICATION_POLICY: TaxOfficeNotificationPolicy = {
  systemKind: 'tablet',
  model: 'OpenEOS Cloud-Kasse',
  software: 'OpenEOS',
  acquisitionDate: 'first_tse_activation',
  decommissionTrigger: 'tse_integration_disabled',
  venueEstablishments: true,
  venueLifecycle: 'after_last_event',
  notifyTseChange: false,
  notifySoftwareVersionChange: false,
  requireMandate: true,
  deadlineMonths: 1,
};

/** Grund der Ausserbetriebnahme in der Mitteilung. */
export const DECOMMISSION_REASON_INTEGRATION_OFF =
  'Nutzung der Kasse mit Cloud-TSE beendet';
export const DECOMMISSION_REASON_VENUE = 'Veranstaltung am Festort beendet';
