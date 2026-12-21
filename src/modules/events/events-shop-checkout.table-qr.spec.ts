import { Logger } from '@nestjs/common';

import { EventStatus } from '../../database/entities/event.entity';
import { DiningTable } from '../../database/entities/dining-table.entity';
import { QrCode, QrCodeType } from '../../database/entities/qr-code.entity';
import { saveOrderWithNumbers } from '../orders/order-numbering';
import { EventsShopCheckoutController } from './events-shop-checkout.controller';

/*
 * Tisch-QR-Bestellung im Shop: Mit dem Code vom Tisch bestimmt die API den
 * Tisch selbst (der Gast kann keinen anderen eintragen), die Bestellung
 * bekommt den Kanal „QR-Bestellung“. „An den Tisch“ laesst sich je
 * Veranstaltung ausschalten; im Tischmodus „Nur angelegte Tische“ muss es
 * eine frei eingegebene Tischnummer geben.
 */

jest.mock('../orders/order-numbering', () => ({
  saveOrderWithNumbers: jest.fn(),
}));
const mockedSave = saveOrderWithNumbers as jest.MockedFunction<
  typeof saveOrderWithNumbers
>;

const ORG_ID = '5d1c7f3e-2b8a-4e6d-9c1f-7a2b3c4d5e6f';
const EVENT_ID = '0b9e2a8c-6a0f-4f53-9d3a-3a4f1c2b7e10';

const LEGAL = {
  imprintUrl: 'https://tsv.example/impressum',
  privacyText: 'Datenschutzhinweis …',
};

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  mockedSave.mockReset();
  mockedSave.mockImplementation((_repo, params, data) =>
    Promise.resolve({
      id: 'order-1',
      orderNumber: 'S-20261203-0001',
      dailyNumber: 1,
      organizationId: params.organizationId,
      eventId: params.eventId,
      isTest: true,
      ...data,
    } as never),
  );
});

afterEach(() => jest.restoreAllMocks());

function setup(
  options: {
    status?: EventStatus;
    isDemo?: boolean;
    operatingMode?: string;
    orderCount?: number;
    eventSettings?: Record<string, unknown>;
    manager?: Record<string, unknown>;
  } = {},
) {
  const event = {
    id: EVENT_ID,
    organizationId: ORG_ID,
    name: 'Sommerfest',
    status: options.status ?? EventStatus.TEST,
    operatingMode: null,
    isDemo: options.isDemo ?? false,
    settings: {
      shop: { enabled: true, serviceFee: 0.5 },
      ...(options.eventSettings ?? {}),
    },
  };
  // Bargeldlos, ohne SumUp-Zugang: die Testzahlung braucht beides nicht.
  const organization = {
    id: ORG_ID,
    name: 'TSV Musterstadt',
    country: 'DE',
    operatingMode: options.operatingMode ?? 'cashless',
    settings: { legal: LEGAL },
  };
  const checkouts: Record<string, unknown>[] = [];
  const shopCheckoutRepository = {
    create: jest.fn((x: Record<string, unknown>) => ({ ...x })),
    save: jest.fn((row: Record<string, unknown>) => {
      if (!row.id) {
        row.id = 'checkout-1';
        checkouts.push(row);
      }
      return Promise.resolve(row);
    }),
    delete: jest.fn(() => Promise.resolve({ affected: 1 })),
  };
  const orderRepository = {
    count: jest.fn(() => Promise.resolve(options.orderCount ?? 0)),
    save: jest.fn((o: unknown) => Promise.resolve(o)),
    manager: options.manager ?? {},
  };
  const productRepository = {
    find: jest.fn(() =>
      Promise.resolve([
        {
          id: 'p1',
          name: 'Pommes',
          price: 4,
          categoryId: 'c1',
          taxRate: 19,
          productionStationId: 'station-kitchen',
          options: {
            groups: [
              {
                name: 'Soße',
                type: 'single',
                required: true,
                options: [
                  { name: 'Ketchup', priceModifier: 0 },
                  { name: 'Mayo', priceModifier: 0.3 },
                ],
              },
              {
                name: 'Zutaten',
                type: 'ingredients',
                required: false,
                options: [{ name: 'Zwiebeln', priceModifier: 0 }],
              },
            ],
          },
        },
      ]),
    ),
  };
  const paymentRepository = {
    create: jest.fn((x: Record<string, unknown>) => ({ ...x })),
    save: jest.fn((p: Record<string, unknown>) => {
      p.id = 'pay-1';
      return Promise.resolve(p);
    }),
  };
  const orderItemRepository = {
    create: jest.fn((x: Record<string, unknown>) => ({ ...x })),
    save: jest.fn((x: unknown) => Promise.resolve(x)),
  };
  const print = {
    handleOrderCreated: jest.fn(() => Promise.resolve()),
    handlePaymentReceived: jest.fn(() => Promise.resolve()),
  };
  const email = { sendShopOrderConfirmationEmail: jest.fn() };
  const sumupApi = { createOnlineCheckout: jest.fn() };
  const gateway = { notifyOrderCreated: jest.fn() };
  const tseSigning = {
    isActive: jest.fn(() => Promise.resolve(true)),
    signPayment: jest.fn(),
  };

  const controller = new EventsShopCheckoutController(
    { findOne: jest.fn(() => Promise.resolve(event)) } as never,
    { findOne: jest.fn(() => Promise.resolve(organization)) } as never,
    productRepository as never,
    {
      find: jest.fn(() => Promise.resolve([{ id: 'c1', name: 'Essen' }])),
    } as never,
    orderRepository as never,
    orderItemRepository as never,
    paymentRepository as never,
    shopCheckoutRepository as never,
    sumupApi as never,
    email as never,
    print as never,
    { get: jest.fn((_k: string, fallback: unknown) => fallback) } as never,
    gateway as never,
    undefined,
    tseSigning as never,
  );
  return {
    controller,
    checkouts,
    shopCheckoutRepository,
    orderRepository,
    orderItemRepository,
    paymentRepository,
    print,
    email,
    sumupApi,
    gateway,
    tseSigning,
  };
}

