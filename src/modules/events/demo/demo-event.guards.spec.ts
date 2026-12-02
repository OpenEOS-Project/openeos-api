import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { DeploymentService } from '../../../common/services/deployment.service';
import { Event, EventStatus } from '../../../database/entities/event.entity';
import { User } from '../../../database/entities';
import { AdminEventsService } from '../../admin/admin-events.service';
import { GatewayService } from '../../gateway/gateway.service';
import { OnboardingService } from '../../onboarding/onboarding.service';
import { OrganizationsService } from '../../organizations/organizations.service';
import { EventsService } from '../events.service';
import { TestOrderCleanupService } from '../test-order-cleanup.service';
import { DemoEventService } from './demo-event.service';

const ORG = '00000000-0000-4000-8000-000000000001';
const user = { id: 'user-1' } as User;

function demoEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: '00000000-0000-4000-8000-0000000000d1',
    organizationId: ORG,
    name: 'Sommerfest Musterverein',
    status: EventStatus.TEST,
    billingStatus: 'none',
    isDemo: true,
    settings: {},
    ...overrides,
  } as unknown as Event;
}

function eventsService(event: Event, billingEnabled: boolean) {
  const demo = {
    removeEvent: jest.fn().mockResolvedValue(undefined),
    assertNoRealSalesRunning: jest.fn().mockResolvedValue(undefined),
  } as unknown as DemoEventService & {
    removeEvent: jest.Mock;
    assertNoRealSalesRunning: jest.Mock;
  };
  const eventRepository = {
    find: jest.fn().mockResolvedValue([]),
    save: jest.fn((e: Event) => Promise.resolve(e)),
    manager: { transaction: jest.fn() },
  } as unknown as Repository<Event>;
  const unused = {} as never;
  const service = new EventsService(
    eventRepository,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    { notifyEventStatusChanged: jest.fn() } as unknown as GatewayService,
    { billingEnabled } as unknown as DeploymentService,
    {} as TestOrderCleanupService,
    { get: jest.fn() } as unknown as ConfigService,
    undefined,
    undefined,
    demo,
  );
  const internals = service as unknown as {
    getEventAndCheckPermission: () => Promise<Event>;
    checkAdmin: () => Promise<void>;
    findOne: () => Promise<Event>;
  };
  jest.spyOn(internals, 'getEventAndCheckPermission').mockResolvedValue(event);
  jest.spyOn(internals, 'checkAdmin').mockResolvedValue(undefined);
  jest.spyOn(internals, 'findOne').mockResolvedValue(event);
  return { service, demo, eventRepository };
}

describe('demo events stay free and in test mode', () => {
  it.each([true, false])(
    'cannot be activated (billing enabled: %s)',
    async (billingEnabled) => {
      const { service, eventRepository } = eventsService(
        demoEvent({ status: EventStatus.INACTIVE }),
        billingEnabled,
      );
      await expect(service.activate(ORG, 'd', user)).rejects.toMatchObject({
        response: expect.objectContaining({
          reason: 'DEMO_EVENT_NOT_BILLABLE',
        }),
      });
      expect(eventRepository.manager.transaction).not.toHaveBeenCalled();
    },
  );

  it('checks for a running real event before switching the demo into test mode', async () => {
    const event = demoEvent({ status: EventStatus.INACTIVE });
    const { service, demo } = eventsService(event, true);
    await service.setTestMode(ORG, event.id, user);
    expect(demo.assertNoRealSalesRunning).toHaveBeenCalledWith(ORG, event.id);
    expect(event.status).toBe(EventStatus.TEST);
  });

  it('is hard-deleted through the demo service, even in test mode', async () => {
    const event = demoEvent();
    const { service, demo } = eventsService(event, true);
    await service.remove(ORG, event.id, user);
    expect(demo.removeEvent).toHaveBeenCalledWith(event);
  });

  it('cannot be waived or marked as invoiced by the platform admin', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValue(demoEvent()),
      save: jest.fn(),
    } as unknown as Repository<Event> & { save: jest.Mock };
    const admin = new AdminEventsService(repo);
    await expect(admin.waive('d')).rejects.toMatchObject({
      response: expect.objectContaining({ reason: 'DEMO_EVENT_NOT_BILLABLE' }),
    });
    await expect(
      admin.markInvoiced('d', 'admin-1', { note: 'x' } as never),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ reason: 'DEMO_EVENT_NOT_BILLABLE' }),
    });
    expect(repo.save).not.toHaveBeenCalled();
  });
});

describe('onboarding ignores the demo event', () => {
  it('does not tick "create event" for a demo and reports it separately', async () => {
    const eventRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue({ id: 'demo-1' }),
    };
    const count = { count: jest.fn().mockResolvedValue(0) };
    const service = new OnboardingService(
      eventRepository as never,
      count as never,
      count as never,
      count as never,
      count as never,
      {
        checkPermission: jest.fn().mockResolvedValue({}),
      } as unknown as OrganizationsService,
      {
        get: jest.fn((_k: string, d: unknown) => d),
      } as unknown as ConfigService,
      { billingEnabled: true } as unknown as DeploymentService,
    );

    const status = await service.getStatus(ORG, user);

    expect(eventRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: ORG, isDemo: false },
      }),
    );
    expect(status.steps.find((s) => s.id === 'event')?.done).toBe(false);
    expect(status.demoEventId).toBe('demo-1');
  });
});
