import { Event } from '../../database/entities/event.entity';
import { Organization } from '../../database/entities/organization.entity';
import { Logger } from '@nestjs/common';
import { FindOperator } from 'typeorm';
import {
  OrderItem,
  OrderItemStatus,
} from '../../database/entities/order-item.entity';
import {
  Order,
  OrderStatus,
  PaymentStatus,
} from '../../database/entities/order.entity';
import { OrdersService, orderStatusFromItems } from './orders.service';
import {
  modeManager,
  modeOrganizationRepository,
} from '../payments/testing/mode-fixtures';

jest.mock('uuid', () => ({
  v4: () => jest.requireActual<typeof import('crypto')>('crypto').randomUUID(),
}));

const ORG = 'org-1';
type Row = Record<string, unknown> & { id: string };

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});

function matches(value: unknown, condition: unknown): boolean {
  if (condition instanceof FindOperator) {
    return (condition.value as unknown as unknown[]).includes(value);
  }
  return value === condition;
}

function setup(orgSettings: Record<string, unknown> = {}) {
  let orders: Row[] = [];
  let items: Row[] = [];
  const locks: unknown[] = [];
  const rowsOf = (entity: unknown) => (entity === Order ? orders : items);
  const filter = (entity: unknown, where: Record<string, unknown>) =>
    rowsOf(entity).filter((row) =>
      Object.entries(where).every(([k, v]) => matches(row[k], v)),
    );

  const mode = modeManager(() => ({ id: ORG, settings: {}, ...orgSettings }));
  const manager = {
    find: (
      entity: unknown,
      opts: { where: Record<string, unknown>; lock?: unknown },
    ) => {
      if (entity === Event) return mode.find(entity) as Promise<Row[]>;
      if (opts.lock) locks.push(opts.lock);
      return Promise.resolve(filter(entity, opts.where).map((r) => ({ ...r })));
    },
    findOne: (
      entity: unknown,
      opts: { where: Record<string, unknown>; relations?: string[] },
    ) => {
      if (entity === Organization || entity === Event) {
        return mode.findOne(entity);
      }
      const row = filter(entity, opts.where)[0];
      if (!row) return Promise.resolve(null);
      return Promise.resolve({
        ...row,
        items: items.filter((i) => i.orderId === row.id).map((i) => ({ ...i })),
      });
    },
    save: (list: Row[]) => {
      for (const row of list) {
        const index = items.findIndex((i) => i.id === row.id);
        items[index] = { ...row };
      }
      return Promise.resolve(list);
    },
    update: (
      _entity: unknown,
      where: { id: string },
      patch: Record<string, unknown>,
    ) => {
      Object.assign(orders.find((o) => o.id === where.id)!, patch);
      return Promise.resolve({ affected: 1 });
    },
  };
  const orderRepository = {
    find: (opts: { where: Record<string, unknown> }) =>
      manager.find(Order, opts),
    manager: {
      transaction: async (work: (m: unknown) => Promise<unknown>) => {
        const snapshot = JSON.stringify([orders, items]);
        try {
          return await work(manager);
        } catch (error) {
          [orders, items] = JSON.parse(snapshot) as Row[][];
          throw error;
        }
      },
    },
  };
  const gatewayService = {
    notifyOrderItemStatusChanged: jest.fn(),
    notifyOrderUpdated: jest.fn(),
  };
  const organizationRepository = modeOrganizationRepository(() => ({
    id: ORG,
    settings: {},
    ...orgSettings,
  }));
  const none = undefined as never;
  const service = new OrdersService(
    orderRepository as never,
    none,
    none,
    organizationRepository as never,
    none,
    none,
    none,
    none,
    none,
    none,
    gatewayService as never,
    none,
  );

  return {
    service,
    gatewayService,
    locks,
    seed(o: Row[], i: Row[]) {
      orders = o;
      items = i;
    },
    order: (id: string) => orders.find((o) => o.id === id)!,
    item: (id: string) => items.find((i) => i.id === id)!,
  };
}

const order = (id: string, extra: Partial<Order> = {}) =>
  ({
    id,
    organizationId: ORG,
    eventId: 'event-1',
    orderNumber: `N-${id}`,
    status: OrderStatus.IN_PROGRESS,
    paymentStatus: PaymentStatus.UNPAID,
    completedAt: null,
    ...extra,
  }) as unknown as Row;

