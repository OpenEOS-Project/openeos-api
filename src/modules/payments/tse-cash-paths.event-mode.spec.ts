/**
 * Dieselben Faelle wie tse-cash-paths.spec.ts, aber die Betriebsart kommt aus der
 * Veranstaltung und die Vorgabe der Organisation steht auf dem Gegenteil
 * (testing/mode-fixtures.ts).
 */
import { setModeSource } from './testing/mode-fixtures';

setModeSource('event');
afterAll(() => setModeSource('organization'));

// eslint-disable-next-line @typescript-eslint/no-require-imports
require('./tse-cash-paths.spec');
