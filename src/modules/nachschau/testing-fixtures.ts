import type { NachschauOverview } from './nachschau-overview';
import type { VdInput } from './verfahrensdokumentation';

/** Beispieldaten fuer Tests der Nachschau-Mappe. */
export function sampleOverview(
  overrides: Partial<NachschauOverview> = {},
): NachschauOverview {
  return {
    hasTse: true,
    generatedAt: '2026-12-19T10:00:00.000Z',
    organization: {
      name: 'Musikverein Beispielstadt',
      legalName: 'Musikverein Beispielstadt e.V.',
      addressLines: ['Hauptstraße 1', '79100 Freiburg'],
      taxNumber: '06/123/45678',
      vatId: null,
      wIdNr: null,
      country: 'DE',
    },
    register: {
      clientId: 'OEOS-3C620C9FEDE6',
      software: 'OpenEOS',
      version: '2.0.1',
      operator: 'LUXCODE by Lukas Lukic-Spitznagel',
    },
    tse: {
      current: {
        serialNumber:
          '559ce13acc7ed2922554d94e17ebf9669f5c6cd956b1306a3d00d705ab08e164',
        manufacturer: 'Swissbit AG',
        model: 'Cloud-TSE',
        certificationId: 'BSI-K-TR-0612-2024',
        certificateExpiresAt: '2034-12-16T23:59:59.000Z',
        state: 'active',
        activatedAt: '2026-12-01T09:00:00.000Z',
        deactivatedAt: null,
      },
      units: [
        {
          serialNumber:
            '50838edb154814324d57c9e0006fbf346b2d9fec4efdd22da79a3f47c6e73f5c',
          manufacturer: 'Swissbit AG',
          model: 'Cloud-TSE',
          certificationId: 'BSI-K-TR-0612-2024',
          certificateExpiresAt: null,
          state: 'deactivated',
          activatedAt: '2026-07-01T09:00:00.000Z',
          deactivatedAt: '2026-07-31T18:00:00.000Z',
        },
        {
          serialNumber:
            '559ce13acc7ed2922554d94e17ebf9669f5c6cd956b1306a3d00d705ab08e164',
          manufacturer: 'Swissbit AG',
          model: 'Cloud-TSE',
          certificationId: 'BSI-K-TR-0612-2024',
          certificateExpiresAt: '2034-12-16T23:59:59.000Z',
          state: 'active',
          activatedAt: '2026-12-01T09:00:00.000Z',
          deactivatedAt: null,
        },
      ],
      firstActivatedAt: '2026-07-01T09:00:00.000Z',
    },
    establishments: [
      {
        kind: 'organization',
        name: 'Musikverein Beispielstadt e.V.',
        address: 'Hauptstraße 1, 79100 Freiburg',
        from: '2026-07-04T10:00:00.000Z',
        to: '2026-07-05T22:00:00.000Z',
        events: [
          {
            name: 'Sommerfest',
            startDate: '2026-07-04T10:00:00.000Z',
            endDate: '2026-07-05T22:00:00.000Z',
          },
        ],
      },
      {
        kind: 'venue',
        name: 'Festplatz am See',
        address: 'Seeweg 5, 79100 Freiburg',
        from: '2026-12-05T15:00:00.000Z',
        to: '2026-12-06T22:00:00.000Z',
        events: [
          {
            name: 'Weihnachtsmarkt',
            startDate: '2026-12-05T15:00:00.000Z',
            endDate: '2026-12-06T22:00:00.000Z',
          },
        ],
      },
    ],
    taxOffice: {
      mode: 'automatic',
      mandate: 'granted',
      notifications: [
        {
          id: 'n2',
          kind: 'deregistration',
          status: 'submitted',
          establishmentAddress: 'Hauptstraße 1, 79100 Freiburg',
          dueAt: '2026-08-31T22:59:59.000Z',
          submittedAt: '2026-08-01T08:00:00.000Z',
          transferTicket: 'eh3511bfq1gohs5hw9ypyci5gdwib52w',
          testMode: false,
          receiptAvailable: true,
        },
        {
          id: 'n1',
          kind: 'registration',
          status: 'submitted',
          establishmentAddress: 'Hauptstraße 1, 79100 Freiburg',
          dueAt: '2026-08-04T22:59:59.000Z',
          submittedAt: '2026-07-05T08:00:00.000Z',
          transferTicket: 'eh3512d6t84ost3jxpd17km74nms0xb2',
          testMode: false,
          receiptAvailable: true,
        },
      ],
    },
    operatingMode: {
      mode: 'full',
      since: '2026-06-01T10:00:00.000Z',
      history: [
        {
          at: '2026-06-01T10:00:00.000Z',
          fromMode: 'cashless',
          toMode: 'full',
          bySupport: false,
          eventName: null,
        },
      ],
      events: [],
    },
    outages: {
      total: 2,
      open: 0,
      durationMinutes: 17,
      failedTransactions: 9,
      byYear: [
        { year: 2026, count: 2, durationMinutes: 17, topReason: 'E_TIMEOUT' },
      ],
      recent: [
        {
          startedAt: '2026-12-05T18:00:00.000Z',
          endedAt: '2026-12-05T18:12:00.000Z',
          reason: 'E_TIMEOUT',
          failedCount: 6,
          serialNumber:
            '559ce13acc7ed2922554d94e17ebf9669f5c6cd956b1306a3d00d705ab08e164',
        },
      ],
    },
    contact: {
      email: 'kasse@musikverein.example',
      phone: '0761 123456',
      admins: [{ name: 'Anna Admin', email: 'anna@musikverein.example' }],
    },
    certificateAvailable: false,
    defaultPeriod: { from: '2026-07-01', to: '2026-12-19' },
    ...overrides,
  };
}

export function sampleVdInput(overrides: Partial<VdInput> = {}): VdInput {
  return {
    overview: sampleOverview(),
    generatedAt: new Date('2026-12-19T10:00:00.000Z'),
    dataAsOf: new Date('2026-12-19T10:00:00.000Z'),
    timeZone: 'Europe/Berlin',
    operator: 'LUXCODE by Lukas Lukic-Spitznagel',
    vatExempt: false,
    cashAllowed: true,
    devices: [
      { name: 'Kasse Theke', type: 'pos', role: 'Kasse an der Theke' },
      {
        name: 'Küche',
        type: 'display',
        role: 'Küchen-/Stationsanzeige (ohne Zahlung)',
      },
    ],
    pfand: {
      types: [
        { name: 'Becher', amount: 2, vatRate: 19, isActive: true },
        { name: 'Teller', amount: 5, vatRate: 7, isActive: true },
      ],
      tableService: false,
      counterPickup: true,
    },
    waiters: { active: 3, employees: ['Bernd'], selfSettlement: false },
    tokens: [
      {
        name: '2-€-Marke',
        value: 2,
        kind: 'multi_purpose',
        vatRate: null,
        buybackAllowed: false,
        isActive: true,
      },
    ],
    receiptPrinting: { enabled: true, trigger: 'payment_received' },
    onlineOrdering: false,
    events: ['Weihnachtsmarkt', 'Sommerfest'],
    archive: true,
    ...overrides,
  };
}
