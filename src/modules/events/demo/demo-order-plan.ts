import type { OperatingMode } from '../../../common/utils/operating-mode.util';

/**
 * Plan der Beispielbestellungen einer Demo-Veranstaltung: wann, was, an
 * welchem Tisch, wie bezahlt. Rein rechnerisch und deterministisch (fester
 * Startwert), damit Tests und Screenshots stabil bleiben; die Zeilen in der
 * Datenbank baut DemoEventService daraus.
 *
 * Verteilt ueber die letzten Stunden, damit Dashboard und Statistik („Heute“,
 * Stundenverlauf) etwas zeigen. Die juengsten Speise-Bestellungen bleiben
 * in der Kueche offen, damit die Stationsanzeige etwas anzuzeigen hat; zwei
 * Tischbestellungen bleiben unbezahlt (offener Deckel).
 */

export type DemoPaymentMethod = 'test_cash' | 'test_card';

export interface DemoOrderLine {
  productKey: string;
  quantity: number;
  /** Gewaehlte Optionen als Index in die Gruppen des Produkts. */
  options: { group: number; option: number }[];
}

export interface DemoOrderPlan {
  at: Date;
  channel: 'counter' | 'table';
  tableIndex: number | null;
  waiterIndex: number | null;
  customerIndex: number | null;
  lines: DemoOrderLine[];
  /** null: unbezahlt (offener Deckel bzw. „Nur Bons“). */
  payment: DemoPaymentMethod | null;
  /** Kuechen-Positionen noch in Arbeit (Stationsanzeige). */
  kitchenOpen: boolean;
  /** Gast rundet auf (Trinkgeld, `demoTip`) — nur bezahlte Tischbestellungen. */
  tip: boolean;
}

export interface PlanDemoOrdersInput {
  now: Date;
  /** Fruehester sinnvoller Zeitpunkt (Mitternacht Ortszeit). */
  dayStart: Date;
  mode: OperatingMode;
  count?: number;
  tableCount?: number;
  waiterCount?: number;
  customerCount?: number;
}

/** Wie viele Speise-Bestellungen in der Kueche offen bleiben. */
export const DEMO_OPEN_KITCHEN_ORDERS = 4;
/** Wie viele Tischbestellungen unbezahlt bleiben. */
export const DEMO_OPEN_TABLE_ORDERS = 2;

const HOUR_MS = 3_600_000;
const WINDOW_MS = 4 * HOUR_MS;
const MIN_WINDOW_MS = HOUR_MS;
const LATEST_GAP_MS = 2 * 60_000;

/** Produkte mit Kuechen-Station (siehe demo-event-content.ts). */
export const DEMO_KITCHEN_PRODUCTS: ReadonlySet<string> = new Set([
  'pommes',
  'bratwurst',
  'currywurst',
  'burger',
  'steak',
]);

const BASKETS: DemoOrderLine[][] = [
  [
    { productKey: 'pils', quantity: 2, options: [{ group: 0, option: 1 }] },
    {
      productKey: 'bratwurst',
      quantity: 2,
      options: [{ group: 0, option: 0 }],
    },
  ],
  [
    { productKey: 'cola', quantity: 1, options: [{ group: 0, option: 0 }] },
    { productKey: 'pommes', quantity: 1, options: [{ group: 0, option: 1 }] },
  ],
  [
    { productKey: 'kaffee', quantity: 2, options: [] },
    { productKey: 'kuchen', quantity: 2, options: [] },
  ],
  [
    { productKey: 'radler', quantity: 1, options: [] },
    {
      productKey: 'currywurst',
      quantity: 1,
      options: [{ group: 0, option: 1 }],
    },
  ],
  [
    { productKey: 'apfelschorle', quantity: 2, options: [] },
    { productKey: 'crepe-nutella', quantity: 2, options: [] },
  ],
  [
    { productKey: 'weinschorle', quantity: 2, options: [] },
    { productKey: 'steak', quantity: 1, options: [] },
  ],
  [
    { productKey: 'burger', quantity: 1, options: [{ group: 0, option: 1 }] },
    { productKey: 'spezi', quantity: 1, options: [] },
  ],
  [{ productKey: 'pils', quantity: 4, options: [{ group: 0, option: 0 }] }],
  [
    { productKey: 'wasser', quantity: 1, options: [] },
    { productKey: 'crepe-zucker', quantity: 1, options: [] },
  ],
  [
    { productKey: 'rotwein', quantity: 2, options: [] },
    { productKey: 'pommes', quantity: 2, options: [{ group: 0, option: 0 }] },
    {
      productKey: 'bratwurst',
      quantity: 1,
      options: [{ group: 0, option: 1 }],
    },
  ],
];

