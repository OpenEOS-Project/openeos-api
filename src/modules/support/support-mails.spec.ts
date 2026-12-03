import { ConflictException } from '@nestjs/common';

import { SupportAdminController } from './support-admin.controller';

/** With Zammad, OpenEOS sends no support mails of its own (Zammad does). */
describe('support mails with Zammad', () => {
  it('blocks replies in the legacy chat (they would mail the member)', async () => {
    const postAdminMessage = jest.fn();
    const controller = new SupportAdminController(
      { postAdminMessage } as never,
      { enabled: true } as never,
      {} as never,
    );
    await expect(
      controller.sendMessage('00000000-0000-4000-8000-000000000001', {
        body: 'Hallo',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(postAdminMessage).not.toHaveBeenCalled();
  });

  it('keeps the legacy chat reply without Zammad', async () => {
    const postAdminMessage = jest.fn(() => Promise.resolve({ id: 'm1' }));
    const controller = new SupportAdminController(
      { postAdminMessage } as never,
      { enabled: false } as never,
      {} as never,
    );
    await expect(
      controller.sendMessage('00000000-0000-4000-8000-000000000001', {
        body: 'Hallo',
      }),
    ).resolves.toEqual({ data: { id: 'm1' } });
  });
});
