import { Logger } from '@nestjs/common';
import { Repository } from 'typeorm';

import { CURRENCIES } from '../../common/currency';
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
import { assertFreeAmountOnStep } from './split-payment';
import { transactionManager } from './testing/transaction-manager';

/*
 * CHF: freie Teilbetraege (`POST …/payments` ohne Positionen) und das
 * erhaltene Bargeld in 0.05-Schritten (Design §3). Der Teil, der die
 * Bestellung genau begleicht, darf krumm sein — er ist der Rest nach einer
 * Teilung nach Positionen (die rundet erst Task 13). Teilung nach
 * Positionen (`/payments/split`) wird hier nicht geprueft.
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

function openOrder(paidAmount = 0): Order {
  return {
    id: 'order-1',
    organizationId: ORG_ID,
    eventId: 'event-1',
    orderNumber: 'A-1',
    total: 10,
    paidAmount,
    paymentStatus: paidAmount > 0 ? 'partially_paid' : 'unpaid',
    isTest: false,
    items: [
      {
        id: 'item-1',
        productName: 'Bier',
        quantity: 2,
        paidQuantity: 0,
        unitPrice: 5,
        optionsPrice: 0,
        status: 'pending',
        productionStationId: null,
      },
    ] as unknown as OrderItem[],
  } as unknown as Order;
}

function repositories(org: Organization, paidAmount: number) {
  const organizationRepository = {
    findOne: jest.fn(() => Promise.resolve(org)),
  };
  const orderRepository = {
    findOne: jest.fn(() => Promise.resolve(openOrder(paidAmount))),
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
    organizationRepository,
    orderRepository,
    orderItemRepository,
    orderItemPaymentRepository,
    paymentRepository,
  };
}

function deviceSetup(org: Organization, paidAmount = 0) {
  const repos = repositories(org, paidAmount);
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
  return { pay, paymentRepository: repos.paymentRepository };
}

function adminSetup(org: Organization, paidAmount = 0) {
  const repos = repositories(org, paidAmount);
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
  return { pay, paymentRepository: repos.paymentRepository };
}

describe('assertFreeAmountOnStep', () => {
  it('CHF: off-step parts are rejected unless they settle the order exactly', () => {
    expect(() => assertFreeAmountOnStep(4.32, 10, CURRENCIES.CHF)).toThrow(
      '«amount» muss ein Vielfaches von CHF 0.05 sein.',
    );
    expect(() =>
      assertFreeAmountOnStep(4.35, 10, CURRENCIES.CHF),
    ).not.toThrow();
    expect(() =>
      assertFreeAmountOnStep(5.68, 5.68, CURRENCIES.CHF),
    ).not.toThrow();
  });

  it('EUR is not affected', () => {
    expect(() =>
      assertFreeAmountOnStep(4.32, 10, CURRENCIES.EUR),
    ).not.toThrow();
  });
});

describe.each([
  ['POST /device-api/payments', deviceSetup],
  ['POST /organizations/:id/payments', adminSetup],
])('%s: CHF free amounts in 0.05 steps', (_label, setup) => {
  it('a free part of 4.32 is rejected, 4.35 is booked', async () => {
    const chf = setup(organization('CHF'));
    await expect(chf.pay({ amount: 4.32 })).rejects.toMatchObject(
      notOnStep('amount'),
    );
    expect(chf.paymentRepository.save).not.toHaveBeenCalled();
    await chf.pay({ amount: 4.35 });
    expect(chf.paymentRepository.save).toHaveBeenCalledTimes(1);
  });

  it('the part that settles the order may take an off-step remainder', async () => {
    const chf = setup(organization('CHF'), 4.32);
    await chf.pay({ amount: 5.68 });
    expect(chf.paymentRepository.save).toHaveBeenCalledTimes(1);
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