/** Kleiner deterministischer Zufall (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hasKitchenLine(lines: DemoOrderLine[]): boolean {
  return lines.some((l) => DEMO_KITCHEN_PRODUCTS.has(l.productKey));
}

/** Zeitfenster der Beispiele: die letzten vier Stunden, moeglichst heute. */
export function demoOrderWindow(
  now: Date,
  dayStart: Date,
): { from: Date; to: Date } {
  const to = new Date(now.getTime() - LATEST_GAP_MS);
  const sinceMidnight = to.getTime() - dayStart.getTime();
  // Kurz nach Mitternacht reicht „heute“ nicht fuer einen Verlauf — dann
  // duerfen die Beispiele in den Vortag reichen.
  const span =
    sinceMidnight >= MIN_WINDOW_MS
      ? Math.min(WINDOW_MS, sinceMidnight)
      : WINDOW_MS;
  return { from: new Date(to.getTime() - span), to };
}

export function planDemoOrders(input: PlanDemoOrdersInput): DemoOrderPlan[] {
  const count = input.count ?? 30;
  const tableCount = Math.max(1, input.tableCount ?? 10);
  const waiterCount = Math.max(1, input.waiterCount ?? 2);
  const customerCount = Math.max(1, input.customerCount ?? 6);
  const random = seeded(20260601);
  const { from, to } = demoOrderWindow(input.now, input.dayStart);
  const step = count > 1 ? (to.getTime() - from.getTime()) / (count - 1) : 0;

  const plans: DemoOrderPlan[] = [];
  let tableTurn = 0;
  for (let i = 0; i < count; i += 1) {
    const jitter =
      i === 0 || i === count - 1 ? 0 : (random() - 0.5) * step * 0.6;
    const at = new Date(Math.round(from.getTime() + i * step + jitter));
    const base = BASKETS[i % BASKETS.length];
    const lines = base.map((line) => ({
      ...line,
      quantity: line.quantity + (random() < 0.25 ? 1 : 0),
      options: line.options.map((o) => ({ ...o })),
    }));
    const isTable = i % 3 === 1;
    const plan: DemoOrderPlan = {
      at,
      channel: isTable ? 'table' : 'counter',
      tableIndex: isTable ? tableTurn % tableCount : null,
      waiterIndex: isTable ? tableTurn % waiterCount : null,
      customerIndex: !isTable && i % 5 === 0 ? (i / 5) % customerCount : null,
      lines,
      payment: null,
      kitchenOpen: false,
      tip: false,
    };
    if (isTable) tableTurn += 1;
    plans.push(plan);
  }

  // Die juengsten Speise-Bestellungen bleiben in der Kueche offen.
  let openKitchen = 0;
  for (
    let i = plans.length - 1;
    i >= 0 && openKitchen < DEMO_OPEN_KITCHEN_ORDERS;
    i -= 1
  ) {
    if (hasKitchenLine(plans[i].lines)) {
      plans[i].kitchenOpen = true;
      openKitchen += 1;
    }
  }

  // Bezahlen: „Nur Bons“ nie; sonst bis auf die juengsten Tischbestellungen.
  let openTables = 0;
  for (let i = plans.length - 1; i >= 0; i -= 1) {
    const plan = plans[i];
    if (input.mode === 'orders_only') continue;
    if (plan.channel === 'table' && openTables < DEMO_OPEN_TABLE_ORDERS) {
      openTables += 1;
      continue;
    }
    // Tischbestellungen abwechselnd bar und Karte, damit jede Bedienung
    // beides hat (Live-Kassensturz, Kartentrinkgeld).
    const card =
      plan.channel === 'table'
        ? Math.floor(tableTurnOf(plans, i) / 2) % 2 === 1
        : i % 3 === 2;
    plan.payment =
      input.mode === 'cashless' || card ? 'test_card' : 'test_cash';
  }

  // Trinkgeld: zwei von drei bezahlten Tischbestellungen werden
  // aufgerundet — reihum ueber die Bedienungen, damit Abrechnung und
  // Live-Kassensturz bei jeder Trinkgeld zeigen.
  let paidTables = 0;
  for (const plan of plans) {
    if (plan.channel !== 'table' || plan.payment === null) continue;
    plan.tip = paidTables % 3 !== 2;
    paidTables += 1;
  }

  return plans;
}

/** Wievielte Tischbestellung (0, 1, …) der Plan an Stelle `index` ist. */
function tableTurnOf(plans: DemoOrderPlan[], index: number): number {
  return plans.slice(0, index).filter((p) => p.channel === 'table').length;
}

/**
 * Trinkgeld der Demo: auf den naechsten vollen Euro aufrunden, unter 30 Cent
 * noch einen Euro dazu (wie Gaeste am Tisch). Betraege in Euro.
 */
export function demoTip(total: number): number {
  const totalCents = Math.round(total * 100);
  let tipCents = Math.ceil(totalCents / 100) * 100 - totalCents;
  if (tipCents < 30) tipCents += 100;
  return tipCents / 100;
}
