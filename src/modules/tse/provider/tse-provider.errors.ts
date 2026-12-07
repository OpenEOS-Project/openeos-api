/**
 * Fehler eines Cloud-TSE-Anbieters (docs/plugins.md, Abschnitt 5).
 *
 * Jede fehlgeschlagene Anfrage wird zu genau einer dieser Klassen; die
 * Klasse folgt dem `kind` der Fehlerantwort. `errorCode` ist der stabile
 * Code (`E_TSE_DISABLED`, `E_TIMEOUT` …); unbekannte Codes bleiben als
 * Text erhalten. `requestId` ist die Anfrage-ID beim Anbieter (bzw. unsere
 * eigene, wenn es keine gibt) — sie steht in jedem Log-Eintrag.
 */

export type TseProviderErrorKind =
  | 'auth'
  | 'not_found'
  | 'request'
  | 'validation'
  | 'unavailable'
  | 'timeout'
  | 'not_supported'
  | 'internal';

export interface TseProviderErrorInit {
  operation: string;
  /** HTTP-Status beim Anbieter; `null` ohne Antwort. */
  status: number | null;
  errorCode: string;
  message: string;
  requestId: string;
  durationMs?: number;
}

export class TseProviderError extends Error {
  readonly operation: string;
  readonly status: number | null;
  readonly errorCode: string;
  readonly requestId: string;
  readonly durationMs: number | undefined;

  constructor(init: TseProviderErrorInit) {
    super(
      `TSE provider ${init.operation} failed: ${init.errorCode} (${init.status ?? 'no response'}) ${init.message} [request ${init.requestId}]`,
    );
    this.name = new.target.name;
    this.operation = init.operation;
    this.status = init.status;
    this.errorCode = init.errorCode;
    this.requestId = init.requestId;
    this.durationMs = init.durationMs;
  }

  get kind(): TseProviderErrorKind {
    return 'internal';
  }

  /** Lohnt ein spaeterer Versuch (Ausfall, Wartung, Last)? */
  get retryable(): boolean {
    return false;
  }
}

/** Zugangsdaten beim Anbieter falsch (oder Plugin-Secret falsch). */
export class TseProviderAuthError extends TseProviderError {
  override get kind(): TseProviderErrorKind {
    return 'auth';
  }
}

/** Job, TSE oder Export unbekannt. */
export class TseProviderNotFoundError extends TseProviderError {
  override get kind(): TseProviderErrorKind {
    return 'not_found';
  }
}

/** Fachlicher Fehler (z. B. `E_CLIENT_ALREADY_REGISTERED`). */
export class TseProviderRequestError extends TseProviderError {
  override get kind(): TseProviderErrorKind {
    return 'request';
  }
}

/** Anfrage passt nicht zum Schema (Programmierfehler bei uns). */
export class TseProviderValidationError extends TseProviderError {
  override get kind(): TseProviderErrorKind {
    return 'validation';
  }
}

/** Funktion bietet dieser Anbieter nicht an. */
export class TseProviderNotSupportedError extends TseProviderError {
  override get kind(): TseProviderErrorKind {
    return 'not_supported';
  }
}

/**
 * Voruebergehend nicht nutzbar: Last, Wartung, TSE gestoppt/defekt,
 * keine Antwort, Netzfehler oder Zeitueberschreitung.
 */
export class TseProviderUnavailableError extends TseProviderError {
  override get kind(): TseProviderErrorKind {
    return 'unavailable';
  }
  override get retryable(): boolean {
    return this.errorCode !== 'E_TSE_DEFECT';
  }
}

/** Keine Antwort innerhalb der Frist. Ob der Aufruf verarbeitet wurde, ist offen. */
export class TseProviderTimeoutError extends TseProviderUnavailableError {
  override get kind(): TseProviderErrorKind {
    return 'timeout';
  }
}

export function isTseProviderError(error: unknown): error is TseProviderError {
  return error instanceof TseProviderError;
}

/** Fehlercode fuer Protokoll und Datenbank, auch fuer fremde Fehler. */
export function errorCodeOf(error: unknown): string {
  if (isTseProviderError(error)) return error.errorCode;
  return 'E_INTERNAL';
}

/** Kurzer Text fuer Protokoll und Datenbank (ohne Zugangsdaten). */
export function errorMessageOf(error: unknown, max = 500): string {
  const text =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'unknown error';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Fehlerklasse zu einem `kind` der Fehlerantwort. */
export function tseProviderErrorOfKind(
  kind: string,
  init: TseProviderErrorInit,
): TseProviderError {
  switch (kind) {
    case 'auth':
      return new TseProviderAuthError(init);
    case 'not_found':
      return new TseProviderNotFoundError(init);
    case 'request':
      return new TseProviderRequestError(init);
    case 'validation':
      return new TseProviderValidationError(init);
    case 'not_supported':
      return new TseProviderNotSupportedError(init);
    case 'timeout':
      return new TseProviderTimeoutError(init);
    case 'unavailable':
      return new TseProviderUnavailableError(init);
    default:
      return new TseProviderError(init);
  }
}

/** `kind` aus dem HTTP-Status, wenn die Antwort keinen nennt. */
export function kindOfStatus(status: number): TseProviderErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 422) return 'validation';
  if (status === 501) return 'not_supported';
  if (status === 504) return 'timeout';
  if (status === 429 || status >= 500) return 'unavailable';
  if (status >= 400 && status < 500) return 'request';
  return 'internal';
}
