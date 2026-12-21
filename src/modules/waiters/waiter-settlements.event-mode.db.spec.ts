/**
 * Dieselben Faelle wie waiter-settlements.db.spec.ts, aber die Betriebsart kommt aus der
 * Veranstaltung und die Vorgabe der Organisation steht auf dem Gegenteil
 * (payments/testing/mode-fixtures.ts).
 */
import { setModeSource } from '../payments/testing/mode-fixtures';

setModeSource('event');
afterAll(() => setModeSource('organization'));

// eslint-disable-next-line @typescript-eslint/no-require-imports
require('./waiter-settlements.db.spec');