const body = {
  email: 'gast@example.org',
  customerName: { firstName: 'Max', lastName: 'Muster' },
  items: [
    {
      productId: 'p1',
      quantity: 2,
      options: [
        { group: 'Soße', option: 'Mayo', priceModifier: 0 },
        {
          group: 'Zutaten',
          option: 'Zwiebeln',
          priceModifier: 0,
          excluded: true,
        },
      ],
    },
  ],
};

async function errorOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { getResponse?: () => unknown };
  }
  throw new Error('expected the call to throw');
}

const QR_ID = 'aa1c7f3e-2b8a-4e6d-9c1f-7a2b3c4d5e6f';
const TABLE_ID = 'bb1c7f3e-2b8a-4e6d-9c1f-7a2b3c4d5e6f';

function qrManager(
  qr: Partial<QrCode> | null,
  table: Partial<DiningTable> | null = {
    id: TABLE_ID,
    organizationId: ORG_ID,
    label: 'A07',
    isActive: true,
    deletedAt: null,
  },
  tableRows: { id: string }[] = [],
) {
  return {
    getRepository: jest.fn((entity: unknown) => {
      if (entity === QrCode) {
        return { findOne: jest.fn(() => Promise.resolve(qr)) };
      }
      if (entity === DiningTable) {
        return { findOne: jest.fn(() => Promise.resolve(table)) };
      }
      throw new Error('unexpected repository');
    }),
    query: jest.fn(() => Promise.resolve(tableRows)),
  };
}

const tableQr: Partial<QrCode> = {
  id: QR_ID,
  organizationId: ORG_ID,
  eventId: null,
  code: 'K7M2Q9TXWB',
  type: QrCodeType.TABLE,
  tableId: TABLE_ID,
  tableNumber: 'A7-alt',
  isActive: true,
};

