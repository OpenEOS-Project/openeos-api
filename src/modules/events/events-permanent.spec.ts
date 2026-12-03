import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { EventsService } from './events.service';
import { EventPhaseService } from './event-phase.service';
import { Event, EventStatus } from '../../database/entities/event.entity';
import { Order } from '../../database/entities/order.entity';
import { Organization } from '../../database/entities/organization.entity';
import { DeploymentService } from '../../common/services/deployment.service';
import { GatewayService } from '../gateway/gateway.service';
import { TestOrderCleanupService } from './test-order-cleanup.service';
import type { User } from '../../database/entities';

/**
 * Dauerbetrieb anlegen, beenden, wieder oeffnen — nur auf einer eigenen
 * Installation; gehostet lehnt der Server ab (403).
 */
const START = '2026-11-15T23:00:00.000Z';

function makeEvent(extra: Partial<Event> = {}): Event {
  return {
    id: 'event-1',
    organizationId: 'org-1',
    name: 'Vereinsheim',
    status: EventStatus.ACTIVE,
    billingStatus: 'none',
    startDate: new Date(START),
    endDate: new Date(START),
    isPermanent: false,
    isDemo: false,
    settings: {},
    salesStartedAt: null,
    ...extra,
  } as Event;
}

function setup(event: Event, selfHosted: boolean) {
  const organizationRepository = {
    findOne: jest.fn().mockResolvedValue({
      id: 'org-1',
      settings: { timezone: 'Europe/Berlin' },
      country: 'DE',
      operatingMode: 'full',
    }),
  } as unknown as Repository<Organization>;
  const orderRepository = {
    count: jest.fn().mockResolvedValue(0),
  } as unknown as Repository<Order>;
  const saved: Event[] = [];
  const eventRepository = {
    findOne: jest.fn().mockResolvedValue(event),
    create: jest.fn((e: Partial<Event>) => ({ ...e }) as Event),
    save: jest.fn((e: Event) => {
      saved.push(e);
      return Promise.resolve(e);
    }),
  } as unknown as Repository<Event>;
  const deployment = {
    billingEnabled: !selfHosted,
    isSelfHosted: selfHosted,
    permanentEvents: selfHosted,
  } as DeploymentService;
  const config = { get: () => undefined } as unknown as ConfigService;
  const phase = new EventPhaseService(
    config,
    deployment,
    organizationRepository,
    orderRepository,
  );
  const gateway = {
    notifyMenuRefresh: jest.fn(),
    notifyEventStatusChanged: jest.fn(),
  } as unknown as GatewayService;
  const unused = {} as never;
  const service = new EventsService(
    eventRepository,
    organizationRepository,
    unused,
    unused,
    unused,
    orderRepository,
    unused,
    unused,
    gateway,
    deployment,
    unused as unknown as TestOrderCleanupService,
    config,
    phase,
  );
  const internals = service as unknown as {
    checkPermission: () => Promise<unknown>;
    withTablesSettings: (
      o: string,
      c: unknown,
      p: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>;
    applyUpdate: (
      e: Event,
      d: Record<string, unknown>,
      o: { override: boolean },
    ) => Promise<Event>;
  };
  internals.checkPermission = () => Promise.resolve({ role: 'admin' });
  internals.withTablesSettings = (_o, _c, p) => Promise.resolve({ ...p });
  const update = (dto: Record<string, unknown>) =>
    internals.applyUpdate(event, dto, { override: false });
  const create = (dto: Record<string, unknown>) =>
    service.create('org-1', dto as never, { id: 'user-1' } as User);
  return { service, phase, update, create, saved };
}

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return {
      status: (error as { getStatus?: () => number }).getStatus?.(),
      ...(error as { response: Record<string, unknown> }).response,
    };
  }
  throw new Error('expected an error');
}

