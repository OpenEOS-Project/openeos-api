import { AuthService } from './auth.service';
import { User } from '../../database/entities';

/** Only the collaborators consumeLoginMagicLink touches. */
function setup(user: Partial<User>) {
  const save = jest.fn((u: User) => Promise.resolve(u));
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
      save,
    },
  });
  return { service, save };
}

describe('consumeLoginMagicLink and a password set before verification', () => {
  it('drops the password when the link is the first proof of the address', async () => {
    const { service, save } = setup({
      emailVerifiedAt: null,
      emailVerificationToken: 'open',
      passwordHash: 'set-by-someone-else',
    });

    const user = await service.consumeLoginMagicLink('token');

    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user.passwordHash).toBeNull();
    expect(user.emailVerificationToken).toBeNull();
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ passwordHash: null }),
    );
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
