import { randomInt } from 'crypto';
import { EntityManager, In } from 'typeorm';
import { Event, EventStatus } from '../../database/entities/event.entity';
import { DiningTable } from '../../database/entities/dining-table.entity';
import { QrCode, QrCodeType } from '../../database/entities/qr-code.entity';

/**
 * Tisch-QR-Codes fuer die Bestellung ueber den Shop.
 *
 * Der Code ist ein zufaelliges Kuerzel (kein Tischname): wer am Tisch A07
 * sitzt, kann daraus nicht den Code von Tisch A08 ableiten. Der Shop kennt
 * nur den Code; Tisch und Veranstaltung loest die API auf — beim Scannen
 * (`GET public/shop/table-codes/:code`) und noch einmal beim Bezahlen.
 */

/** Ohne leicht verwechselbare Zeichen (0/O, 1/I/L). */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
/** 10 Zeichen aus 31 ≈ 49 Bit — nicht zu erraten, kurz genug fuer den QR-Code. */
export const QR_TOKEN_LENGTH = 10;

export function generateQrToken(length = QR_TOKEN_LENGTH): string {
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** Gross geschrieben und ohne Leerzeichen; Unsinn → null. */
export function normalizeQrToken(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return /^[A-Z0-9-]{4,50}$/.test(code) ? code : null;
}

/** Basis des Shops (wie die Ruecksprungadresse von SumUp). */
export function shopBaseUrl(): string {
  return (
    process.env.SHOP_RETURN_URL_BASE || 'https://shop.openeos.de'
  ).replace(/\/+$/, '');
}

/** Adresse hinter dem QR-Code: der Shop loest den Code auf. */
export function qrScanUrl(code: string): string {
  return `${shopBaseUrl()}/t/${encodeURIComponent(code)}`;
}

export interface ResolvedTableCode {
  qrCode: QrCode;
  /** Aktuelle Bezeichnung des Tisches (sonst die gespeicherte Nummer). */
  tableNumber: string;
  tableId: string | null;
}

/**
 * Aktiver Tisch-QR-Code mit gueltigem Tisch, sonst null. Ist der Tisch
 * geloescht oder ausgeschaltet, gilt der Code nicht mehr (der Gast bestellt
 * sonst an einen Tisch, den es nicht gibt).
 */
export async function findTableCode(
  manager: EntityManager,
  rawCode: unknown,
): Promise<ResolvedTableCode | null> {
  const code = normalizeQrToken(rawCode);
  if (!code) return null;
  const qrCode = await manager.getRepository(QrCode).findOne({
    where: { code, isActive: true, type: QrCodeType.TABLE },
  });
  if (!qrCode) return null;

  if (qrCode.tableId) {
    const table = await manager.getRepository(DiningTable).findOne({
      where: { id: qrCode.tableId, organizationId: qrCode.organizationId },
    });
    if (!table || !table.isActive || table.deletedAt) return null;
    return { qrCode, tableNumber: table.label, tableId: table.id };
  }
  const tableNumber = qrCode.tableNumber?.trim();
  if (!tableNumber) return null;
  return { qrCode, tableNumber, tableId: null };
}

function shopIsLive(event: Event | null | undefined): event is Event {
  return (
    !!event &&
    event.settings?.shop?.enabled === true &&
    (event.status === EventStatus.ACTIVE || event.status === EventStatus.TEST)
  );
}

/**
 * Veranstaltung, in deren Shop ein Code fuehrt: die feste Veranstaltung des
 * Codes oder — bei Codes fuer „jede Veranstaltung“ — die laufende
 * Veranstaltung der Organisation mit eingeschaltetem Shop (aktiv vor Test,
 * dann die mit dem spaetesten Beginn). Ohne passenden Shop null.
 */
export async function eventForTableCode(
  manager: EntityManager,
  qrCode: QrCode,
): Promise<Event | null> {
  const events = manager.getRepository(Event);
  if (qrCode.eventId) {
    const event = await events.findOne({
      where: { id: qrCode.eventId, organizationId: qrCode.organizationId },
    });
    return shopIsLive(event) ? event : null;
  }
  const candidates = (
    await events.find({
      where: {
        organizationId: qrCode.organizationId,
        status: In([EventStatus.ACTIVE, EventStatus.TEST]),
      },
    })
  ).filter(shopIsLive);
  candidates.sort((a, b) => {
    const rank = (e: Event) => (e.status === EventStatus.ACTIVE ? 0 : 1);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    return (b.startDate?.getTime() ?? 0) - (a.startDate?.getTime() ?? 0);
  });
  return candidates[0] ?? null;
}

/** Gilt der Code im Shop dieser Veranstaltung? */
export function tableCodeFitsEvent(qrCode: QrCode, event: Event): boolean {
  return (
    qrCode.organizationId === event.organizationId &&
    (!qrCode.eventId || qrCode.eventId === event.id)
  );
}

/** Tischservice im Shop: ohne Angabe an (Bestand). */
export function tableServiceEnabled(event: Event): boolean {
  return event.settings?.enableTableService !== false;
}
