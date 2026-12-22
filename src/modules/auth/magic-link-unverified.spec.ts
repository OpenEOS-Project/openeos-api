import { AuthService } from './auth.service';
import { User } from '../../database/entities';

/** Only the collaborators consumeLoginMagicLink touches. */
function setup(user: Partial<User>, affected = 1) {
  const update = jest.fn(() => Promise.resolve({ affected }));
  const service = Object.create(AuthService.prototype) as AuthService;
  Object.assign(service, {
    logger: { log: () => undefined },
    loginMagicLinkRepository: {
      findOne: () =>
        Promise.resolve({
          id: 'link-1',
          userId: 'user-1',
          usedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
        }),
      update: () => Promise.resolve({ affected: 1 }),
    },
    userRepository: {
      findOne: () =>
        Promise.resolve({ id: 'user-1', isActive: true, ...user } as User),
      update,
    },
  });
  return { service, update };
}

describe('consumeLoginMagicLink and a password set before verification', () => {
  it('drops the password when the link is the first proof of the address', async () => {
    const { service, update } = setup({
      emailVerifiedAt: null,
      emailVerificationToken: 'open',
      passwordHash: 'set-by-someone-else',
    });

    const user = await service.consumeLoginMagicLink('token');

    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user.passwordHash).toBeNull();
    expect(user.emailVerificationToken).toBeNull();
    // Die Oberflaeche bittet danach um ein neues Passwort.
    expect(user.passwordDroppedAt).toBeInstanceOf(Date);
    expect(update).toHaveBeenCalledWith(
      { id: 'user-1' },
      expect.objectContaining({ passwordHash: null }),
    );
  });

  it('asks nobody for a new password who never had one', async () => {
    const { service } = setup({ emailVerifiedAt: null, passwordHash: null });
    const user = await service.consumeLoginMagicLink('token');
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user.passwordDroppedAt).toBeUndefined();
  });

  it('refuses the link when the account was deleted in the meantime', async () => {
    const { service } = setup({ emailVerifiedAt: null }, 0);
    await expect(service.consumeLoginMagicLink('token')).rejects.toMatchObject({
      status: 401,
    });
  });

  it('keeps the password of an already verified account', async () => {
    const verifiedAt = new Date('2026-01-01');
    const { service } = setup({
      emailVerifiedAt: verifiedAt,
      passwordHash: 'own',
    });

    const user = await service.consumeLoginMagicLink('token');

    expect(user.passwordHash).toBe('own');
    expect(user.emailVerifiedAt).toBe(verifiedAt);
  });
});
