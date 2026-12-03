import { ContactService } from './contact.service';

interface TicketInput {
  organizationId: string | null;
  contactRequestId: string | null;
  source: string;
  customerEmail: string;
  title: string;
  buildPayload: (id: string) => {
    group: string;
    customer_id: string;
    tags: string;
    article: { type: string; sender: string; internal: boolean; body: string };
  };
}

describe('Contact form with Zammad', () => {
  function setup(enabled = true) {
    const repo = {
      create: jest.fn((v: unknown) => v),
      save: jest.fn((v: object) => Promise.resolve({ id: 'c1', ...v })),
      update: jest.fn(() => Promise.resolve({})),
    };
    const email = {
      sendAdminContactRequestNotification: jest.fn(() => Promise.resolve(true)),
    };
    const settings = {
      resolveNotificationTarget: jest.fn(() =>
        Promise.resolve('team@example.org'),
      ),
    };
    const delivery = {
      enabled,
      group: 'OpenEOS',
      formTag: 'openeos-formular',
      createTicket: jest.fn((_input: TicketInput) =>
        Promise.resolve({ id: 't1' }),
      ),
    };
    const service = new ContactService(
      repo as never,
      email as never,
      settings as never,
      undefined,
      delivery as never,
    );
    return { service, repo, email, delivery };
  }

  const dto = {
    type: 'demo' as const,
    name: 'Nina Beispiel',
    email: 'nina@example.org',
    organization: 'Musikverein',
    message: 'Wir möchten OpenEOS ausprobieren.',
    pageUrl: 'https://openeos.example/faq',
    locale: 'de',
    startedAt: Date.now() - 60_000,
  };

  it('creates a ticket (customer = sender, form tag) instead of an admin mail', async () => {
    const { service, email, delivery, repo } = setup();
    await expect(service.submit(dto as never)).resolves.toHaveProperty(
      'message',
    );

    expect(email.sendAdminContactRequestNotification).not.toHaveBeenCalled();
    const input = delivery.createTicket.mock.calls[0][0];
    expect(input).toMatchObject({
      organizationId: null,
      contactRequestId: 'c1',
      source: 'website',
      customerEmail: 'nina@example.org',
      title: 'Demo-Anfrage: Musikverein: Wir möchten OpenEOS ausprobieren.',
    });
    const payload = input.buildPayload('t1');
    expect(payload).toMatchObject({
      group: 'OpenEOS',
      customer_id: 'guess:nina@example.org',
      tags: 'openeos-formular',
      article: { type: 'web', sender: 'Customer', internal: false },
    });
    expect(payload.article.body).toContain(
      'Quelle: Website-Formular (Demo-Anfrage)',
    );
    expect(payload.article.body).toContain(
      'Seite: https://openeos.example/faq',
    );
    expect(payload.article.body).toContain('Referenz: t1');
    expect(repo.update).toHaveBeenCalledWith({ id: 'c1' }, expect.anything());
  });

  it('keeps the spam protection: honeypot and fill time create no ticket', async () => {
    const { service, delivery } = setup();
    await service.submit({ ...dto, website: 'spam' } as never);
    await service.submit({ ...dto, startedAt: Date.now() } as never);
    expect(delivery.createTicket).not.toHaveBeenCalled();
  });

  it('falls back to the admin mail if the ticket cannot even be stored', async () => {
    const { service, email, delivery } = setup();
    delivery.createTicket.mockRejectedValueOnce(new Error('db down'));
    await service.submit(dto as never);
    expect(email.sendAdminContactRequestNotification).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'nina@example.org' }),
    );
  });

  it('without Zammad: mail as before', async () => {
    const { service, email, delivery } = setup(false);
    await service.submit(dto as never);
    expect(delivery.createTicket).not.toHaveBeenCalled();
    expect(email.sendAdminContactRequestNotification).toHaveBeenCalled();
  });
});
