import { type EntityManager, In } from 'typeorm';

import { Event, EventStatus } from '../../database/entities/event.entity';
import { Organization } from '../../database/entities/organization.entity';
import {
  OPERATING_MODE_SELECT,
  getOperatingMode,
  isOperatingMode,
  type OperatingMode,
  type OperatingModeOrg,
} from './operating-mode.util';

/**
 * Betriebsart je Veranstaltung. Der Wert der Organisation ist nur noch die
 * Vorgabe fuer neue Veranstaltungen; an der Kasse, im Shop, auf Bons und in
 * Berichten gilt die der Veranstaltung.
 *
 * Diese Datei ersetzt ausschliesslich `operatingMode` und
 * `operatingModeSince` der Organisation. Land, TSE und alle Regeln (Bargeld
 * in Deutschland nur mit aktiver TSE …) bleiben in operating-mode.util.ts
 * und haengen weiter an der Organisation — eine Veranstaltung kann sie nicht
 * uebersteuern.
 */
export interface OperatingModeEvent {
  /** `null` = Vorgabe der Organisation (Zeile einer aelteren API-Version). */
  operatingMode?: string | null;
  operatingModeSince?: Date | string | null;
}

/** Spalten der Veranstaltung, die die Betriebsart braucht. */
export const EVENT_MODE_SELECT = {
  id: true,
  organizationId: true,
  operatingMode: true,
  operatingModeSince: true,
} as const;

/** Streng → frei. */
const RANK: Record<OperatingMode, number> = {
  orders_only: 0,
  cashless: 1,
  full: 2,
};

/** Die strengere von zwei Betriebsarten. */
export function stricterMode(
  a: OperatingMode,
  b: OperatingMode,
): OperatingMode {
  return RANK[a] <= RANK[b] ? a : b;
}

/** Die freiere von zwei Betriebsarten (was insgesamt moeglich ist). */
export function widerMode(a: OperatingMode, b: OperatingMode): OperatingMode {
  return RANK[a] >= RANK[b] ? a : b;
}

/**
 * Organisation mit der Betriebsart der Veranstaltung — Eingabe fuer alle
 * Pruefungen in operating-mode.util.ts. Liefert eine Kopie; nie speichern.
 *
 * Ohne Veranstaltung bleibt die Vorgabe. Fehlt die Spalte im `select`
 * (`undefined`), ist das ein Programmierfehler: lieber abbrechen, als mit
 * der womoeglich freieren Vorgabe weiterzurechnen.
 */
export function withEventMode<T extends OperatingModeOrg>(
  organization: T,
  event: OperatingModeEvent | null | undefined,
): T;
export function withEventMode<T extends OperatingModeOrg>(
  organization: T | null | undefined,
  event: OperatingModeEvent | null | undefined,
): T | null;
export function withEventMode<T extends OperatingModeOrg>(
  organization: T | null | undefined,
  event: OperatingModeEvent | null | undefined,
): T | null {
  if (!organization) return null;
  if (!event) return organization;
  if (event.operatingMode === undefined) {
    throw new Error('Event loaded without operatingMode (EVENT_MODE_SELECT)');
  }
  if (!isOperatingMode(event.operatingMode)) return organization;
  return {
    ...organization,
    operatingMode: event.operatingMode,
    operatingModeSince:
      event.operatingModeSince ?? organization.operatingModeSince ?? null,
  };
}

/** Betriebsart einer Veranstaltung (NULL = Vorgabe der Organisation). */
export function eventOperatingMode(
  organization: OperatingModeOrg | null | undefined,
  event: OperatingModeEvent | null | undefined,
): OperatingMode {
  return getOperatingMode(withEventMode(organization, event));
}

/**
 * Sicher vorbei? Mit zwei Tagen Reserve (Zeitzone, Kulanz); Dauerbetrieb
 * ohne Ende und Veranstaltungen ohne Datum nie. Nur fuer Nachweise und
 * Hinweise — Verkaufsende und Sperren rechnet EventPhaseService genau.
 */
export function isEventOver(
  event: Pick<Event, 'startDate' | 'endDate' | 'isPermanent'>,
  now = new Date(),
): boolean {
  const last = event.endDate ?? (event.isPermanent ? null : event.startDate);
  return !!last && new Date(last).getTime() + 2 * 86_400_000 < now.getTime();
}

/** Betriebsart in SQL: Alias der Veranstaltung und der Organisation. */
export function eventModeSql(event: string, organization: string): string {
  return `COALESCE(${event}.operating_mode, ${organization}.operating_mode)`;
}

type ModeOrganization = Organization;

async function loadOrganization(
  manager: EntityManager,
  organizationId: string,
): Promise<ModeOrganization | null> {
  return manager.findOne(Organization, {
    where: { id: organizationId },
    select: OPERATING_MODE_SELECT,
  });
}

