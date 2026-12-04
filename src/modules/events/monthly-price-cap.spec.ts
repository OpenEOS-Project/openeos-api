import {
  allocateMonthlyCap,
  capRetention,
  decodeMonths,
  encodeMonths,
  monthLabelDe,
  normalizeMonthlyCap,
  parseBillingBreakdown,
  reallocateForNewDates,
  shortfallWithout,
  totalsOf,
  type BillingBreakdown,
  type MonthUsage,
} from './monthly-price-cap';
import { countBillableDaysByMonth } from '../../common/utils/event-schedule.util';

const CAP = 149;
const DAY = 25;

function usage(
  entries: Record<
    string,
    { id: string; name?: string; base: number; charged: number }[]
  >,
): Map<string, MonthUsage> {
  const map = new Map<string, MonthUsage>();
  for (const [month, events] of Object.entries(entries)) {
    map.set(month, {
      base: events.reduce((s, e) => s + e.base, 0),
      charged: events.reduce((s, e) => s + e.charged, 0),
      events: events.map((e) => ({ name: e.id, ...e })),
    });
  }
  return map;
}

function price(
  monthDays: { month: string; days: number }[],
  others?: Map<string, MonthUsage>,
) {
  return totalsOf(
    allocateMonthlyCap({
      monthDays,
      pricePerDay: DAY,
      monthlyCap: CAP,
      usage: others,
    }),
  ).charged;
}

describe('Monatsdeckel – Preis je Monat', () => {
  it('Beispiele der Produktentscheidung', () => {
    expect(price([{ month: '2026-12', days: 3 }])).toBe(75);
    expect(price([{ month: '2026-12', days: 5 }])).toBe(125);
    expect(price([{ month: '2026-12', days: 6 }])).toBe(149);
    expect(price([{ month: '2026-12', days: 12 }])).toBe(149);
    // Weihnachtsmarkt ueber 30 Tage im Dezember
    expect(price([{ month: '2026-12', days: 30 }])).toBe(149);
    // Saison Mai bis September: hoechstens 5 × 149 €
    expect(
      price([
        { month: '2027-05', days: 31 },
        { month: '2027-06', days: 30 },
        { month: '2027-07', days: 31 },
        { month: '2027-08', days: 31 },
        { month: '2027-09', days: 30 },
      ]),
    ).toBe(5 * 149);
  });

  it('Monatsgrenze: jeder Monat fuer sich', () => {
    const months = allocateMonthlyCap({
      monthDays: [
        { month: '2026-11', days: 3 },
        { month: '2026-12', days: 10 },
      ],
      pricePerDay: DAY,
      monthlyCap: CAP,
    });
    expect(months).toEqual([
      { month: '2026-11', days: 3, base: 75, charged: 75 },
      { month: '2026-12', days: 10, base: 250, charged: 149 },
    ]);
  });

  it('rechnet an, was andere Freischaltungen im Monat schon bezahlt haben', () => {
    const others = usage({
      '2026-12': [{ id: 'a', base: 125, charged: 125 }],
    });
    // 5 Tage bezahlt (125 €), jetzt 3 weitere: nur noch 24 € bis zum Deckel.
    expect(price([{ month: '2026-12', days: 3 }], others)).toBe(24);
    // Deckel schon erreicht: nichts mehr zu zahlen.
    const full = usage({ '2026-12': [{ id: 'a', base: 300, charged: 149 }] });
    expect(price([{ month: '2026-12', days: 4 }], full)).toBe(0);
    // Anderer Monat bleibt unberuehrt.
    expect(price([{ month: '2027-01', days: 2 }], full)).toBe(50);
  });

  it('Guthaben im Monat (verkuerzte Veranstaltung) macht spaetere billiger', () => {
    // Bezahlt 149 € fuer 12 Tage, auf 2 Tage verkuerzt: 149 € stehen weiter.
    const others = usage({ '2026-12': [{ id: 'a', base: 50, charged: 149 }] });
    expect(price([{ month: '2026-12', days: 3 }], others)).toBe(0);
  });

  it('ohne Deckel (0) zaehlt der volle Tagespreis', () => {
    const months = allocateMonthlyCap({
      monthDays: [{ month: '2026-12', days: 12 }],
      pricePerDay: DAY,
      monthlyCap: 0,
    });
    expect(totalsOf(months).charged).toBe(300);
  });

  it('BILLING_MONTHLY_CAP_EUR lesen', () => {
    expect(normalizeMonthlyCap(149)).toBe(149);
    expect(normalizeMonthlyCap('149.5')).toBe(149.5);
    expect(normalizeMonthlyCap(0)).toBe(0);
    expect(normalizeMonthlyCap(-5)).toBe(0);
    expect(normalizeMonthlyCap('abc')).toBe(0);
  });
});

