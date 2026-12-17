import { Repository } from 'typeorm';
import { Logger } from '@nestjs/common';
import { Organization } from '../../database/entities/organization.entity';
import { OrderItem } from '../../database/entities/order-item.entity';
import { Device } from '../../database/entities/device.entity';
import { Event } from '../../database/entities/event.entity';
import { Order } from '../../database/entities/order.entity';
import { OrderPrintService } from './order-print.service';
import { PrintJobsService } from './print-jobs.service';
import { PrintRoutingService } from './print-routing.service';

/*
 * Bon-Workflows → Kuechenbon → „Drucker für Shop- und QR-Bestellungen“:
 * Gastbestellungen ohne Kasse gehen an diesen Drucker, Standort-Drucker
 * gehen weiter vor, Bestellungen der Kassen bleiben unberuehrt.
 */

function setup(
  kitchen: Record<string, unknown>,
  items: Partial<OrderItem>[] = [],
  itemRoute: { printerId: string | null; source: string | null } = {
    printerId: 'printer-kitchen',
    source: 'org',
  },
) {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const organization = {
    id: 'org-1',
    name: 'Verein',
    settings: { orderFlow: { kitchenTicketPrinting: kitchen } },
  } as unknown as Organization;
  const createFromWorkflow = jest.fn(() => Promise.resolve({}));
  const resolveOrderPrinter = jest.fn(() =>
    Promise.resolve({ printerId: 'printer-kitchen', source: 'org' }),
  );
  const resolveItemPrinter = jest.fn(() => Promise.resolve(itemRoute));
  const service = new OrderPrintService(
    {
      findOne: jest.fn(() => Promise.resolve(organization)),
    } as unknown as Repository<Organization>,
    {
      find: jest.fn(() => Promise.resolve(items)),
    } as unknown as Repository<OrderItem>,
    {
      findOne: jest.fn(() => Promise.resolve({ id: 'device-1', settings: {} })),
    } as unknown as Repository<Device>,
    {
      findOne: jest.fn(() => Promise.resolve(null)),
    } as unknown as Repository<Event>,
    { createFromWorkflow } as unknown as PrintJobsService,
    {
      resolveOrderPrinter,
      resolveItemPrinter,
    } as unknown as PrintRoutingService,
  );
  const printers = () =>
    (createFromWorkflow.mock.calls as unknown as unknown[][]).map((c) => c[1]);
  return { service, printers };
}

function order(source: string, deviceId: string | null = null): Order {
  return {
    id: 'order-1',
    orderNumber: 'S-1',
    source,
    createdByDeviceId: deviceId,
    tableNumber: 'A07',
    eventId: null,
  } as unknown as Order;
}

async function created(service: OrderPrintService, o: Order): Promise<void> {
  await service.handleOrderCreated('org-1', {
    order: o,
    orderId: o.id,
    orderNumber: o.orderNumber,
    tableNumber: o.tableNumber,
    total: 10,
    source: o.source,
  });
}

afterEach(() => jest.restoreAllMocks());

describe('kitchen ticket printer for guest orders', () => {
  const kitchen = {
    enabled: true,
    mode: 'per_order',
    printerId: 'printer-kitchen',
    guestPrinterId: 'printer-guest',
  };

  it('prints QR and shop orders on the guest printer (1 ticket per order)', async () => {
    for (const source of ['qr_order', 'online']) {
      const t = setup(kitchen);
      await created(t.service, order(source));
      expect(t.printers()).toEqual(['printer-guest']);
    }
  });

  it('keeps till orders on the usual chain', async () => {
    const t = setup(kitchen);
    await created(t.service, order('pos', 'device-1'));
    expect(t.printers()).toEqual(['printer-kitchen']);
  });

  it('keeps the old behaviour without a guest printer', async () => {
    const t = setup({ ...kitchen, guestPrinterId: null });
    await created(t.service, order('qr_order'));
    expect(t.printers()).toEqual(['printer-kitchen']);
  });

  it('per station: station printers win, the rest goes to the guest printer', async () => {
    const items = [
      {
        id: 'i1',
        productName: 'Pommes',
        quantity: 1,
        productionStationId: null,
      },
    ] as Partial<OrderItem>[];
    const viaOrg = setup({ ...kitchen, mode: 'per_station' }, items);
    await created(viaOrg.service, order('qr_order'));
    expect(viaOrg.printers()).toEqual(['printer-guest']);

    const viaStation = setup({ ...kitchen, mode: 'per_station' }, items, {
      printerId: 'printer-grill',
      source: 'product',
    });
    await created(viaStation.service, order('qr_order'));
    expect(viaStation.printers()).toEqual(['printer-grill']);
  });
});
