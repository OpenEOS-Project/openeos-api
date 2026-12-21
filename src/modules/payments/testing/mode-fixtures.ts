import { Event } from '../../../database/entities/event.entity';
import { Order } from '../../../database/entities/order.entity';
import { Organization } from '../../../database/entities/organization.entity';

/**
 * Fuer Unit-Tests der Geldwege: dieselbe wirksame Betriebsart einmal aus der
 * Vorgabe der Organisation und einmal aus der Veranstaltung — dann steht die
 * Vorgabe absichtlich auf dem Gegenteil. Ein Weg, der noch die Organisation
 * fragt, faellt so in beiden Richtungen auf. Umgeschaltet wird in den
 * `*.event-mode.spec.ts`, die dieselben Faelle noch einmal laden.
 */
export type ModeSource = 'organization' | 'event';

interface ModeOrganization {
  operatingMode?: string | null;
}

let source: ModeSource = 'organization';

export function setModeSource(next: ModeSource): void {
  source = next;
}

export function isEventModeSource(): boolean {
  return source === 'event';
}

/** Zeile der Organisation, wie sie in der Datenbank steht. */
export function organizationRow<T extends object | null>(effective: T): T {
  if (source === 'organization' || !effective) return effective;
  const mode = (effective as ModeOrganization).operatingMode;
  return {
    ...effective,
    operatingMode: (mode ?? 'full') === 'full' ? 'orders_only' : 'full',
  };
}

/** Betriebsart-Spalten der Veranstaltung. */
export function eventModeColumns(effective: object | null): {
  operatingMode: string | null;
  operatingModeSince: Date | null;
} {
  return {
    operatingMode:
      source === 'event'
        ? ((effective as ModeOrganization | null)?.operatingMode ?? 'full')
        : null,
    operatingModeSince: null,
  };
}

/** Nur die Abfragen aus event-operating-mode.ts (Organisation, Event). */
export function modeManager(
  effective: () => object | null,
  event: object = { id: 'event-1', status: 'active' },
) {
  const eventRow = () => ({ ...event, ...eventModeColumns(effective()) });
  return {
    findOne: jest.fn((entity: unknown, _options?: unknown) =>
      Promise.resolve(
        entity === Organization
          ? organizationRow(effective())
          : entity === Event
            ? eventRow()
            : null,
      ),
    ),
    find: jest.fn((entity: unknown, _options?: unknown) =>
      Promise.resolve(entity === Event ? [eventRow()] : []),
    ),
  };
}

/** Repository der Organisation samt `manager`. */
export function modeOrganizationRepository(
  effective: () => object | null,
  event?: object,
) {
  return {
    findOne: jest.fn(() => Promise.resolve(organizationRow(effective()))),
    manager: modeManager(effective, event),
  };
}

/** Manager der Sammelzahlung: Betriebsart und die gewaehlten Bestellungen. */
export function batchManager(effective: () => object | null) {
  const manager = modeManager(effective);
  const { find } = manager;
  return {
    ...manager,
    find: jest.fn((entity: unknown, options?: unknown) =>
      entity === Order
        ? Promise.resolve([{ id: 'order-1', eventId: 'event-1' }] as object[])
        : find(entity, options),
    ),
  };
}

export type BatchManager = ReturnType<typeof batchManager>;

/** Abgewiesen, bevor eine Bestellung gesperrt wurde. */
export function expectNoOrderLock(manager: BatchManager): void {
  for (const [, options] of manager.find.mock.calls) {
    expect(options ?? {}).not.toHaveProperty('lock');
  }
}

/**
 * Dasselbe fuer Datenbank-Tests: die Veranstaltungen uebernehmen die
 * Betriebsart, danach steht die Vorgabe auf dem Gegenteil. Ohne Umschalten
 * (`organization`) passiert nichts.
 */
export async function applyModeSource(
  query: (sql: string, params: unknown[]) => Promise<unknown>,
  organizationId: string,
): Promise<void> {
  if (source === 'organization') return;
  await query(
    `UPDATE events e SET operating_mode = o.operating_mode
       FROM organizations o
      WHERE o.id = e.organization_id AND o.id = $1`,
    [organizationId],
  );
  await query(
    `UPDATE organizations
        SET operating_mode = CASE operating_mode
              WHEN 'full' THEN 'orders_only' ELSE 'full' END
      WHERE id = $1`,
    [organizationId],
  );
}
