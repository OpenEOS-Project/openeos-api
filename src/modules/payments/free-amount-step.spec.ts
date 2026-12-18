import { Logger } from '@nestjs/common';
import { Repository } from 'typeorm';

import { Device } from '../../database/entities/device.entity';
import { Event, EventStatus } from '../../database/entities/event.entity';
import { Order } from '../../database/entities/order.entity';
import { OrderItem } from '../../database/entities/order-item.entity';
import { OrderItemPayment } from '../../database/entities/order-item-payment.entity';
import { Organization } from '../../database/entities/organization.entity';
import { Payment, PaymentMethod } from '../../database/entities/payment.entity';
import type { User } from '../../database/entities/user.entity';
import { DeviceApiController } from '../devices/device-api.controller';
import { GatewayService } from '../gateway/gateway.service';
import { OrderPrintService } from '../print-jobs/order-print.service';
import { PaymentsService } from './payments.service';
import { transactionManager } from './testing/transaction-manager';

/*
 * CHF (Design §3): nur Bargeld rundet auf 0.05. Freie Barbetraege
 * (`POST …/payments` ohne Positionen) und das erhaltene Bargeld liegen auf
 * dem Schritt; bringt Bargeld genau den gerundeten Rest, begleicht es die
 * Bestellung und die Differenz wird ihre Rundung. Karte zahlt jeden
 * Rappenbetrag, auch einen Rest wie 7.33. Bei der Teilung nach Positionen
 * (`/payments/split`) rundet der bare Teil, die Karte zahlt die Positionen.
 */

const ORG_ID = '7d0c7a52-4f43-4a3e-9f8e-0f2b8f3f1a11';

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

const notOnStep = (field: string) => ({
  status: 400,
  response: {
    code: 'AMOUNT_NOT_ON_STEP',
    params: { field, step: 0.05 },
  },
});

function organization(currency: 'CHF' | 'EUR'): Organization {
  return {
    id: ORG_ID,
    country: currency === 'CHF' ? 'CH' : 'AT',
    operatingMode: 'full',
    operatingModeLegacy: false,
    tseActive: false,
    settings: { currency },
  } as unknown as Organization;
}

function openOrder(paidAmount = 0, total = 10, unitPrice = 5): Order {
  return {
    id: 'order-1',
    organizationId: ORG_ID,
    eventId: 'event-1',
    orderNumber: 'A-1',
    subtotal: total,
    discountAmount: 0,
    tipAmount: 0,
    roundingAmount: 0,
    total,
    paidAmount,
    paymentStatus: paidAmount > 0 ? 'partially_paid' : 'unpaid',
    isTest: false,
    items: [
      {
        id: 'item-1',
        productName: 'Bier',
        quantity: 2,
        paidQuantity: 0,
        unitPrice,
        totalPrice: unitPrice * 2,
        taxRate: 8.1,
        optionsPrice: 0,
        status: 'pending',
        productionStationId: null,
      },
    ] as unknown as OrderItem[],
  } as unknown as Order;
}

function repositories(
  org: Organization,
  paidAmount: number,
  total?: number,
  unitPrice?: number,
) {
  const organizationRepository = {
    findOne: jest.fn(() => Promise.resolve(org)),
  };
  const order = openOrder(paidAmount, total, unitPrice);
  const orderRepository = {
    findOne: jest.fn(() => Promise.resolve(order)),
    save: jest.fn((o: Order) => Promise.resolve(o)),
  };
  const orderItemRepository = {
    save: jest.fn((i: OrderItem) => Promise.resolve(i)),
  };
  const orderItemPaymentRepository = {
    create: jest.fn((x: object) => x),
    save: jest.fn((x: object) => Promise.resolve(x)),
  };
  const paymentRepository = {
    create: jest.fn((p: Partial<Payment>) => ({ id: 'payment-1', ...p })),
    save: jest.fn((p: Payment) => Promise.resolve(p)),
    findOne: jest.fn(() =>
      Promise.resolve({ id: 'payment-1', order: { organizationId: ORG_ID } }),
    ),
  };
  Object.assign(orderRepository, {
    manager: transactionManager([
      [Order, orderRepository],
      [OrderItem, orderItemRepository],
      [OrderItemPayment, orderItemPaymentRepository],
      [Payment, paymentRepository],
    ]),
  });
  return {
    order,
    organizationRepository,
    orderRepository,
    orderItemRepository,
    orderItemPaymentRepository,
    paymentRepository,
  };
}

interface SplitDto {
  amount: number;
  paymentMethod: PaymentMethod;
  amountReceived?: number;
}

