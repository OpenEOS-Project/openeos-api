import { Event, EventStatus } from '../../database/entities/event.entity';
import { QrCode, QrCodeType } from '../../database/entities/qr-code.entity';
import { guestKitchenPrinterId } from '../print-jobs/order-print.service';
import {
  eventForTableCode,
  generateQrToken,
  normalizeQrToken,
  qrScanUrl,
  tableServiceEnabled,
} from './qr-table-code';

const ORG_ID = 'org-1';

function event(partial: Partial<Event>): Event {
  return {
    organizationId: ORG_ID,
    status: EventStatus.ACTIVE,
    startDate: new Date('2026-12-18T10:00:00Z'),
    settings: { shop: { enabled: true } },
    ...partial,
  } as Event;
}

function manager(events: Event[]) {
  return {
    getRepository: () => ({
      findOne: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(events.find((e) => e.id === where.id) ?? null),
      ),
      find: jest.fn(() => Promise.resolve(events)),
    }),
  } as never;
}

const qr = (partial: Partial<QrCode> = {}): QrCode =>
  ({
    id: 'qr-1',
    organizationId: ORG_ID,
    eventId: null,
    code: 'K7M2Q9TXWB',
    type: QrCodeType.TABLE,
    ...partial,
  }) as QrCode;

describe('table QR codes', () => {
  it('generates unguessable codes without ambiguous characters', () => {
    const codes = new Set(Array.from({ length: 200 }, () => generateQrToken()));
    expect(codes.size).toBe(200);
    for (const code of codes) expect(code).toMatch(/^[2-9A-HJKMNP-Z]{10}$/);
  });

  it('normalizes scanned codes and rejects garbage', () => {
    expect(normalizeQrToken(' k7m2q9txwb ')).toBe('K7M2Q9TXWB');
    expect(normalizeQrToken('../../etc')).toBeNull();
    expect(normalizeQrToken(42)).toBeNull();
  });

  it('points the QR code to the shop', () => {
    const previous = process.env.SHOP_RETURN_URL_BASE;
    process.env.SHOP_RETURN_URL_BASE = 'https://shop.staging.openeos.de/';
    expect(qrScanUrl('K7M2Q9TXWB')).toBe(
      'https://shop.staging.openeos.de/t/K7M2Q9TXWB',
    );
    process.env.SHOP_RETURN_URL_BASE = previous;
  });

  it('uses the fixed event of a code only while its shop is live', async () => {
    const live = event({ id: 'e1' });
    expect(
      await eventForTableCode(manager([live]), qr({ eventId: 'e1' })),
    ).toBe(live);
    const closed = event({ id: 'e1', settings: { shop: { enabled: false } } });
    expect(
      await eventForTableCode(manager([closed]), qr({ eventId: 'e1' })),
    ).toBeNull();
  });

  it('picks the running shop event for codes valid at every event', async () => {
    const testRun = event({ id: 'test', status: EventStatus.TEST });
    const older = event({
      id: 'older',
      startDate: new Date('2026-06-01T10:00:00Z'),
    });
    const newer = event({ id: 'newer' });
    const noShop = event({
      id: 'no-shop',
      startDate: new Date('2027-01-01T10:00:00Z'),
      settings: {},
    });
    const picked = await eventForTableCode(
      manager([testRun, older, noShop, newer]),
      qr(),
    );
    expect(picked?.id).toBe('newer');
    expect(await eventForTableCode(manager([noShop]), qr())).toBeNull();
  });

  it('treats table service as on unless switched off', () => {
    expect(tableServiceEnabled(event({ settings: {} }))).toBe(true);
    expect(
      tableServiceEnabled(event({ settings: { enableTableService: false } })),
    ).toBe(false);
  });
});

describe('guestKitchenPrinterId', () => {
  const kitchen = { guestPrinterId: 'printer-guest' };

  it('routes shop and QR orders to the guest printer', () => {
    expect(guestKitchenPrinterId(kitchen, null, 'online')).toBe(
      'printer-guest',
    );
    expect(guestKitchenPrinterId(kitchen, null, 'qr_order')).toBe(
      'printer-guest',
    );
  });

  it('leaves orders from a till and unset settings alone', () => {
    expect(guestKitchenPrinterId(kitchen, 'device-1', 'online')).toBeNull();
    expect(guestKitchenPrinterId(kitchen, null, 'pos')).toBeNull();
    expect(guestKitchenPrinterId({}, null, 'online')).toBeNull();
    expect(guestKitchenPrinterId(undefined, null, 'qr_order')).toBeNull();
  });
});