const item = (
  id: string,
  orderId: string,
  status: OrderItemStatus,
  productionStationId: string | null = null,
): Row => ({
  id,
  orderId,
  status,
  productName: `P-${id}`,
  deliveredAt: null,
  productionStationId,
});

describe('orderStatusFromItems', () => {
  // Position mit Station (Kueche) bzw. ohne (z. B. Getraenk an der Theke).
  const k = (status: OrderItemStatus) => ({
    status,
    productionStationId: 'station-1',
  });
  const n = (status: OrderItemStatus) => ({
    status,
    productionStationId: null,
  });

  it('keeps the rule of updateOrderStatus', () => {
    expect(orderStatusFromItems([], OrderStatus.IN_PROGRESS)).toBe(
      OrderStatus.OPEN,
    );
    expect(
      orderStatusFromItems(
        [k(OrderItemStatus.DELIVERED), k(OrderItemStatus.CANCELLED)],
        OrderStatus.OPEN,
      ),
    ).toBe(OrderStatus.READY);
    expect(
      orderStatusFromItems(
        [k(OrderItemStatus.READY), k(OrderItemStatus.PENDING)],
        OrderStatus.OPEN,
      ),
    ).toBe(OrderStatus.IN_PROGRESS);
    expect(
      orderStatusFromItems([k(OrderItemStatus.PENDING)], OrderStatus.OPEN),
    ).toBe(OrderStatus.OPEN);
  });
  it('returns ready when all active items are ready', () => {
    expect(
      orderStatusFromItems(
        [k(OrderItemStatus.READY), k(OrderItemStatus.READY)],
        OrderStatus.IN_PROGRESS,
      ),
    ).toBe(OrderStatus.READY);
  });

  it('items without a station do not hold back ready', () => {
    // Bratwurst (Kueche) fertig, Mineralwasser ohne Station offen.
    expect(
      orderStatusFromItems(
        [k(OrderItemStatus.READY), n(OrderItemStatus.PENDING)],
        OrderStatus.IN_PROGRESS,
      ),
    ).toBe(OrderStatus.READY);
    expect(
      orderStatusFromItems(
        [k(OrderItemStatus.DELIVERED), n(OrderItemStatus.PENDING)],
        OrderStatus.READY,
      ),
    ).toBe(OrderStatus.READY);
  });

  it('station items still decide while the station works', () => {
    expect(
      orderStatusFromItems(
        [k(OrderItemStatus.PENDING), n(OrderItemStatus.PENDING)],
        OrderStatus.OPEN,
      ),
    ).toBe(OrderStatus.OPEN);
    expect(
      orderStatusFromItems(
        [
          k(OrderItemStatus.READY),
          k(OrderItemStatus.PREPARING),
          n(OrderItemStatus.PENDING),
        ],
        OrderStatus.OPEN,
      ),
    ).toBe(OrderStatus.IN_PROGRESS);
  });

  it('orders without any station item keep the previous rule', () => {
    expect(
      orderStatusFromItems([n(OrderItemStatus.PENDING)], OrderStatus.OPEN),
    ).toBe(OrderStatus.OPEN);
    expect(
      orderStatusFromItems(
        [n(OrderItemStatus.READY), n(OrderItemStatus.PENDING)],
        OrderStatus.OPEN,
      ),
    ).toBe(OrderStatus.IN_PROGRESS);
    expect(
      orderStatusFromItems(
        [n(OrderItemStatus.DELIVERED), n(OrderItemStatus.DELIVERED)],
        OrderStatus.OPEN,
      ),
    ).toBe(OrderStatus.READY);
    // Stornierte Kuechenposition zaehlt nicht als Stationsposition.
    expect(
      orderStatusFromItems(
        [k(OrderItemStatus.CANCELLED), n(OrderItemStatus.PENDING)],
        OrderStatus.OPEN,
      ),
    ).toBe(OrderStatus.OPEN);
  });
});