function deviceSetup(
  org: Organization,
  paidAmount = 0,
  total?: number,
  unitPrice?: number,
) {
  const repos = repositories(org, paidAmount, total, unitPrice);
  const event = { id: 'event-1', status: EventStatus.ACTIVE };
  const eventRepository = {
    find: jest.fn(() => Promise.resolve([event])),
    findOne: jest.fn(() => Promise.resolve(event)),
  };
  const none = undefined as never;
  const controller = new DeviceApiController(
    repos.organizationRepository as unknown as Repository<Organization>,
    eventRepository as unknown as Repository<Event>,
    none,
    none,
    repos.orderRepository as unknown as Repository<Order>,
    repos.orderItemRepository as unknown as Repository<OrderItem>,
    repos.paymentRepository as unknown as Repository<Payment>,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    { sendOpenCashDrawer: jest.fn() } as unknown as GatewayService,
    {
      handlePaymentReceived: jest.fn(() => Promise.resolve()),
    } as unknown as OrderPrintService,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
  );
  const device = {
    id: 'device-1',
    organizationId: ORG_ID,
    settings: {},
  } as unknown as Device;
  const pay = (dto: {
    amount: number;
    paymentMethod?: PaymentMethod;
    amountReceived?: number;
  }) =>
    controller.createPayment(device, {
      orderId: 'order-1',
      paymentMethod: PaymentMethod.CARD,
      ...dto,
    });
  const split = (dto: SplitDto) =>
    controller.createSplitPayment(device, {
      orderId: 'order-1',
      items: [{ orderItemId: 'item-1', quantity: 1 }],
      ...dto,
    });
  return {
    pay,
    split,
    paymentRepository: repos.paymentRepository,
    order: repos.order,
  };
}

function adminSetup(
  org: Organization,
  paidAmount = 0,
  total?: number,
  unitPrice?: number,
) {
  const repos = repositories(org, paidAmount, total, unitPrice);
  const service = new PaymentsService(
    repos.paymentRepository as never,
    repos.orderRepository as never,
    repos.orderItemRepository as never,
    repos.orderItemPaymentRepository as never,
    { findOne: jest.fn(() => Promise.resolve({ role: 'admin' })) } as never,
    repos.organizationRepository as never,
    {
      handlePaymentReceived: jest.fn(() => Promise.resolve()),
    } as never,
  );
  const user = { id: 'user-1' } as User;
  const pay = (dto: {
    amount: number;
    paymentMethod?: PaymentMethod;
    amountReceived?: number;
  }) =>
    service.create(
      ORG_ID,
      { orderId: 'order-1', paymentMethod: PaymentMethod.CARD, ...dto },
      user,
    );
  const split = (dto: SplitDto) =>
    service.createSplitPayment(
      ORG_ID,
      {
        orderId: 'order-1',
        items: [{ orderItemId: 'item-1', quantity: 1 }],
        ...dto,
      },
      user,
    );
  return {
    pay,
    split,
    paymentRepository: repos.paymentRepository,
    order: repos.order,
  };
}