/**
 * Laufende Veranstaltung der Organisation (aktiv vor Test) — hoechstens
 * eine, siehe EventsService.activate. An ihr arbeiten alle Geraete.
 */
export async function findRunningEvent(
  manager: EntityManager,
  organizationId: string,
): Promise<Event | null> {
  const events = await manager.find(Event, {
    where: {
      organizationId,
      status: In([EventStatus.ACTIVE, EventStatus.TEST]),
    },
    select: { ...EVENT_MODE_SELECT, status: true },
  });
  return (
    events.find((e) => e.status === EventStatus.ACTIVE) ?? events[0] ?? null
  );
}

/**
 * Kontext eines Vorgangs mit eigener Veranstaltung (Bestellung, Pfand,
 * Wertmarken, Abrechnung). Auch geloeschte Veranstaltungen zaehlen: ihre
 * Bestellungen lassen sich noch erstatten.
 *
 * Ohne Veranstaltung (Altdaten, unvollstaendige Anfrage) gilt die strengere
 * aus Vorgabe und laufender Veranstaltung — nie mehr als vor der Umstellung
 * und kein Umweg um die Sperre der laufenden Veranstaltung.
 */
export async function loadEventModeContext(
  manager: EntityManager,
  organizationId: string,
  eventId: string | null | undefined,
): Promise<ModeOrganization | null> {
  const organization = await loadOrganization(manager, organizationId);
  if (!organization) return null;
  const event = eventId
    ? await manager.findOne(Event, {
        where: { id: eventId, organizationId },
        select: EVENT_MODE_SELECT,
        withDeleted: true,
      })
    : null;
  if (event) return withEventMode(organization, event);
  const running = await findRunningEvent(manager, organizationId);
  return {
    ...organization,
    operatingMode: stricterMode(
      getOperatingMode(organization),
      eventOperatingMode(organization, running),
    ),
  };
}

/** Wie `loadEventModeContext`, je Veranstaltung ein Kontext. */
export async function loadEventModeContexts(
  manager: EntityManager,
  organizationId: string,
  eventIds: readonly (string | null | undefined)[],
): Promise<Map<string | null, ModeOrganization | null>> {
  const contexts = new Map<string | null, ModeOrganization | null>();
  for (const id of new Set(eventIds.map((e) => e ?? null))) {
    contexts.set(id, await loadEventModeContext(manager, organizationId, id));
  }
  return contexts;
}

/**
 * Kontext eines Geraets bzw. eines Vorgangs, der von sich aus an keiner
 * Veranstaltung haengt (Kassenlade, SumUp-Lesegeraet, Listen fuer die
 * Kasse): die laufende Veranstaltung, sonst die Vorgabe.
 */
export async function loadRunningModeContext(
  manager: EntityManager,
  organizationId: string,
): Promise<ModeOrganization | null> {
  const organization = await loadOrganization(manager, organizationId);
  if (!organization) return null;
  return withEventMode(
    organization,
    await findRunningEvent(manager, organizationId),
  );
}

/**
 * Kontext des Kassenbuchs. Laufende Veranstaltung wie oben. Laeuft keine
 * mehr, muss sich das Bargeld des letzten Festes noch zaehlen und
 * abschoepfen lassen, auch wenn die Vorgabe „Bargeldlos“ ist: dann zaehlt
 * die zuletzt gelaufene Veranstaltung mit, falls sie freier war. In
 * Deutschland braucht das weiter eine aktive TSE (`assertCashAllowed`).
 */
export async function loadCashbookModeContext<T extends OperatingModeOrg>(
  manager: EntityManager,
  organization: T & { id: string },
  now = new Date(),
): Promise<T> {
  const running = await findRunningEvent(manager, organization.id);
  if (running) return withEventMode<T>(organization, running);
  const [last] = await manager.query<{ operating_mode: string | null }[]>(
    `SELECT operating_mode FROM events
      WHERE organization_id = $1 AND deleted_at IS NULL AND NOT is_demo
        AND start_date IS NOT NULL AND start_date <= $2
      ORDER BY COALESCE(end_date, start_date) DESC
      LIMIT 1`,
    [organization.id, now],
  );
  return last?.operating_mode === 'full'
    ? withEventMode<T>(organization, { operatingMode: 'full' })
    : organization;
}

/**
 * Vor jedem Wechsel der Vorgabe: Veranstaltungen ohne eigenen Wert (von
 * einer aelteren API-Version angelegt) behalten die bisherige Vorgabe.
 */
export async function pinEventModes(
  manager: EntityManager,
  organizationId: string,
): Promise<void> {
  await manager.query(
    `UPDATE events e
        SET operating_mode = o.operating_mode,
            operating_mode_since = o.operating_mode_since
       FROM organizations o
      WHERE o.id = e.organization_id AND o.id = $1
        AND e.operating_mode IS NULL`,
    [organizationId],
  );
}
