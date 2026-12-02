/**
 * Bruecke zum Storno einer Freischaltung (EventUnlockCancellationService),
 * ohne dass das TSE-Modul das Veranstaltungsmodul importiert (das
 * importiert umgekehrt dieses Modul). Das Veranstaltungsmodul stellt den
 * Dienst unter diesem Token bereit; TseUnitService holt ihn zur Laufzeit.
 */
export const TSE_FREE_CANCELLATION_POLICY = 'TSE_FREE_CANCELLATION_POLICY';

export interface FreeCancellationPolicy {
  /**
   * Veranstaltungen (aus `eventIds`), deren Freischaltung die Organisation
   * jetzt noch kostenlos stornieren kann, mit dem Ende der Frist. Fehlt
   * eine Veranstaltung, ist kein kostenloser Storno (mehr) moeglich.
   */
  freeCancellationDeadlines(
    organizationId: string,
    eventIds: readonly string[],
    now: Date,
  ): Promise<Map<string, Date>>;
}
