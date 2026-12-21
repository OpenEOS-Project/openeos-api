import { X509Certificate } from 'crypto';

import type { TseOutage } from '../../database/entities/tse-outage.entity';
import { TSE_CERTIFICATION_ID } from '../tax-office-notifications/notification-planner';

/**
 * Nachschau-Mappe: die Uebersicht fuer eine Kassen-Nachschau (§ 146b AO)
 * auf der Seite „Cloud-TSE“ und die Daten fuer Verfahrensdokumentation
 * und ZIP. Reine Hilfsfunktionen und Typen — der Service sammelt die
 * Daten, das hier ist testbar ohne Datenbank.
 */

export interface NachschauTse {
  serialNumber: string | null;
  /** Hersteller laut TSE-Zertifikat (Aussteller, Feld O), sonst null. */
  manufacturer: string | null;
  /** Art/Modell der TSE (Cloud-TSE). */
  model: string;
  certificationId: string | null;
  certificateExpiresAt: string | null;
  state: 'creating' | 'active' | 'failed' | 'deactivated';
  activatedAt: string | null;
  deactivatedAt: string | null;
}

export interface NachschauEstablishment {
  kind: 'organization' | 'venue';
  name: string;
  address: string;
  /** Erster und letzter Tag der Veranstaltungen (ISO), sonst null. */
  from: string | null;
  to: string | null;
  events: { name: string; startDate: string | null; endDate: string | null }[];
}

export interface NachschauNotification {
  id: string;
  /** `registration` | `change` | `deregistration` */
  kind: string;
  status: string;
  establishmentAddress: string;
  dueAt: string | null;
  submittedAt: string | null;
  /** Transferticket von ELSTER (`providerReference`). */
  transferTicket: string | null;
  testMode: boolean | null;
  receiptAvailable: boolean;
}

export interface NachschauModeChange {
  at: string;
  /** `null`: Veranstaltung mit abweichender Betriebsart angelegt. */
  fromMode: string | null;
  toMode: string;
  bySupport: boolean;
  /** Veranstaltung; `null` = Vorgabe der Organisation. */
  eventName: string | null;
}

export interface NachschauEventMode {
  id: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  mode: string;
  since: string | null;
}

export interface NachschauOutageYear {
  year: number;
  count: number;
  durationMinutes: number;
  topReason: string | null;
}

export interface NachschauOutage {
  startedAt: string;
  endedAt: string | null;
  reason: string;
  failedCount: number;
  serialNumber: string | null;
}

export interface NachschauOverview {
  /** Hat oder hatte die Organisation eine Cloud-TSE (aktiviert)? */
  hasTse: boolean;
  generatedAt: string;
  organization: {
    name: string;
    legalName: string;
    addressLines: string[];
    taxNumber: string | null;
    vatId: string | null;
    wIdNr: string | null;
    country: string | null;
  };
  register: {
    /** Kassen-ID = Client-ID der TSE = DSFinV-K `KASSE_SERIENNR`. */
    clientId: string;
    software: string;
    version: string;
    operator: string;
  };
  tse: {
    current: NachschauTse | null;
    units: NachschauTse[];
    /** Erste Aktivierung einer TSE (Beginn der Aufzeichnung mit TSE). */
    firstActivatedAt: string | null;
  };
  establishments: NachschauEstablishment[];
  taxOffice: {
    /** `automatic` = OpenEOS uebermittelt, `manual` = selbst melden. */
    mode: 'automatic' | 'manual';
    mandate: string;
    notifications: NachschauNotification[];
  };
  operatingMode: {
    /** Vorgabe der Organisation fuer neue Veranstaltungen. */
    mode: string;
    since: string | null;
    /** Wechsel der Vorgabe und der Veranstaltungen, aelteste zuerst. */
    history: NachschauModeChange[];
    /** Betriebsart je Veranstaltung (ohne Demo und geloeschte). */
    events: NachschauEventMode[];
  };
  outages: {
    total: number;
    open: number;
    durationMinutes: number;
    failedTransactions: number;
    byYear: NachschauOutageYear[];
    recent: NachschauOutage[];
  };
  contact: {
    /** `organization` = Kontakt aus den Einstellungen. */
    email: string | null;
    phone: string | null;
    admins: { name: string; email: string }[];
  };
  certificateAvailable: boolean;
  /** Vorschlag fuer den Zeitraum der Mappe (Geschaeftstage, inklusive). */
  defaultPeriod: { from: string; to: string };
}

/**
 * Hersteller der TSE aus ihrem Zertifikat (DER, Base64): Organisation des
 * Ausstellers (`O=`), dazu die BSI-Zertifizierungs-ID, falls sie im
 * Subject steht. Ohne lesbares Zertifikat `null`-Werte — erfunden wird
 * nichts.
 */