describe('EventsService – permanent events (self-hosted only)', () => {
  describe('hosted (SaaS)', () => {
    it('rejects creating a permanent event with 403', async () => {
      const { create, saved } = setup(makeEvent(), false);
      const error = await failure(
        create({ name: 'Kiosk', startDate: START, isPermanent: true }),
      );
      expect(error.status).toBe(403);
      expect(error.reason).toBe('PERMANENT_EVENT_SELF_HOSTED_ONLY');
      expect(saved).toHaveLength(0);
    });

    it('rejects switching an event to permanent', async () => {
      const event = makeEvent({ billingStatus: 'none' });
      const { update } = setup(event, false);
      const error = await failure(update({ isPermanent: true }));
      expect(error.status).toBe(403);
      expect(error.reason).toBe('PERMANENT_EVENT_SELF_HOSTED_ONLY');
      expect(event.isPermanent).toBe(false);
    });

    it('still creates normal events', async () => {
      const { create, saved } = setup(makeEvent(), false);
      await create({ name: 'Sommerfest', startDate: START });
      expect(saved[0].isPermanent).toBe(false);
      expect(saved[0].endDate).toEqual(new Date(START));
    });
  });

  describe('self-hosted', () => {
    it('creates a permanent event without an end date', async () => {
      const { create, saved } = setup(makeEvent(), true);
      await create({ name: 'Kiosk', startDate: START, isPermanent: true });
      expect(saved[0].isPermanent).toBe(true);
      expect(saved[0].endDate).toBeNull();
    });

    it('rejects an end date together with isPermanent', async () => {
      const { create } = setup(makeEvent(), true);
      const error = await failure(
        create({
          name: 'Kiosk',
          startDate: START,
          endDate: '2026-12-01T00:00:00.000Z',
          isPermanent: true,
        }),
      );
      expect(error.reason).toBe('PERMANENT_EVENT_END_DATE_NOT_ALLOWED');
    });

    it('switches to permanent, ends and reopens', async () => {
      const event = makeEvent();
      const { update, phase } = setup(event, true);

      await update({ isPermanent: true });
      expect(event.isPermanent).toBe(true);
      expect(event.endDate).toBeNull();
      expect(
        phase.resolveWith(event, null, new Date('2028-01-01T12:00:00Z')).phase,
      ).toBe('active');

      // „Dauerbetrieb beenden“: Ende setzen, das Kennzeichen bleibt.
      await update({ endDate: '2026-12-30T23:00:00.000Z' });
      expect(event.isPermanent).toBe(true);
      expect(event.endDate?.toISOString()).toBe('2026-12-30T23:00:00.000Z');
      expect(
        phase.resolveWith(event, null, new Date('2027-01-02T12:00:00Z')).phase,
      ).toBe('ended');

      // Wieder oeffnen.
      await update({ endDate: null });
      expect(event.endDate).toBeNull();
      expect(event.isPermanent).toBe(true);
    });

    it('keeps the open end when only the start moves', async () => {
      const event = makeEvent({ isPermanent: true, endDate: null });
      const { update } = setup(event, true);
      await update({ startDate: '2026-11-20T23:00:00.000Z' });
      expect(event.endDate).toBeNull();
      expect(event.isPermanent).toBe(true);
    });

    it('needs an end date to switch back to a period', async () => {
      const event = makeEvent({ isPermanent: true, endDate: null });
      const { update } = setup(event, true);
      const error = await failure(update({ isPermanent: false }));
      expect(error.reason).toBe('EVENT_END_DATE_REQUIRED');

      await update({
        isPermanent: false,
        endDate: '2026-11-17T23:00:00.000Z',
      });
      expect(event.isPermanent).toBe(false);
      expect(event.endDate?.toISOString()).toBe('2026-11-17T23:00:00.000Z');
    });

    it('rejects removing the end of a normal event', async () => {
      const event = makeEvent();
      const { update } = setup(event, true);
      const error = await failure(update({ endDate: null }));
      expect(error.reason).toBe('EVENT_END_DATE_REQUIRED');
    });

    it('never turns the demo event into a permanent one', async () => {
      const event = makeEvent({ isDemo: true });
      const { update } = setup(event, true);
      const error = await failure(update({ isPermanent: true }));
      expect(error.reason).toBe('PERMANENT_EVENT_DEMO_NOT_ALLOWED');
    });
  });
});