describe('OrdersService.deliverItemsForDevice', () => {
  it('moves ready items to delivered and updates the order', async () => {
    const t = setup();
    t.seed(
      [order('o1'), order('o2', { paymentStatus: PaymentStatus.PAID })],
      [
        item('i1', 'o1', OrderItemStatus.READY),
        item('i2', 'o1', OrderItemStatus.PREPARING),
        item('i3', 'o2', OrderItemStatus.READY),
      ],
    );

    const result = await t.service.deliverItemsForDevice(ORG, ['i1', 'i3']);

    expect(t.item('i1')).toMatchObject({ status: OrderItemStatus.DELIVERED });
    expect(t.item('i1').deliveredAt).toBeInstanceOf(Date);
    expect(t.item('i2').status).toBe(OrderItemStatus.PREPARING);
    // o1 laeuft noch (i2), o2 ist ausgegeben und bezahlt → abgeschlossen.
    expect(t.order('o1').status).toBe(OrderStatus.IN_PROGRESS);
    expect(t.order('o2')).toMatchObject({ status: OrderStatus.COMPLETED });
    expect(t.order('o2').completedAt).toBeInstanceOf(Date);
    expect(result.delivered.map((d) => d.id)).toEqual(['i1', 'i3']);
    expect(result.skipped).toEqual([]);
    expect(t.locks).toEqual([{ mode: 'pessimistic_write' }]);

    expect(t.gatewayService.notifyOrderItemStatusChanged).toHaveBeenCalledTimes(
      2,
    );
    expect(t.gatewayService.notifyOrderItemStatusChanged).toHaveBeenCalledWith(
      ORG,
      'event-1',
      expect.objectContaining({
        itemId: 'i1',
        status: OrderItemStatus.DELIVERED,
        previousStatus: OrderItemStatus.READY,
      }),
    );
    expect(t.gatewayService.notifyOrderUpdated).toHaveBeenCalledTimes(1);
    expect(t.gatewayService.notifyOrderUpdated).toHaveBeenCalledWith(
      ORG,
      'event-1',
      'o2',
      expect.objectContaining({ status: OrderStatus.COMPLETED }),
    );
  });

  it('unpaid orders become ready (served, still to be paid)', async () => {
    const t = setup();
    t.seed([order('o1')], [item('i1', 'o1', OrderItemStatus.READY)]);
    await t.service.deliverItemsForDevice(ORG, ['i1']);
    expect(t.order('o1').status).toBe(OrderStatus.READY);
  });

  it('items without a station: ready gets readyAt, paid completes', async () => {
    const t = setup();
    t.seed(
      [
        order('o1', { readyAt: null } as Partial<Order>),
        order('o2', {
          paymentStatus: PaymentStatus.PAID,
          readyAt: null,
        } as Partial<Order>),
      ],
      [
        item('i1', 'o1', OrderItemStatus.READY, 'station-1'),
        item('i2', 'o1', OrderItemStatus.PENDING),
        item('i3', 'o2', OrderItemStatus.READY, 'station-1'),
        item('i4', 'o2', OrderItemStatus.PENDING),
      ],
    );
    await t.service.deliverItemsForDevice(ORG, ['i1', 'i3']);
    expect(t.order('o1').status).toBe(OrderStatus.READY);
    expect(t.order('o1').readyAt).toBeInstanceOf(Date);
    // Wie bei der Zahlung (workflowDone): nur Stationspositionen zaehlen.
    expect(t.order('o2').status).toBe(OrderStatus.COMPLETED);
  });

  it('skips items that were already delivered', async () => {
    const t = setup();
    t.seed([order('o1')], [item('i1', 'o1', OrderItemStatus.DELIVERED)]);
    const result = await t.service.deliverItemsForDevice(ORG, ['i1', 'i1']);
    expect(result).toEqual({ delivered: [], skipped: ['i1'], orders: [] });
    expect(
      t.gatewayService.notifyOrderItemStatusChanged,
    ).not.toHaveBeenCalled();
  });

  it('only ready → delivered: a pending item rejects the whole call', async () => {
    const t = setup();
    t.seed(
      [order('o1')],
      [
        item('i1', 'o1', OrderItemStatus.READY),
        item('i2', 'o1', OrderItemStatus.PENDING),
      ],
    );
    await expect(
      t.service.deliverItemsForDevice(ORG, ['i1', 'i2']),
    ).rejects.toMatchObject({
      response: { reason: 'ORDER_ITEM_NOT_READY', params: { itemIds: ['i2'] } },
    });
    expect(t.item('i1').status).toBe(OrderItemStatus.READY);
  });

  it('items of another organization are not found (404)', async () => {
    const t = setup();
    t.seed(
      [order('o1', { organizationId: 'org-2' } as Partial<Order>)],
      [item('i1', 'o1', OrderItemStatus.READY)],
    );
    await expect(
      t.service.deliverItemsForDevice(ORG, ['i1']),
    ).rejects.toMatchObject({
      status: 404,
      response: { reason: 'ORDER_ITEM_NOT_FOUND' },
    });
    expect(t.item('i1').status).toBe(OrderItemStatus.READY);
  });
});