describe('Monatsdeckel – anteilige Erstattung beim Storno', () => {
  const big: BillingBreakdown = {
    pricePerDay: DAY,
    monthlyCap: CAP,
    months: [{ month: '2026-12', days: 12, base: 300, charged: 149 }],
  };

  it('grosse Veranstaltung + kostenlose zweite, grosse stornieren: Erstattung gekuerzt', () => {
    // B (3 Tage) war kostenlos, weil A den Deckel schon gefuellt hatte.
    const others = usage({
      '2026-12': [{ id: 'b', name: 'Kinderfest', base: 75, charged: 0 }],
    });
    expect(shortfallWithout(CAP, others.get('2026-12')!)).toBe(75);
    const r = capRetention({ breakdown: big, usage: others, paid: 149 });
    // Ohne A kostet der Dezember 75 € — die bleiben, 74 € kommen zurueck.
    expect(r.retained).toBe(75);
    expect(r.refund).toBe(74);
    expect(r.months).toEqual([
      {
        month: '2026-12',
        retainedBase: 75,
        retained: 75,
        transfers: [{ id: 'b', name: 'Kinderfest', add: 75 }],
      },
    ]);
  });

  it('Starterbonus auf A: der Einbehalt traegt denselben Nachlass', () => {
    const others = usage({ '2026-12': [{ id: 'b', base: 75, charged: 0 }] });
    const r = capRetention({ breakdown: big, usage: others, paid: 119.2 });
    expect(r.retained).toBe(60);
    expect(r.refund).toBe(59.2);
  });

  it('andere haben voll bezahlt: volle Erstattung, Deckel wird frei', () => {
    const others = usage({ '2026-12': [{ id: 'b', base: 75, charged: 75 }] });
    const r = capRetention({ breakdown: big, usage: others, paid: 149 });
    expect(r).toEqual({ retained: 0, refund: 149, months: [] });
    // Nach dem Storno kostet ein neuer Kauf wieder bis zum Deckel.
    expect(price([{ month: '2026-12', days: 12 }], others)).toBe(74);
  });

  it('unabhaengige Monate bleiben unberuehrt', () => {
    const spanning: BillingBreakdown = {
      pricePerDay: DAY,
      monthlyCap: CAP,
      months: [
        { month: '2026-11', days: 3, base: 75, charged: 75 },
        { month: '2026-12', days: 12, base: 300, charged: 149 },
      ],
    };
    // Nur im Dezember haengt eine andere Veranstaltung am Deckel (2 Tage).
    const others = usage({ '2026-12': [{ id: 'b', base: 50, charged: 0 }] });
    const r = capRetention({ breakdown: spanning, usage: others, paid: 224 });
    expect(r.retained).toBe(50);
    expect(r.refund).toBe(174);
    expect(r.months.map((m) => m.month)).toEqual(['2026-12']);
  });

  it('nie mehr einbehalten als im Monat angerechnet, nie unter 0 erstatten', () => {
    // A hat nur 24 € angerechnet (Rest des Deckels), B 0 € fuer 5 Tage.
    const small: BillingBreakdown = {
      pricePerDay: DAY,
      monthlyCap: CAP,
      months: [{ month: '2026-12', days: 3, base: 75, charged: 24 }],
    };
    const others = usage({
      '2026-12': [
        { id: 'a0', base: 125, charged: 125 },
        { id: 'b', base: 125, charged: 0 },
      ],
    });
    const r = capRetention({ breakdown: small, usage: others, paid: 24 });
    expect(r.retained).toBe(24);
    expect(r.refund).toBe(0);
  });

  it('TSE-Zuschlag je Veranstaltung wird immer erstattet', () => {
    const others = usage({ '2026-12': [{ id: 'b', base: 300, charged: 0 }] });
    const r = capRetention({
      breakdown: big,
      usage: others,
      paid: 159,
      surcharge: 10,
    });
    expect(r.retained).toBe(149);
    expect(r.refund).toBe(10);
  });

  it('ohne Deckel beim Kauf: volle Erstattung', () => {
    const r = capRetention({
      breakdown: { ...big, monthlyCap: 0 },
      usage: usage({ '2026-12': [{ id: 'b', base: 75, charged: 0 }] }),
      paid: 300,
    });
    expect(r).toEqual({ retained: 0, refund: 300, months: [] });
  });
});