describe.each([
  ['POST /device-api/payments', deviceSetup],
  ['POST /organizations/:id/payments', adminSetup],
])('%s: CHF free amounts (only cash on the 0.05 step)', (_label, setup) => {
  it('cash: a free part of 4.32 is rejected, 4.35 is booked; card: 4.32 is booked', async () => {
    const chf = setup(organization('CHF'));
    await expect(
      chf.pay({ amount: 4.32, paymentMethod: PaymentMethod.CASH }),
    ).rejects.toMatchObject(notOnStep('amount'));
    expect(chf.paymentRepository.save).not.toHaveBeenCalled();
    await chf.pay({ amount: 4.35, paymentMethod: PaymentMethod.CASH });
    expect(chf.paymentRepository.save).toHaveBeenCalledTimes(1);
    expect(chf.order.roundingAmount).toBe(0);
    const card = setup(organization('CHF'));
    await card.pay({ amount: 4.32, paymentMethod: PaymentMethod.CARD });
    expect(card.paymentRepository.save).toHaveBeenCalledTimes(1);
  });

  it('an open amount off the step (7.33) is payable: cash 7.35 settles with rounding +0.02', async () => {
    const chf = setup(organization('CHF'), 0, 7.33, 3.665);
    await chf.pay({
      amount: 7.35,
      paymentMethod: PaymentMethod.CASH,
      amountReceived: 10,
    });
    expect(chf.paymentRepository.save).toHaveBeenCalledTimes(1);
    expect(chf.order.roundingAmount).toBe(0.02);
    expect(chf.order.total).toBe(7.35);
    expect(chf.order.paidAmount).toBe(7.35);
    expect(chf.order.paymentStatus).toBe('paid');
  });

  it('an open amount off the step (7.32): cash 7.30 settles with rounding −0.02; cash 7.33 is rejected', async () => {
    const down = setup(organization('CHF'), 0, 7.32, 3.66);
    await down.pay({ amount: 7.3, paymentMethod: PaymentMethod.CASH });
    expect(down.order.roundingAmount).toBe(-0.02);
    expect(down.order.total).toBe(7.3);
    expect(down.order.paymentStatus).toBe('paid');
    const exact = setup(organization('CHF'), 0, 7.33, 3.665);
    await expect(
      exact.pay({ amount: 7.33, paymentMethod: PaymentMethod.CASH }),
    ).rejects.toMatchObject(notOnStep('amount'));
  });

  it('an open amount off the step (7.33) is payable by card exactly, without rounding', async () => {
    const card = setup(organization('CHF'), 0, 7.33, 3.665);
    await card.pay({ amount: 7.33, paymentMethod: PaymentMethod.CARD });
    expect(card.paymentRepository.save).toHaveBeenCalledTimes(1);
    expect(card.order.roundingAmount).toBe(0);
    expect(card.order.total).toBe(7.33);
    expect(card.order.paymentStatus).toBe('paid');
    // Mehr als offen bleibt abgelehnt.
    const over = setup(organization('CHF'), 0, 7.33, 3.665);
    await expect(
      over.pay({ amount: 7.35, paymentMethod: PaymentMethod.CARD }),
    ).rejects.toMatchObject({
      response: { reason: 'PAYMENT_EXCEEDS_REMAINING' },
    });
  });

  it('cash received 20.02 is rejected', async () => {
    const chf = setup(organization('CHF'));
    await expect(
      chf.pay({
        amount: 10,
        paymentMethod: PaymentMethod.CASH,
        amountReceived: 20.02,
      }),
    ).rejects.toMatchObject(notOnStep('amountReceived'));
    expect(chf.paymentRepository.save).not.toHaveBeenCalled();
  });

  it('EUR: 4.32 and cash received 20.02 are fine', async () => {
    const eur = setup(organization('EUR'));
    await eur.pay({ amount: 4.32 });
    await eur.pay({
      amount: 5.68,
      paymentMethod: PaymentMethod.CASH,
      amountReceived: 20.02,
    });
    expect(eur.paymentRepository.save).toHaveBeenCalledTimes(2);
  });
});

describe.each([
  ['POST /device-api/payments/split', deviceSetup],
  ['POST /organizations/:id/payments/split', adminSetup],
])(
  '%s: CHF cash received in 0.05 steps, cash parts rounded',
  (_label, setup) => {
    it('a cash part of an item at 4.33 is booked as 4.35 (rounding +0.02); card books 4.33', async () => {
      const cash = setup(organization('CHF'), 0, 8.66, 4.33);
      await cash.split({ amount: 4.33, paymentMethod: PaymentMethod.CASH });
      const [booked] = cash.paymentRepository.create.mock.calls[0] as [
        Partial<Payment>,
      ];
      expect(booked.amount).toBe(4.35);
      expect(cash.order.roundingAmount).toBe(0.02);
      expect(cash.order.total).toBe(8.68);
      expect(cash.order.paidAmount).toBe(4.35);

      const card = setup(organization('CHF'), 0, 8.66, 4.33);
      await card.split({ amount: 4.33, paymentMethod: PaymentMethod.CARD });
      const [carded] = card.paymentRepository.create.mock.calls[0] as [
        Partial<Payment>,
      ];
      expect(carded.amount).toBe(4.33);
      expect(card.order.roundingAmount).toBe(0);
      expect(card.order.total).toBe(8.66);
    });

    it('cash received 20.02 is rejected, nothing is booked', async () => {
      const chf = setup(organization('CHF'));
      await expect(
        chf.split({
          amount: 5,
          paymentMethod: PaymentMethod.CASH,
          amountReceived: 20.02,
        }),
      ).rejects.toMatchObject(notOnStep('amountReceived'));
      expect(chf.paymentRepository.save).not.toHaveBeenCalled();
    });

    it('cash received 20.00 is booked', async () => {
      const chf = setup(organization('CHF'));
      await chf.split({
        amount: 5,
        paymentMethod: PaymentMethod.CASH,
        amountReceived: 20,
      });
      expect(chf.paymentRepository.save).toHaveBeenCalledTimes(1);
    });

    it('EUR: cash received 20.02 is fine', async () => {
      const eur = setup(organization('EUR'));
      await eur.split({
        amount: 5,
        paymentMethod: PaymentMethod.CASH,
        amountReceived: 20.02,
      });
      expect(eur.paymentRepository.save).toHaveBeenCalledTimes(1);
    });
  },
);
