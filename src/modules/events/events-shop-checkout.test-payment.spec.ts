import { ForbiddenException, Logger } from '@nestjs/common';

import { EventStatus } from '../../database/entities/event.entity';
import {
  PaymentMethod,
  PaymentProvider,
} from '../../database/entities/payment.entity';
import { ShopCheckoutStatus } from '../../database/entities/shop-checkout.entity';
import { saveOrderWithNumbers } from '../orders/order-numbering';
import { EventsShopCheckoutController } from './events-shop-checkout.controller';

/*
 * Testzahlung im Shop: Im Testmodus (auch in jeder Demo-Veranstaltung)
 * bestellen Gaeste ohne SumUp. Die Bestellung ist eine Testbestellung wie
 * an der Kasse und geht an die Kueche; fuer eine aktive Veranstaltung gibt
 * es den Weg nie — auch nicht per direktem API-Aufruf.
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
  } = {},
) {
  const event = {
    id: EVENT_ID,
    organizationId: ORG_ID,
    name: 'Sommerfest',
    status: options.status ?? EventStatus.TEST,
    operatingMode: null,
    isDemo: options.isDemo ?? false,
    settings: { shop: { enabled: true, serviceFee: 0.5 } },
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
    manager: {},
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

describe('EventsShopCheckoutController – test payment', () => {
  it('creates a paid test order without SumUp in test mode', async () => {
    const t = setup();

    const result = await t.controller.createTestCheckout(EVENT_ID, body);

    expect(result.data).toMatchObject({
      checkoutId: 'checkout-1',
      orderNumber: 'S-20261203-0001',
      test: true,
    });
    expect(result.data.returnUrl).toContain(
      `/${EVENT_ID}/checkout/return?checkoutId=checkout-1`,
    );
    expect(t.sumupApi.createOnlineCheckout).not.toHaveBeenCalled();

    // Only as a test order: checked again under the event lock.
    expect(mockedSave).toHaveBeenCalledTimes(1);
    expect(mockedSave.mock.calls[0][1]).toMatchObject({ requireTest: true });
    expect(mockedSave.mock.calls[0][2]).toMatchObject({
      total: 9.1,
      paymentStatus: 'paid',
      source: 'online',
    });
    expect(String(mockedSave.mock.calls[0][2].notes)).toContain('Testzahlung');

    // Test payment like at the register.
    expect(t.paymentRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentMethod: PaymentMethod.TEST_CARD,
        paymentProvider: PaymentProvider.TEST,
        amount: 9.1,
      }),
    );

    // Options priced from the product, kept on the item for the kitchen —
    // including the excluded ingredient ("ohne Zwiebeln").
    expect(t.orderItemRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        productionStationId: 'station-kitchen',
        optionsPrice: 0.3,
        options: {
          selected: [
            { group: 'Soße', option: 'Mayo', priceModifier: 0.3 },
            {
              group: 'Zutaten',
              option: 'Zwiebeln',
              priceModifier: 0,
              excluded: true,
            },
          ],
        },
      }),
    );

    // Checkout settled with the order, so the status page works.
    expect(t.checkouts[0]).toMatchObject({
      status: ShopCheckoutStatus.PAID,
      orderId: 'order-1',
    });

    // Kitchen ticket and realtime update, but no TSE and no mail.
    expect(t.print.handleOrderCreated).toHaveBeenCalled();
    expect(t.print.handlePaymentReceived).toHaveBeenCalledWith(
      ORG_ID,
      expect.objectContaining({ paymentMethod: PaymentMethod.TEST_CARD }),
    );
    expect(t.gateway.notifyOrderCreated).toHaveBeenCalled();
    expect(t.tseSigning.signPayment).not.toHaveBeenCalled();
    expect(t.email.sendShopOrderConfirmationEmail).not.toHaveBeenCalled();
  });

  it.each([EventStatus.ACTIVE, EventStatus.INACTIVE])(
    'is never available for an event in status %s',
    async (status) => {
      const t = setup({ status });

      const error = await errorOf(
        t.controller.createTestCheckout(EVENT_ID, body),
      );

      expect(error.getResponse?.()).toMatchObject({
        code:
          status === EventStatus.ACTIVE
            ? 'TEST_CHECKOUT_NOT_AVAILABLE'
            : 'SHOP_NOT_FOUND',
      });
      expect(mockedSave).not.toHaveBeenCalled();
      expect(t.shopCheckoutRepository.save).not.toHaveBeenCalled();
      expect(t.paymentRepository.save).not.toHaveBeenCalled();
    },
  );

  it('removes the checkout when the event was activated meanwhile', async () => {
    const t = setup();
    mockedSave.mockRejectedValueOnce(
      new ForbiddenException({ code: 'TEST_CHECKOUT_NOT_AVAILABLE' }),
    );

    const error = await errorOf(
      t.controller.createTestCheckout(EVENT_ID, body),
    );

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(t.shopCheckoutRepository.delete).toHaveBeenCalledWith({
      id: 'checkout-1',
    });
    expect(t.paymentRepository.save).not.toHaveBeenCalled();
    expect(t.print.handleOrderCreated).not.toHaveBeenCalled();
  });

  it('is not available in the operating mode "orders only"', async () => {
    const t = setup({ operatingMode: 'orders_only' });

    const error = await errorOf(
      t.controller.createTestCheckout(EVENT_ID, body),
    );

    expect(error.getResponse?.()).toMatchObject({ code: 'ORDER_ONLY_MODE' });
    expect(mockedSave).not.toHaveBeenCalled();
  });

  it('counts against the test order limit', async () => {
    const t = setup({ orderCount: 25 });

    const error = await errorOf(
      t.controller.createTestCheckout(EVENT_ID, body),
    );

    expect(error.getResponse?.()).toMatchObject({
      code: 'TEST_LIMIT_REACHED',
    });
    expect(mockedSave).not.toHaveBeenCalled();
  });

  it('does not count the sample orders of a demo event', async () => {
    const t = setup({ isDemo: true, orderCount: 25 + 29 });

    await expect(
      t.controller.createTestCheckout(EVENT_ID, body),
    ).resolves.toBeDefined();

    const full = setup({ isDemo: true, orderCount: 25 + 30 });
    const error = await errorOf(
      full.controller.createTestCheckout(EVENT_ID, body),
    );
    expect(error.getResponse?.()).toMatchObject({
      code: 'TEST_LIMIT_REACHED',
    });
  });

  it('keeps the real checkout on SumUp in test mode', async () => {
    const t = setup();

    const error = await errorOf(t.controller.createCheckout(EVENT_ID, body));

    // Cashless without SumUp: the real path still needs SumUp Online.
    expect(error.getResponse?.()).toMatchObject({
      code: 'INTEGRATION_DISABLED',
    });
    expect(mockedSave).not.toHaveBeenCalled();
  });
  it('reports the settled test order on the status page', async () => {
    const t = setup();
    const { data } = await t.controller.createTestCheckout(EVENT_ID, body);
    Object.assign(t.shopCheckoutRepository, {
      findOne: jest.fn(() => Promise.resolve(t.checkouts[0])),
    });
    Object.assign(t.orderRepository, {
      findOne: jest.fn(() =>
        Promise.resolve({
          id: 'order-1',
          orderNumber: 'S-20261203-0001',
          isTest: true,
        }),
      ),
    });

    const verified = await t.controller.verifyCheckout(data.checkoutId);

    expect(verified.data).toEqual({
      status: 'paid',
      orderNumber: 'S-20261203-0001',
      test: true,
    });
  });
});
