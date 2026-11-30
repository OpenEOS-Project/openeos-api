import type { EventVenue } from '../../database/entities/event.entity';

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * Festort aus Formular/API speichern: getrimmt; `null` oder komplett leer =
 * an der Anschrift der Organisation. `undefined` = unveraendert.
 */
export function normalizeEventVenue(
  input: Partial<EventVenue> | null | undefined,
): EventVenue | null | undefined {
  if (input === undefined) return undefined;
  if (input === null) return null;
  const venue = {
    name: text(input.name),
    street: text(input.street),
    zip: text(input.zip),
    city: text(input.city),
  };
  if (!venue.name && !venue.street && !venue.zip && !venue.city) return null;
  return venue;
}

/** Gespeicherter Festort, wenn vollstaendig (sonst null). */
export function eventVenueOf(event: {
  venue?: EventVenue | null;
}): EventVenue | null {
  const v = event.venue;
  if (!v || typeof v !== 'object') return null;
  const venue = normalizeEventVenue(v);
  return venue && venue.street && venue.zip && venue.city ? venue : null;
}