describe('Monatsdeckel – Datum einer bezahlten Veranstaltung aendern', () => {
  const twelveDays: BillingBreakdown = {
    pricePerDay: DAY,
    monthlyCap: CAP,
    months: [{ month: '2026-12', days: 12, base: 300, charged: 149 }],
  };

  it('verlaengern im Deckel kostet nichts', () => {
    const r = reallocateForNewDates({
      previous: twelveDays,
      monthDays: [{ month: '2026-12', days: 20 }],
      usage: new Map(),
    });
    expect(r.extra).toBe(0);
    expect(r.stranded).toEqual([]);
    expect(r.months).toEqual([
      { month: '2026-12', days: 20, base: 500, charged: 149 },
    ]);
  });

  it('3 Tage kaufen und auf 30 verlaengern: Differenz bis zum Deckel fehlt', () => {
    const threeDays: BillingBreakdown = {
      pricePerDay: DAY,
      monthlyCap: CAP,
      months: [{ month: '2026-12', days: 3, base: 75, charged: 75 }],
    };
    const r = reallocateForNewDates({
      previous: threeDays,
      monthDays: [{ month: '2026-12', days: 30 }],
      usage: new Map(),
    });
    expect(r.extra).toBe(74);
  });

  it('ueber die Monatsgrenze verlaengern kostet den neuen Monat', () => {
    const r = reallocateForNewDates({
      previous: twelveDays,
      monthDays: [
        { month: '2026-12', days: 14 },
        { month: '2027-01', days: 2 },
      ],
      usage: new Map(),
    });
    expect(r.extra).toBe(50);
  });

  it('verschieben in einen leeren Monat mit gleichem Preis geht', () => {
    const r = reallocateForNewDates({
      previous: twelveDays,
      monthDays: [{ month: '2027-01', days: 12 }],
      usage: new Map(),
    });
    expect(r.extra).toBe(0);
    expect(r.months[0]).toMatchObject({ month: '2027-01', charged: 149 });
  });

  it('eine im Deckel kostenlose Veranstaltung nicht in einen leeren Monat schieben', () => {
    const free: BillingBreakdown = {
      pricePerDay: DAY,
      monthlyCap: CAP,
      months: [{ month: '2026-12', days: 3, base: 75, charged: 0 }],
    };
    const r = reallocateForNewDates({
      previous: free,
      monthDays: [{ month: '2027-01', days: 3 }],
      usage: new Map(),
    });
    expect(r.extra).toBe(75);
  });

  it('nicht aus einem Monat ziehen, in dem andere an ihrem Deckel haengen', () => {
    const others = usage({ '2026-12': [{ id: 'b', base: 75, charged: 0 }] });
    const r = reallocateForNewDates({
      previous: twelveDays,
      monthDays: [{ month: '2027-01', days: 5 }],
      usage: others,
    });
    // Januar 125 € + 75 €, die im Dezember fehlen wuerden = 200 € > 149 €.
    expect(r.extra).toBe(51);
    expect(r.stranded).toEqual([{ month: '2026-12', shortfall: 75 }]);
  });

  it('verkuerzen laesst das Bezahlte als Guthaben stehen', () => {
    const r = reallocateForNewDates({
      previous: twelveDays,
      monthDays: [
        { month: '2026-11', days: 1 },
        { month: '2026-12', days: 2 },
      ],
      usage: new Map(),
    });
    expect(r.extra).toBe(0);
    expect(totalsOf(r.months).charged).toBe(149);
    expect(r.months).toEqual([
      { month: '2026-11', days: 1, base: 25, charged: 25 },
      { month: '2026-12', days: 2, base: 50, charged: 124 },
    ]);
  });
});

