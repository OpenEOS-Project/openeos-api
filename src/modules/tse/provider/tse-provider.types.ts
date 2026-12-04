/**
 * Datentypen der Schnittstelle zwischen Kern und Cloud-TSE-Anbieter
 * (docs/plugins.md, Abschnitt „TSE plugin“). Herstellerneutral: der Kern
 * kennt nur diese Formen, der Anbieter (Plugin) uebersetzt sie.
 */

/** Zugang zu genau einer TSE; das Token liegt verschluesselt im Kern. */
export interface TseCredentials {
  serialNumber: string;
  accessToken: string;
}

export interface CreateTseRequest {
  /** Freitext bis 512 Byte (Organisation, Client, Unit). */
  metadata: string;
}

export interface CreatedTse {
  creationId: string;
  /** Tarif/Produkt beim Anbieter, wird in `tse_units.product_type` gespeichert. */
  productType: string | null;
}

export interface TseCreationStatus {
  /** `pending` | `success` | `failure` */
  status: string;
  serialNumber: string | null;
  /** Kommt bei manchen Anbietern genau einmal — sofort speichern. */
  accessToken: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

/** Kontingent des Tarifs (anbieterspezifisch, nur Anzeige). */
export interface ProductTypeUsage {
  mode: string;
  billingPeriodMonths: number | null;
  signaturesCurrentMonth: number | null;
  signatureDuration: number | null;
  signatureLimit: number | null;
  signaturesRemainingUntilNextLimit: number | null;
  topUpAmount: number | null;
  topUpsCurrentMonth: number | null;
  slowdownActive: boolean | null;
}

export interface TseInfo {
  serialNumber: string;
  productType: string | null;
  creditClientId: string | null;
  createdAt: number | null;
  deactivatedAt: number | null;
  /** BSI-Zertifizierungs-ID (BSI-K-TR-…). */
  certificationId: string | null;
  publicKey: string | null;
  healthState: string | null;
  initializationState: string | null;
  storageCapacity: number | null;
  storageUsed: number | null;
  numStartedTransactions: number | null;
  maxStartedTransactions: number | null;
  createdSignatures: number | null;
  numRegisteredClients: number | null;
  maxRegisteredClients: number | null;
  certificateExpirationDate: number | null;
  maxUpdateDelay: number | null;
  softwareVersion: string | null;
  logTimeFormat: string | null;
  signatureAlgorithm: string | null;
  transactionSignaturesPerMonth: Record<string, number>;
  productTypeUsage: ProductTypeUsage | null;
  metadata: string | null;
  /** Zertifikat der TSE (DER, Base64) fuer DSFinV-K Stamm_TSE. */
  certificate: string | null;
}

export interface TransactionRequest {
  clientId: string;
  processType: string;
  /** Klartext (UTF-8); der Anbieter kodiert selbst. */
  processData: string;
}

export interface TransactionResponse {
  transactionNumber: number;
  /** Unix-Zeit in Sekunden (Log-Zeit der TSE). */
  signatureCreationTime: number;
  signatureCounter: number;
  /** Base64. */
  signatureValue: string;
}

export interface ExportStatus {
  id: string;
  /** Unix-Zeit in Sekunden. */
  createdAt: number | null;
  /** `pending` | `success` | `failure` */
  status: string;
  /** Datei liegt bereit (`downloadExport`). */
  downloadable: boolean;
  filename: string | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface UsageReport {
  createdTses: Array<{ tseSerialNumber: string; productType: string }>;
  activeTses: Array<{
    tseSerialNumber: string;
    productType: string;
    autoTopUps: number | null;
  }>;
  deactivatedTses: Array<{ tseSerialNumber: string; productType: string }>;
}

export interface CreditInfo {
  state: string;
  remainingTses: number | null;
  validProductTypes: string[];
}

export interface DownloadResult {
  path: string;
  sha256: string;
  sizeBytes: number;
  durationMs: number;
}

/** Ergebnis mit Anfrage-ID (fuer `tse_transactions`) und Dauer. */
export interface Timed<T> {
  value: T;
  requestId: string;
  durationMs: number;
}

export type TseProviderCapability =
  | 'usage_report'
  | 'deactivated_info'
  | 'credit_info';

export interface TseProviderHealth {
  name: string;
  version: string;
  protocol: number;
  capabilities: string[];
  ready: boolean;
}

/** Zeitlimit je Aufruf (ms); ohne Angabe gilt das Verwaltungs-Limit. */
export interface CallOptions {
  timeoutMs?: number;
}
