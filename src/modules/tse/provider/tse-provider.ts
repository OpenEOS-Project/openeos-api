import type {
  CallOptions,
  CreateTseRequest,
  CreatedTse,
  CreditInfo,
  DownloadResult,
  ExportStatus,
  Timed,
  TransactionRequest,
  TransactionResponse,
  TseCreationStatus,
  TseCredentials,
  TseInfo,
  TseProviderHealth,
  UsageReport,
} from './tse-provider.types';

/**
 * Schnittstelle zu einem Cloud-TSE-Anbieter. Der Kern (Units, Signatur,
 * Exporte, Monatszyklus, DSFinV-K) spricht nur hierueber mit der TSE.
 *
 * Implementierungen:
 * - `HttpTseProvider`: spricht mit einem Plugin-Dienst (docs/plugins.md),
 * - `FakeTseProvider`: simulierte TSE im Speicher (Tests, e2e, Entwicklung),
 * - `UnconfiguredTseProvider`: keine TSE eingerichtet (jeder Aufruf: 503).
 *
 * Alle Aufrufe werfen bei Fehlern einen `TseProviderError`.
 */
export abstract class TseProvider {
  /** Kurzname des Anbieters fuer `tse_units.provider` (max. 20 Zeichen). */
  abstract readonly name: string;

  /** Eingerichtet? (Ohne: Oberflaeche und API bieten keine TSE an.) */
  abstract readonly configured: boolean;

  abstract health(): Promise<TseProviderHealth>;

  private capabilityCache: { at: number; value: Set<string> } | null = null;

  /** Faehigkeiten laut Health-Endpunkt, 5 Minuten zwischengespeichert. */
  async capabilities(): Promise<Set<string>> {
    const cached = this.capabilityCache;
    if (cached && Date.now() - cached.at < 5 * 60_000) return cached.value;
    const value = new Set((await this.health()).capabilities);
    this.capabilityCache = { at: Date.now(), value };
    return value;
  }

  // ------------------------------------------------------------ Anlage

  /** Legt eine TSE an (kostet ab hier). `idempotencyKey`: unsere Unit-ID. */
  abstract createTse(
    req: CreateTseRequest,
    options: { idempotencyKey: string },
  ): Promise<Timed<CreatedTse>>;

  /** Stand der Anlage; der Zugang kommt bei Erfolg ggf. nur einmal. */
  abstract creationStatus(
    creationId: string,
  ): Promise<Timed<TseCreationStatus>>;

  // ------------------------------------------------------------- TSE

  /**
   * Status, Zertifikat, oeffentlicher Schluessel, BSI-ID. Mit
   * `deactivated: true` auch fuer abgeschaltete TSEs (Faehigkeit
   * `deactivated_info`).
   */
  abstract info(
    tse: TseCredentials,
    options?: { deactivated?: boolean },
  ): Promise<Timed<TseInfo>>;

  /** Endgueltig ausser Betrieb nehmen (`E_TSE_DISABLED`, wenn schon aus). */
  abstract disable(tse: TseCredentials): Promise<Timed<null>>;

  abstract registerClient(
    tse: TseCredentials,
    clientId: string,
  ): Promise<Timed<null>>;

  abstract deregisterClient(
    tse: TseCredentials,
    clientId: string,
  ): Promise<Timed<null>>;

  abstract listClients(tse: TseCredentials): Promise<Timed<string[]>>;

  // ------------------------------------------------------- Transaktionen

  abstract startTransaction(
    tse: TseCredentials,
    req: TransactionRequest,
    timeoutMs?: number,
  ): Promise<Timed<TransactionResponse>>;

  abstract updateTransaction(
    tse: TseCredentials,
    transactionNumber: number,
    req: TransactionRequest,
    timeoutMs?: number,
  ): Promise<Timed<TransactionResponse>>;

  abstract finishTransaction(
    tse: TseCredentials,
    transactionNumber: number,
    req: TransactionRequest,
    timeoutMs?: number,
  ): Promise<Timed<TransactionResponse>>;

  /** Letzte Antwort fuer einen Client (teuer, nur fuer den Abgleich). */
  abstract getLastTransactionResponse(
    tse: TseCredentials,
    clientId: string,
  ): Promise<Timed<TransactionResponse>>;

  /** Nummern aller begonnenen, nicht beendeten Transaktionen. */
  abstract listStartedTransactions(
    tse: TseCredentials,
  ): Promise<Timed<number[]>>;

  // ------------------------------------------------------------ Exporte

  abstract listExports(tse: TseCredentials): Promise<Timed<ExportStatus[]>>;

  abstract startExport(tse: TseCredentials): Promise<Timed<{ id: string }>>;

  abstract exportStatus(
    tse: TseCredentials,
    exportId: string,
  ): Promise<Timed<ExportStatus>>;

  /** TAR nach `targetPath` laden (erst `.part`, dann umbenennen), mit SHA-256. */
  abstract downloadExport(
    tse: TseCredentials,
    exportId: string,
    targetPath: string,
  ): Promise<DownloadResult>;

  /** Export beim Anbieter endgueltig loeschen — erst nach sicherer Ablage. */
  abstract deleteExport(
    tse: TseCredentials,
    exportId: string,
  ): Promise<Timed<null>>;

  // ---------------------------------------------- Plattform (optional)

  /** Nutzungsbericht des Monats (Faehigkeit `usage_report`). */
  abstract usageReport(
    year: number,
    month: number,
    options?: CallOptions,
  ): Promise<Timed<UsageReport>>;

  /** Guthaben/Kontingent der Plattform (Faehigkeit `credit_info`). */
  abstract creditInfo(): Promise<Timed<CreditInfo>>;
}
