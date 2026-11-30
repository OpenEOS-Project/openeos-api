import type { EventVenue } from '../../database/entities/event.entity';

/**
 * Betriebsstaetten fuer die Mitteilung nach § 146a Abs. 4 AO
 * (Entscheidung 2026-11-30): je Betriebsstaette eine Mitteilung (AEAO zu
 * § 146a Nr. 1.16.2). Standard ist die Anschrift der Organisation; eine
 * Veranstaltung mit abweichendem Festort (`events.venue`) bildet eine
 * eigene Gruppe. Gleiche Anschriften (Strasse, PLZ, Ort ohne Gross-/
 * Kleinschreibung und Leerzeichen) landen in derselben Gruppe.
 *
 * Ob ein Festort steuerlich eine eigene Betriebsstaette ist, entscheidet
 * nicht OpenEOS — wir gruppieren nur nach Anschrift.
 */

export interface EstablishmentEvent {
  id: string;
  name: string;
  startDate: Date | null;
  endDate: Date | null;
  venue: EventVenue | null;
}

export interface EstablishmentTse {
  serialNumber: string | null;
  activatedAt: Date | null;
  deactivatedAt: Date | null;
}

export interface ElsterEstablishment {
  /** Stabiler Schluessel aus der Anschrift (fuer die spaetere Meldung). */
  key: string;
  /** `organization` = Anschrift der Organisation, `venue` = Festort. */
  kind: 'organization' | 'venue';
  name: string;
  street: string;
  zip: string;
  city: string;
  complete: boolean;
  events: {
    id: string;
    name: string;
    startDate: string | null;
    endDate: string | null;
  }[];
  /** Seriennummern der TSEs, die waehrend dieser Veranstaltungen aktiv waren. */
  tseSerialNumbers: string[];
}

const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, ' ');

export function establishmentKey(a: {
  street: string;
  zip: string;
  city: string;
}): string {
  return [norm(a.street), norm(a.zip), norm(a.city)].join('|');
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

/** War die TSE waehrend der Veranstaltung aktiv? */
function overlaps(unit: EstablishmentTse, event: EstablishmentEvent): boolean {
  if (!unit.activatedAt || !event.startDate) return false;
  const from = new Date(event.startDate).getTime();
  const to = new Date(event.endDate ?? event.startDate).getTime();
  const active = new Date(unit.activatedAt).getTime();
  const inactive = unit.deactivatedAt
    ? new Date(unit.deactivatedAt).getTime()
    : Number.POSITIVE_INFINITY;
  return active <= to && inactive >= from;
}

export function groupEstablishments(
  organization: { name: string; street: string; zip: string; city: string },
  events: readonly EstablishmentEvent[],
  units: readonly EstablishmentTse[],
): ElsterEstablishment[] {
  const home: ElsterEstablishment = {
    key: establishmentKey(organization),
    kind: 'organization',
    name: organization.name,
    street: organization.street,
    zip: organization.zip,
    city: organization.city,
    complete: !!(organization.street && organization.zip && organization.city),
    events: [],
    tseSerialNumbers: [],
  };
  const groups = new Map<string, ElsterEstablishment>([[home.key, home]]);
  const byGroup = new Map<string, EstablishmentEvent[]>();

  for (const event of events) {
    const venue = event.venue;
    let group = home;
    if (venue && venue.street && venue.zip && venue.city) {
      const key = establishmentKey(venue);
      group =
        groups.get(key) ??
        ({
          key,
          kind: 'venue',
          name: venue.name,
          street: venue.street,
          zip: venue.zip,
          city: venue.city,
          complete: true,
          events: [],
          tseSerialNumbers: [],
        } satisfies ElsterEstablishment);
      groups.set(key, group);
    }
    group.events.push({
      id: event.id,
      name: event.name,
      startDate: iso(event.startDate),
      endDate: iso(event.endDate),
    });
    byGroup.set(group.key, [...(byGroup.get(group.key) ?? []), event]);
  }

  for (const group of groups.values()) {
    const groupEvents = byGroup.get(group.key) ?? [];
    group.tseSerialNumbers = units
      .filter((u) => u.serialNumber && groupEvents.some((e) => overlaps(u, e)))
      .map((u) => u.serialNumber as string);
  }
  return [...groups.values()];
}