/**
 * Betriebsart „Nur Bons“: Ausgabe statt Zahlung schliesst ab —
 * Theke automatisch, Tisch mit „Abschließen“.
 */
describe('OrdersService — „Nur Bons“ (Abschluss ohne Zahlung)', () => {
  const orderOnly = { operatingMode: 'orders_only' };

  it('counter: handing over the last station item completes the unpaid order', async () => {
    const t = setup(orderOnly);
    t.seed(
      [order('o1', { fulfillmentType: 'counter_pickup' } as Partial<Order>)],
      [
        item('i1', 'o1', OrderItemStatus.READY, 'station-1'),
        item('i2', 'o1', OrderItemStatus.PENDING),
      ],
    );
    await t.service.deliverItemsForDevice(ORG, ['i1']);
    expect(t.order('o1')).toMatchObject({
      status: OrderStatus.COMPLETED,
      paymentStatus: PaymentStatus.UNPAID,
    });
    expect(t.order('o1').completedAt).toBeInstanceOf(Date);
    // Position ohne Station steht danach nicht mehr auf „offen“.
    expect(t.item('i2').status).toBe(OrderItemStatus.DELIVERED);
    expect(t.item('i2').deliveredAt).toBeInstanceOf(Date);
  });

  it('table: serving does not close the table', async () => {
    const t = setup(orderOnly);
    t.seed(
      [order('o1', { fulfillmentType: 'table_service' } as Partial<Order>)],
      [item('i1', 'o1', OrderItemStatus.READY, 'station-1')],
    );
    await t.service.deliverItemsForDevice(ORG, ['i1']);
    expect(t.order('o1').status).toBe(OrderStatus.READY);
  });

  it('„Abschließen“ closes all orders of a table, ready items count as handed over', async () => {
    const t = setup(orderOnly);
    t.seed(
      [
        order('o1', { fulfillmentType: 'table_service' } as Partial<Order>),
        order('o2', {
          fulfillmentType: 'table_service',
          status: OrderStatus.OPEN,
        } as Partial<Order>),
      ],
      [
        item('i1', 'o1', OrderItemStatus.READY, 'station-1'),
        item('i2', 'o1', OrderItemStatus.DELIVERED, 'station-1'),
        item('i3', 'o2', OrderItemStatus.PENDING),
      ],
    );

    const result = await t.service.completeOrdersForDevice(ORG, ['o1', 'o2']);

    expect(result.orders.map((o) => o.status)).toEqual([
      OrderStatus.COMPLETED,
      OrderStatus.COMPLETED,
    ]);
    expect(t.order('o1').status).toBe(OrderStatus.COMPLETED);
    expect(t.order('o2').status).toBe(OrderStatus.COMPLETED);
    expect(t.order('o1').paymentStatus).toBe(PaymentStatus.UNPAID);
    expect(t.item('i1').status).toBe(OrderItemStatus.DELIVERED);
    // Getraenk ohne Station: mit dem Abschluss ausgegeben.
    expect(t.item('i3').status).toBe(OrderItemStatus.DELIVERED);
    expect(t.gatewayService.notifyOrderUpdated).toHaveBeenCalledTimes(2);
  });

  it('refuses while a station is still working on an item (all or nothing)', async () => {
    const t = setup(orderOnly);
    t.seed(
      [
        order('o1', { fulfillmentType: 'table_service' } as Partial<Order>),
        order('o2', { fulfillmentType: 'table_service' } as Partial<Order>),
      ],
      [
        item('i1', 'o1', OrderItemStatus.READY, 'station-1'),
        item('i2', 'o2', OrderItemStatus.PREPARING, 'station-1'),
      ],
    );
    await expect(
      t.service.completeOrdersForDevice(ORG, ['o1', 'o2']),
    ).rejects.toMatchObject({
      response: { reason: 'ORDER_ITEMS_IN_PRODUCTION' },
    });
    expect(t.order('o1').status).toBe(OrderStatus.IN_PROGRESS);
    expect(t.item('i1').status).toBe(OrderItemStatus.READY);
  });

  it.each([
    ['full (AT)', { country: 'AT', operatingMode: 'full' }],
    ['full (DE, no TSE)', { country: 'DE', operatingMode: 'full' }],
    ['cashless (DE)', { country: 'DE', operatingMode: 'cashless' }],
  ])('%s: completing without payment stays impossible', async (_label, org) => {
    const t = setup(org);
    t.seed([order('o1')], [item('i1', 'o1', OrderItemStatus.READY)]);
    await expect(
      t.service.completeOrdersForDevice(ORG, ['o1']),
    ).rejects.toMatchObject({ response: { reason: 'ORDER_NOT_FULLY_PAID' } });
    expect(t.order('o1').status).toBe(OrderStatus.IN_PROGRESS);
  });
});

