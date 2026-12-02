import { BadRequestException } from '@nestjs/common';
import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import type { Event } from '../../database/entities';

/**
 * Regeln fuer Demo-Veranstaltungen (`events.is_demo`), an einer Stelle,
 * damit Freischalten, Abrechnen und Aktivieren dieselbe Meldung liefern.
 *
 * Eine Demo steht immer im Testmodus: sie kostet nichts, wird nie
 * freigeschaltet oder aktiviert und loest damit nie eine TSE, eine
 * Rechnung oder echte Umsaetze aus. Wer mit dem Inhalt weiterarbeiten will,
 * legt eine eigene Veranstaltung an und uebernimmt die Karte als Vorlage.
 */
export function assertNotDemoEvent(
  event: Pick<Event, 'isDemo'> | null | undefined,
): void {
  if (!event?.isDemo) return;
  throw new BadRequestException({
    code: ErrorCodes.VALIDATION_ERROR,
    reason: ErrorReasons.DEMO_EVENT_NOT_BILLABLE,
    message:
      'Die Demo-Veranstaltung bleibt im Testmodus und kann nicht freigeschaltet oder aktiviert werden. Lege eine eigene Veranstaltung an und übernimm die Karte als Vorlage.',
  });
}

/** Zusaetzliche Testbestellungen einer Demo: die eingespielten Beispiele. */
export const DEMO_EVENT_SEED_ORDERS = 30;

/**
 * Testbestellungs-Deckel einer Veranstaltung im Testmodus. Eine Demo
 * bringt ihre Beispielbestellungen mit; die zaehlen nicht gegen das
 * Kontingent, das jede Veranstaltung zum Ausprobieren hat.
 */
export function testOrderLimitFor(
  event: Pick<Event, 'isDemo'> | null | undefined,
  baseLimit: number,
): number {
  if (!event?.isDemo) return baseLimit;
  return Math.min(Number.MAX_SAFE_INTEGER, baseLimit + DEMO_EVENT_SEED_ORDERS);
}
