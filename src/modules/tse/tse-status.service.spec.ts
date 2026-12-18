import type { TseUnit } from '../../database/entities/tse-unit.entity';
import type { User } from '../../database/entities/user.entity';
import {
  TSE_OPERATOR_ERROR,
  TSE_PROVIDER_ERROR,
  TseStatusService,
  unitViewFor,
} from './tse-status.service';

/**
 * Vereins-Admins sehen keine Anbieter-Interna (Fehlercode, englischer
 * Rohtext, Request-ID) — nur Super-Admins (Staging-Befund 2026-12-17).
 */

const ORG = '7d0c7a52-4f43-4a3e-9f8e-0f2b8f3f1a99';
const clubAdmin = { id: 'u1', isSuperAdmin: false } as User;
const superAdmin = { id: 'root', isSuperAdmin: true } as User;

const failed = (code: string) =>
  ({
    id: 'unit-1',
    organizationId: ORG,
    provider: 'plugin',
    state: 'failed',
    serialNumber: null,
    clientId: 'OEOS-7D0C7A524F43',
    productType: '',
    trigger: 'auto',
    triggerEventId: null,
    createdAt: new Date('2026-12-17T10:00:00Z'),
    activatedAt: null,
    failedAt: new Date('2026-12-17T10:05:00Z'),
    deactivatedAt: null,
    deactivationReason: null,
    plannedDeactivationAt: null,
    metadata: {},
    lastErrorCode: code,
    lastErrorMessage:
      'TSE provider createTse failed: E_CREDIT_TOKEN_TSE_LIMIT_REACHED (400) Please ask your vendor to replenish the credit token [request 4711]',
    lastErrorAt: new Date('2026-12-17T10:05:00Z'),
  }) as unknown as TseUnit;

describe('TSE status: provider details only for super admins', () => {
  it('club admins get the error class and time, no code, text or request ID', () => {
    const view = unitViewFor(
      failed('E_CREDIT_TOKEN_TSE_LIMIT_REACHED'),
      clubAdmin,
    );
    expect(view.lastError).toEqual({
      code: TSE_OPERATOR_ERROR,
      message: null,
      at: '2026-12-17T10:05:00.000Z',
    });
    expect(JSON.stringify(view)).not.toContain('replenish');
    expect(JSON.stringify(view)).not.toContain('4711');
  });

  it('other provider errors become the generic class', () => {
    expect(unitViewFor(failed('E_TIMEOUT'), clubAdmin).lastError?.code).toBe(
      TSE_PROVIDER_ERROR,
    );
  });

  it('super admins keep code and raw text', () => {
    const view = unitViewFor(
      failed('E_CREDIT_TOKEN_TSE_LIMIT_REACHED'),
      superAdmin,
    );
    expect(view.lastError).toMatchObject({
      code: 'E_CREDIT_TOKEN_TSE_LIMIT_REACHED',
      message: expect.stringContaining('request 4711') as unknown as string,
    });
  });

  it('outage list: raw provider text only for super admins', async () => {
    const outage = {
      id: 'o1',
      tseUnitId: 'unit-1',
      startedAt: new Date('2026-12-17T10:00:00Z'),
      endedAt: null,
      reason: 'timeout',
      lastErrorMessage: 'E_TIMEOUT [request 4711]',
      failedCount: 2,
    };
    const service = new TseStatusService(
      {} as never,
      {} as never,
      {} as never,
      { assertAdmin: jest.fn(() => Promise.resolve({ id: ORG })) } as never,
      { list: jest.fn(() => Promise.resolve([outage])) } as never,
      {} as never,
      {} as never,
    );
    const [club] = await service.outageList(ORG, clubAdmin);
    expect(club).toMatchObject({ reason: 'timeout', lastErrorMessage: null });
    const [root] = await service.outageList(ORG, superAdmin);
    expect(root.lastErrorMessage).toBe('E_TIMEOUT [request 4711]');
  });
});