describe('Monatsdeckel – Hilfen', () => {
  it('Metadaten hin und zurueck', () => {
    const months = [
      { month: '2026-12', days: 12, base: 300, charged: 149 },
      { month: '2027-01', days: 3, base: 75, charged: 24.5 },
    ];
    expect(encodeMonths(months)).toBe('2026-12:12:300:149;2027-01:3:75:24.5');
    expect(decodeMonths(encodeMonths(months))).toEqual(months);
    expect(decodeMonths('')).toBeNull();
    expect(decodeMonths('kaputt')).toBeNull();
  });

  it('gespeicherte Aufteilung lesen', () => {
    expect(parseBillingBreakdown(null)).toBeNull();
    expect(parseBillingBreakdown({ months: [{ month: 'x' }] })).toBeNull();
    expect(
      parseBillingBreakdown({
        pricePerDay: 25,
        monthlyCap: 149,
        months: [{ month: '2026-12', days: 1, base: 25, charged: 25 }],
      }),
    ).toEqual({
      pricePerDay: 25,
      monthlyCap: 149,
      months: [{ month: '2026-12', days: 1, base: 25, charged: 25 }],
    });
  });

  it('Monatsnamen', () => {
    expect(monthLabelDe('2026-12')).toBe('Dezember 2026');
    expect(monthLabelDe('2027-03')).toBe('März 2027');
  });
});

describe('Veranstaltungstage je Kalendermonat (6 bis 6 Uhr, Berlin)', () => {
  const tz = 'Europe/Berlin';

  it('Silvester bis 2 Uhr gehoert zum Dezember', () => {
    expect(
      countBillableDaysByMonth(
        new Date('2026-12-31T19:00+01:00'),
        new Date('2027-01-01T02:00+01:00'),
        tz,
      ),
    ).toEqual([{ month: '2026-12', days: 1 }]);
  });

  it('ueber die Monatsgrenze', () => {
    expect(
      countBillableDaysByMonth(
        new Date('2026-11-28T00:00+01:00'),
        new Date('2026-12-03T00:00+01:00'),
        tz,
      ),
    ).toEqual([
      { month: '2026-11', days: 3 },
      { month: '2026-12', days: 3 },
    ]);
    // Mit Uhrzeit: Fr 28.11. 17 Uhr bis Mo 1.12. 2 Uhr = Fr, Sa, So (November)
    expect(
      countBillableDaysByMonth(
        new Date('2026-11-28T17:00+01:00'),
        new Date('2026-12-01T02:00+01:00'),
        tz,
      ),
    ).toEqual([{ month: '2026-11', days: 3 }]);
  });

  it('reine Daten (Formular, Mitternacht) liegen im Kalendermonat', () => {
    // Weihnachtsmarkt 1.–31. Dezember: kein Tag im November
    expect(
      countBillableDaysByMonth(
        new Date('2026-12-01T00:00+01:00'),
        new Date('2026-12-31T00:00+01:00'),
        tz,
      ),
    ).toEqual([{ month: '2026-12', days: 31 }]);
    // Eintaegig am 1. Dezember
    const first = new Date('2026-12-01T00:00+01:00');
    expect(countBillableDaysByMonth(first, first, tz)).toEqual([
      { month: '2026-12', days: 1 },
    ]);
  });

  it('Zeitumstellung im Maerz und Oktober verschiebt keinen Tag', () => {
    // 27.–31. Maerz 2027 (Umstellung in der Nacht zum 28.) bis 1. April
    expect(
      countBillableDaysByMonth(
        new Date('2027-03-27T10:00+01:00'),
        new Date('2027-04-01T23:00+02:00'),
        tz,
      ),
    ).toEqual([
      { month: '2027-03', days: 5 },
      { month: '2027-04', days: 1 },
    ]);
    // 31. Oktober 2026 (Umstellung in der Nacht zum 25.) bis 1. November 5:30
    expect(
      countBillableDaysByMonth(
        new Date('2026-10-24T18:00+02:00'),
        new Date('2026-11-01T05:30+01:00'),
        tz,
      ),
    ).toEqual([{ month: '2026-10', days: 8 }]);
  });

  it('ohne Ende ein Tag; ohne Beginn nichts', () => {
    expect(
      countBillableDaysByMonth(new Date('2026-12-05T18:00+01:00'), null, tz),
    ).toEqual([{ month: '2026-12', days: 1 }]);
    expect(countBillableDaysByMonth(null, null, tz)).toEqual([]);
  });
});
