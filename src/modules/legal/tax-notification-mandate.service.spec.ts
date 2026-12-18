import { ConflictException } from '@nestjs/common';
import {
  TAX_NOTIFICATION_MANDATE_VERSION,
  TaxNotificationMandateService,
} from './tax-notification-mandate.service';

/** Repositories as far as `record` uses them, without a database. */
function service(selfHosted: boolean) {
  const rows: Record<string, unknown>[] = [];
  const mandates = {
    findOne: jest.fn(() => Promise.resolve(rows[rows.length - 1] ?? null)),
    find: jest.fn(() => Promise.resolve([...rows].reverse())),
    create: jest.fn((row: Record<string, unknown>) => ({
      ...row,
      createdAt: new Date('2026-12-18T10:00:00Z'),
    })),
    save: jest.fn((row: Record<string, unknown>) => {
      rows.push(row);
      return Promise.resolve(row);
    }),
  };
  const organizations = {
    findOne: jest.fn(() => Promise.resolve({ id: 'org-1', name: 'TSV' })),
  };
  const organizationsService = { checkRole: jest.fn(() => Promise.resolve()) };
  const svc = new TaxNotificationMandateService(
    mandates as never,
    organizations as never,
    organizationsService as never,
    undefined,
    { isSelfHosted: selfHosted } as never,
  );
  return { svc, mandates, rows };
}

const user = { id: 'user-1', email: 'ada@example.org' } as never;

describe('TaxNotificationMandateService.record', () => {
  it('self-hosted: granting is rejected with 409 KASSENMELDUNG_NOT_AVAILABLE', async () => {
    const { svc, mandates } = service(true);
    const result = svc.record('org-1', user, {
      grant: true,
      version: TAX_NOTIFICATION_MANDATE_VERSION,
      context: 'settings',
    });
    await expect(result).rejects.toBeInstanceOf(ConflictException);
    await expect(result).rejects.toMatchObject({
      response: { code: 'KASSENMELDUNG_NOT_AVAILABLE' },
    });
    expect(mandates.save).not.toHaveBeenCalled();
  });

  it('self-hosted: revoking an existing mandate still works', async () => {
    const { svc, rows } = service(true);
    rows.push({
      action: 'granted',
      version: '2026-11-30',
      text: 'alt',
      context: 'settings',
      eventId: null,
      userEmail: 'ada@example.org',
      createdAt: new Date('2026-12-01T10:00:00Z'),
    });
    const view = await svc.record('org-1', user, {
      grant: false,
      context: 'settings',
    });
    expect(view.status).toBe('revoked');
  });

  it('hosted: granting is stored', async () => {
    const { svc, mandates } = service(false);
    const view = await svc.record('org-1', user, {
      grant: true,
      version: TAX_NOTIFICATION_MANDATE_VERSION,
      context: 'settings',
    });
    expect(mandates.save).toHaveBeenCalledTimes(1);
    expect(view.status).toBe('granted');
  });
});