export function tseCertificateFacts(certificate: string | null | undefined): {
  manufacturer: string | null;
  certificationId: string | null;
} {
  if (!certificate) return { manufacturer: null, certificationId: null };
  try {
    const cert = new X509Certificate(Buffer.from(certificate, 'base64'));
    const org = /(?:^|\n)O=([^\n]+)/.exec(cert.issuer)?.[1]?.trim() ?? null;
    const id = /BSI-K-TR-\d{4}-\d{4}/.exec(cert.subject)?.[0] ?? null;
    return { manufacturer: org || null, certificationId: id };
  } catch {
    return { manufacturer: null, certificationId: null };
  }
}

/**
 * Zertifizierungs-ID fuer die Anzeige: die von der TSE gemeldete, wenn sie
 * das BSI-Format hat, sonst die aus dem Zertifikat, sonst die gemeldete.
 */
export function displayCertificationId(
  reported: string | null,
  fromCertificate: string | null,
): string | null {
  if (reported && TSE_CERTIFICATION_ID.test(reported)) return reported;
  return fromCertificate ?? reported ?? null;
}

const MINUTE = 60_000;

/** Ausfallprotokoll zusammengefasst: je Jahr Anzahl, Dauer, haeufigster Grund. */
export function summarizeOutages(
  outages: readonly Pick<
    TseOutage,
    'startedAt' | 'endedAt' | 'reason' | 'failedCount'
  >[],
  now: Date,
): Omit<NachschauOverview['outages'], 'recent'> {
  const years = new Map<
    number,
    { count: number; ms: number; reasons: Map<string, number> }
  >();
  let ms = 0;
  let open = 0;
  let failed = 0;
  for (const o of outages) {
    const start = new Date(o.startedAt);
    const end = o.endedAt ? new Date(o.endedAt) : now;
    if (!o.endedAt) open += 1;
    const duration = Math.max(0, end.getTime() - start.getTime());
    ms += duration;
    failed += o.failedCount ?? 0;
    const year = Number(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Berlin',
        year: 'numeric',
      }).format(start),
    );
    const entry = years.get(year) ?? { count: 0, ms: 0, reasons: new Map() };
    entry.count += 1;
    entry.ms += duration;
    entry.reasons.set(o.reason, (entry.reasons.get(o.reason) ?? 0) + 1);
    years.set(year, entry);
  }
  return {
    total: outages.length,
    open,
    durationMinutes: Math.round(ms / MINUTE),
    failedTransactions: failed,
    byYear: [...years.entries()]
      .sort(([a], [b]) => b - a)
      .map(([year, e]) => ({
        year,
        count: e.count,
        durationMinutes: Math.round(e.ms / MINUTE),
        topReason:
          [...e.reasons.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      })),
  };
}

/** Geschaeftstag (YYYY-MM-DD) in Berlin. */
export function berlinDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Vorschlag fuer den Zeitraum: laufendes Jahr bis heute, fruehestens ab
 * der ersten TSE. Lief die letzte TSE schon vor diesem Jahr aus, ab
 * ihrem ersten Tag (sonst waere die Mappe leer).
 */
export function defaultPeriod(
  firstActivatedAt: Date | null,
  lastActivityAt: Date | null,
  now: Date,
): { from: string; to: string } {
  const today = berlinDay(now);
  const yearStart = `${today.slice(0, 4)}-01-01`;
  if (!firstActivatedAt) return { from: yearStart, to: today };
  const first = berlinDay(firstActivatedAt);
  if (lastActivityAt && berlinDay(lastActivityAt) < yearStart) {
    return { from: first, to: today };
  }
  return { from: first > yearStart ? first : yearStart, to: today };
}

/**
 * Zerlegt `[from, to]` (Geschaeftstage, inklusive) in Kalenderjahre — ein
 * DSFinV-K-Export umfasst hoechstens ein Jahr.
 */
export function yearChunks(
  from: string,
  to: string,
): { from: string; to: string }[] {
  const chunks: { from: string; to: string }[] = [];
  let start = from;
  while (start <= to) {
    const yearEnd = `${start.slice(0, 4)}-12-31`;
    const end = yearEnd < to ? yearEnd : to;
    chunks.push({ from: start, to: end });
    start = `${Number(start.slice(0, 4)) + 1}-01-01`;
  }
  return chunks;
}

/** Zeitraum einer Betriebsstaette aus ihren Veranstaltungen. */
export function establishmentPeriod(
  events: readonly { startDate: string | null; endDate: string | null }[],
): { from: string | null; to: string | null } {
  const starts = events
    .map((e) => e.startDate)
    .filter((d): d is string => !!d)
    .sort();
  const ends = events
    .map((e) => e.endDate ?? e.startDate)
    .filter((d): d is string => !!d)
    .sort();
  return { from: starts[0] ?? null, to: ends[ends.length - 1] ?? null };
}

const BOM = String.fromCharCode(0xfeff);

/** CSV mit Semikolon (wie die Exporte von OpenEOS), UTF-8 mit BOM. */
export function toCsv(header: string[], rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header, ...rows].map((r) => r.map(cell).join(';'));
  return Buffer.from(`${BOM}${lines.join('\r\n')}\r\n`, 'utf8');
}