/**
 * „Nur Bons“, Theke: Bratwurst (Kueche) fertig, Mineralwasser ohne
 * Station → die Bestellung ist bereit zur Ausgabe (wie an der Kasse).
 */
describe('OrdersService.markItemReadyFromDevice — items without a station', () => {
  it('marks the order ready and sets readyAt', async () => {
    const wurst = {
      id: 'i1',
      productName: 'Bratwurst',
      status: OrderItemStatus.PENDING,
      productionStationId: 'kueche',
      order: { id: 'o1', organizationId: ORG },
    } as unknown as OrderItem;
    const wasser = {
      id: 'i2',
      productName: 'Mineralwasser',
      status: OrderItemStatus.PENDING,
      productionStationId: null,
    } as unknown as OrderItem;
    const orderRow = {
      id: 'o1',
      organizationId: ORG,
      eventId: 'event-1',
      orderNumber: '4',
      status: OrderStatus.OPEN,
      readyAt: null,
      items: [wurst, wasser],
    } as unknown as Order;
    const saved: Pick<Order, 'status' | 'readyAt'>[] = [];
    const orderRepository = {
      findOne: jest.fn(() => Promise.resolve(orderRow)),
      save: jest.fn((o: Order) => {
        saved.push({ status: o.status, readyAt: o.readyAt });
        return Promise.resolve(o);
      }),
    };
    const orderItemRepository = {
      findOne: jest.fn(() => Promise.resolve(wurst)),
      save: jest.fn((i: OrderItem) => Promise.resolve(i)),
    };
    const none = undefined as never;
    const service = new OrdersService(
      orderRepository as never,
      orderItemRepository as never,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      { notifyOrderItemStatusChanged: jest.fn() } as never,
      none,
    );

    await service.markItemReadyFromDevice(ORG, 'i1');

    expect(saved[0]).toMatchObject({ status: OrderStatus.READY });
    expect(saved[0].readyAt).toBeInstanceOf(Date);
    expect(wasser.status).toBe(OrderItemStatus.PENDING);
  });
});

/** Fertig an der Station → Kassen erfahren es sofort (Tisch „wartet“). */
describe('OrdersService.markItemReadyFromDevice', () => {
  it('emits orderItemStatusChanged', async () => {
    const itemRow = {
      id: 'i1',
      productName: 'Pommes',
      status: OrderItemStatus.PREPARING,
      order: { id: 'o1', organizationId: ORG },
    } as unknown as OrderItem;
    const orderRow = {
      id: 'o1',
      organizationId: ORG,
      eventId: 'event-1',
      orderNumber: 'N-1',
      items: [itemRow],
    } as unknown as Order;
    const orderRepository = {
      findOne: jest.fn(() => Promise.resolve(orderRow)),
      save: jest.fn((o: Order) => Promise.resolve(o)),
    };
    const orderItemRepository = {
      findOne: jest.fn(() => Promise.resolve(itemRow)),
      save: jest.fn((i: OrderItem) => Promise.resolve(i)),
    };
    const gatewayService = { notifyOrderItemStatusChanged: jest.fn() };
    const none = undefined as never;
    const service = new OrdersService(
      orderRepository as never,
      orderItemRepository as never,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      gatewayService as never,
      none,
    );

    await service.markItemReadyFromDevice(ORG, 'i1');

    expect(gatewayService.notifyOrderItemStatusChanged).toHaveBeenCalledWith(
      ORG,
      'event-1',
      expect.objectContaining({
        itemId: 'i1',
        status: OrderItemStatus.READY,
        previousStatus: OrderItemStatus.PREPARING,
      }),
    );
  });
});
