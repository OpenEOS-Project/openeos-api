import { ConfigService } from '@nestjs/config';
import type { Repository } from 'typeorm';
import type { RefreshToken, User } from '../../database/entities';
import type { EmailService } from '../email/email.service';
import { UsersService } from './users.service';

/**
 * Persoenliche Benachrichtigungen: Schalter je Erinnerung werden
 * zusammengefuehrt, die alten Hauptschalter aelterer Oberflaechen gelten
 * fuer alle Erinnerungen.
 */
describe('UsersService.updatePreferences — notifications', () => {
  function setup(preferences: User['preferences']) {
    const stored = { id: 'u1', email: 'a@example.org', preferences } as User;
    const repo = {
      findOneOrFail: jest.fn().mockResolvedValue(stored),
      save: jest.fn().mockImplementation((u: User) => Promise.resolve(u)),
    };
    const service = new UsersService(
      repo as unknown as Repository<User>,
      {} as Repository<RefreshToken>,
      new ConfigService({}),
      {} as EmailService,
    );
    return { service, stored };
  }

  const base = (): User['preferences'] => ({
    theme: 'dark',
    locale: 'de',
    notifications: { email: true, push: true },
  });

  it('merges single reminder switches', async () => {
    const { service } = setup(base());
    await service.updatePreferences('u1', {
      notifications: { reminders: { weekBefore: false } },
    });
    const result = await service.updatePreferences('u1', {
      notifications: { reminders: { afterEvent: false, dayBefore: undefined } },
    });
    expect(result.notifications).toEqual({
      email: true,
      push: true,
      reminders: { weekBefore: false, afterEvent: false },
    });
    expect(result.theme).toBe('dark');
  });

  it('a legacy master switch applies to all reminders', async () => {
    const { service } = setup(base());
    const off = await service.updatePreferences('u1', {
      notifications: { email: false },
    });
    expect(off.notifications.reminders).toEqual({
      weekBefore: false,
      dayBefore: false,
      afterEvent: false,
      notBooked: false,
    });
    const on = await service.updatePreferences('u1', {
      notifications: { eventReminders: true, email: true },
    });
    expect(on.notifications.reminders?.weekBefore).toBe(true);
  });

  it('push alone leaves the reminders alone', async () => {
    const { service } = setup(base());
    const result = await service.updatePreferences('u1', {
      notifications: { push: false },
    });
    expect(result.notifications.reminders).toBeUndefined();
  });
});