describe('EventsShopCheckoutController – table QR ordering', () => {
  it('takes the table from the QR code and marks the order as QR order', async () => {
    const t = setup({ manager: qrManager(tableQr) });

    await t.controller.createTestCheckout(EVENT_ID, {
      ...body,
      // A guest trying to order to another table is ignored.
      fulfillmentType: 'counter_pickup' as never,
      tableNumber: 'B12',
      tableCode: ' k7m2q9txwb ',
    });

    expect(t.checkouts[0]).toMatchObject({
      fulfillmentType: 'table_service',
      tableNumber: 'A07',
      qrCodeId: QR_ID,
    });
    expect(mockedSave.mock.calls[0][2]).toMatchObject({
      source: 'qr_order',
      fulfillmentType: 'table_service',
      tableNumber: 'A07',
    });
    expect(String(mockedSave.mock.calls[0][2].notes)).toContain(
      'An den Tisch A07 (Tisch-QR-Code)',
    );
  });

  it('rejects an unknown, inactive or foreign table code', async () => {
    for (const qr of [
      null,
      { ...tableQr, organizationId: 'other-org' },
      { ...tableQr, eventId: 'another-event' },
    ]) {
      const t = setup({ manager: qrManager(qr) });
      const error = await errorOf(
        t.controller.createTestCheckout(EVENT_ID, {
          ...body,
          tableCode: 'K7M2Q9TXWB',
        }),
      );
      expect(error.getResponse?.()).toMatchObject({
        code: 'TABLE_CODE_INVALID',
      });
      expect(mockedSave).not.toHaveBeenCalled();
    }
  });

  it('rejects a code whose table was deleted or switched off', async () => {
    const t = setup({
      manager: qrManager(tableQr, {
        id: TABLE_ID,
        organizationId: ORG_ID,
        label: 'A07',
        isActive: false,
        deletedAt: null,
      }),
    });
    const error = await errorOf(
      t.controller.createTestCheckout(EVENT_ID, {
        ...body,
        tableCode: 'K7M2Q9TXWB',
      }),
    );
    expect(error.getResponse?.()).toMatchObject({
      code: 'TABLE_CODE_INVALID',
    });
  });

  it('keeps free-text table orders on the online channel', async () => {
    const t = setup();
    await t.controller.createTestCheckout(EVENT_ID, {
      ...body,
      fulfillmentType: 'table_service' as never,
      tableNumber: ' 12 ',
    });
    expect(t.checkouts[0]).toMatchObject({
      fulfillmentType: 'table_service',
      tableNumber: '12',
      qrCodeId: null,
    });
    expect(mockedSave.mock.calls[0][2]).toMatchObject({ source: 'online' });
  });

  it('refuses table service when the event switched it off', async () => {
    for (const extra of [
      { fulfillmentType: 'table_service', tableNumber: '12' },
      { tableCode: 'K7M2Q9TXWB' },
    ]) {
      const t = setup({
        eventSettings: { enableTableService: false },
        manager: qrManager(tableQr),
      });
      const error = await errorOf(
        t.controller.createTestCheckout(EVENT_ID, {
          ...body,
          ...(extra as Record<string, string>),
        } as never),
      );
      expect(error.getResponse?.()).toMatchObject({
        code: 'TABLE_SERVICE_DISABLED',
      });
    }
    // Pickup still works.
    const t = setup({ eventSettings: { enableTableService: false } });
    await t.controller.createTestCheckout(EVENT_ID, body);
    expect(t.checkouts[0]).toMatchObject({
      fulfillmentType: 'counter_pickup',
      tableNumber: null,
    });
  });

  it('checks free-text table numbers against the tables in predefined mode', async () => {
    const unknown = setup({
      eventSettings: { tables: { mode: 'predefined' } },
      manager: qrManager(null, null, []),
    });
    const error = await errorOf(
      unknown.controller.createTestCheckout(EVENT_ID, {
        ...body,
        fulfillmentType: 'table_service' as never,
        tableNumber: 'Z99',
      }),
    );
    expect(error.getResponse?.()).toMatchObject({ code: 'TABLE_NOT_FOUND' });

    const known = setup({
      eventSettings: { tables: { mode: 'predefined' } },
      manager: qrManager(
        null,
        {
          id: TABLE_ID,
          organizationId: ORG_ID,
          label: 'A07',
          isActive: true,
          deletedAt: null,
        },
        [{ id: TABLE_ID }],
      ),
    });
    await known.controller.createTestCheckout(EVENT_ID, {
      ...body,
      fulfillmentType: 'table_service' as never,
      tableNumber: 'a07',
    });
    // Stored with the spelling of the table.
    expect(known.checkouts[0]).toMatchObject({ tableNumber: 'A07' });
  });
});
