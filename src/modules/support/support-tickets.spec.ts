import { ForbiddenException, NotFoundException } from '@nestjs/common';

import {
  OrganizationRole,
  SupportAttachment,
  SupportOutbox,
  SupportTicket,
  SupportTicketRead,
} from '../../database/entities';
import { SupportDeliveryService } from './support-delivery.service';
import { SupportReadCache } from './support-read-cache';
import { SupportTicketsService } from './support-tickets.service';
import { FakeZammad, MemoryRepo } from './support.fake-spec';

const ORG_A = '00000000-0000-4000-8000-00000000000a';
const ORG_B = '00000000-0000-4000-8000-00000000000b';

const users = {
  adminA: {
    id: 'u-admin-a',
    email: 'admin-a@example.org',
    fullName: 'Ada Admin',
  },
  memberA: {
    id: 'u-member-a',
    email: 'member-a@example.org',
    fullName: 'Max Mitglied',
  },
  memberA2: {
    id: 'u-member-a2',
    email: 'member-a2@example.org',
    fullName: 'Mia Mitglied',
  },
  adminB: {
    id: 'u-admin-b',
    email: 'admin-b@example.org',
    fullName: 'Bea Fremd',
  },
};

const memberships = [
  {
    organizationId: ORG_A,
    userId: users.adminA.id,
    role: OrganizationRole.ADMIN,
  },
  {
    organizationId: ORG_A,
    userId: users.memberA.id,
    role: OrganizationRole.MEMBER,
  },
  {
    organizationId: ORG_A,
    userId: users.memberA2.id,
    role: OrganizationRole.MEMBER,
  },
  {
    organizationId: ORG_B,
    userId: users.adminB.id,
    role: OrganizationRole.ADMIN,
  },
];

const organizations = [
  {
    id: ORG_A,
    name: 'Musikverein A',
    operatingMode: 'cashless',
    country: 'DE',
    billingMode: 'per_event',
    prioritySupport: false,
  },
  {
    id: ORG_B,
    name: 'Sportverein B',
    operatingMode: 'full',
    country: 'AT',
    billingMode: 'per_event',
    prioritySupport: true,
  },
];

/** Redis stand-in for the cache's invalidation marks (shared by instances). */
class FakeRedis {
  values = new Map<string, string>();
  get(key: string) {
    return Promise.resolve(this.values.get(key) ?? null);
  }
  set(key: string, value: string) {
    this.values.set(key, value);
    return Promise.resolve('OK');
  }
}

interface Shared {
  zammad: FakeZammad;
  tickets: MemoryRepo<SupportTicket>;
  outbox: MemoryRepo<SupportOutbox>;
  messages: MemoryRepo<Record<string, unknown>>;
  attachments: MemoryRepo<SupportAttachment>;
  reads: MemoryRepo<SupportTicketRead>;
}

/**
 * One API instance. `from`: a second instance on the same database and
 * Zammad, with its own cache (`redis`: shared invalidation marks).
 */
function setup(options: { from?: Shared; redis?: FakeRedis } = {}) {
  const zammad = options.from?.zammad ?? new FakeZammad();
  const client = zammad.client();
  const cache = new SupportReadCache(options.redis as never);
  const allUsers = Object.values(users);

  const tickets = options.from?.tickets ?? new MemoryRepo<SupportTicket>();
  tickets.relations.user = (t) =>
    allUsers.find((u) => u.id === t.userId) ?? null;
  tickets.relations.organization = (t) =>
    organizations.find((o) => o.id === t.organizationId) ?? null;
  const outbox =
    options.from?.outbox ??
    new MemoryRepo<SupportOutbox>(() => ({
      status: 'pending',
      attempts: 0,
      uncertain: false,
      articleDone: false,
      firstAttemptAt: null,
      lockedUntil: null,
      lastError: null,
    }));
  outbox.relations.user = (r) =>
    allUsers.find((u) => u.id === r.userId) ?? null;
  const messages =
    options.from?.messages ?? new MemoryRepo<Record<string, unknown>>();
  const attachments =
    options.from?.attachments ?? new MemoryRepo<SupportAttachment>();
  const reads = options.from?.reads ?? new MemoryRepo<SupportTicketRead>();
  const orgRepo = {
    findOne: ({ where }: { where: { id: string } }) =>
      Promise.resolve(organizations.find((o) => o.id === where.id) ?? null),
  };

  const supportService = {
    checkMembership: (organizationId: string, userId: string) => {
      const membership = memberships.find(
        (m) => m.organizationId === organizationId && m.userId === userId,
      );
      if (!membership) return Promise.reject(new ForbiddenException());
      return Promise.resolve(membership);
    },
    isPrioritySupport: (org: { prioritySupport: boolean }) =>
      Promise.resolve(org.prioritySupport),
  };

  const dataSource = {
    transaction: async (cb: (manager: unknown) => Promise<unknown>) =>
      cb({
        getRepository: (entity: unknown) =>
          entity === SupportTicket
            ? tickets
            : entity === SupportAttachment
              ? attachments
              : outbox,
      }),
    query: (_sql: string, params: [Date, Date, number]) => {
      const [now, lockedUntil] = params;
      const due = outbox.rows.filter(
        (r) =>
          (r.status === 'pending' && r.nextAttemptAt <= now) ||
          (r.status === 'sending' && r.lockedUntil && r.lockedUntil < now),
      );
      for (const row of due) {
        row.status = 'sending';
        row.lockedUntil = lockedUntil;
      }
      return Promise.resolve([due.map((r) => ({ id: r.id })), due.length]);
    },
  };

  const email = {
    appUrl: 'https://app.example.org',
    sendSupportFallbackMail: jest.fn((_options: unknown) =>
      Promise.resolve(true),
    ),
    sendSupportTicketReplyEmail: jest.fn((_options: unknown) =>
      Promise.resolve(true),
    ),
  };
  const settings = {
    resolvePlatformAdminEmail: jest.fn(() =>
      Promise.resolve('team@example.org'),
    ),
  };
  const configService = { get: jest.fn(() => '') };
  const cronLock = {
    runExclusive: async (_: string, job: () => Promise<void>) => {
      await job();
      return true;
    },
  };

  const delivery = new SupportDeliveryService(
    dataSource as never,
    tickets as never,
    outbox as never,
    client,
    zammad.config,
    cache,
    email as never,
    settings as never,
    configService as never,
    cronLock as never,
    attachments as never,
  );
  const service = new SupportTicketsService(
    tickets as never,
    outbox as never,
    messages as never,
    orgRepo as never,
    supportService as never,
    delivery,
    client,
    zammad.config,
    cache,
    reads as never,
    email as never,
    cronLock as never,
  );
  return {
    zammad,
    service,
    delivery,
    tickets,
    outbox,
    messages,
    email,
    cache,
    attachments,
    reads,
  };
}

const minutesLater = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000);

describe('SupportTicketsService (Zammad)', () => {
  it('creates a ticket with meta context, group, customer and tag', async () => {
    const { zammad, service, tickets, email } = setup();
    const created = await service.create(
      ORG_A,
      users.memberA as never,
      {
        body: 'Der Drucker an der Theke druckt seit heute keine Bons mehr.',
        pageUrl: 'https://app.example.org/printers',
        appVersion: '1.9.0',
      },
      { userAgent: 'Mozilla/5.0 Test' },
    );

    expect(created.delivery).toBe('delivered');
    expect(created.number).toBe('30001');
    expect(created.status).toBe('new');

    const call = zammad.calls.find((c) => c.method === 'POST');
    expect(call?.path).toBe('/tickets');
    expect(call?.auth).toBe('Token token=secret-token');
    expect(call?.body).toMatchObject({
      title:
        'Musikverein A: Der Drucker an der Theke druckt seit heute keine Bons mehr.',
      group: 'OpenEOS',
      customer_id: 'guess:member-a@example.org',
      tags: 'openeos-chat',
      article: {
        content_type: 'text/plain',
        type: 'web',
        sender: 'Customer',
        internal: false,
      },
    });
    const body: string = call?.body.article.body;
    expect(body).toContain('\n\n-- Kontext --\nVerein: Musikverein A\n');
    expect(body).toContain(`Org-ID: ${ORG_A}`);
    expect(body).toContain('Rolle: Mitglied');
    expect(body).toContain('Priority-Support: nein');
    expect(body).toContain('Betriebsart (Vorgabe): Bargeldlos');
    expect(body).toContain('App-Version: 1.9.0');
    expect(body).toContain('Seite: https://app.example.org/printers');
    expect(body).toContain('Browser: Mozilla/5.0 Test');
    expect(body).toContain(`Referenz: ${created.id}`);

    // Confirmation and agent notifications come from Zammad, not OpenEOS.
    expect(email.sendSupportFallbackMail).not.toHaveBeenCalled();
    expect(tickets.rows[0]).toMatchObject({
      organizationId: ORG_A,
      userId: users.memberA.id,
      zammadTicketId: 1,
      deliveryStatus: 'delivered',
    });
  });

  describe('organization isolation and roles', () => {
    async function seed() {
      const ctx = setup();
      const a1 = await ctx.service.create(ORG_A, users.memberA as never, {
        body: 'Frage von Max',
      });
      const a2 = await ctx.service.create(ORG_A, users.memberA2 as never, {
        body: 'Frage von Mia',
      });
      const b1 = await ctx.service.create(ORG_B, users.adminB as never, {
        body: 'Frage aus B',
      });
      return { ...ctx, a1, a2, b1 };
    }

    it('admins see all tickets of their organization, members only their own', async () => {
      const { service, a1, a2, b1 } = await seed();

      const admin = await service.list(ORG_A, users.adminA as never);
      expect(admin.scope).toBe('organization');
      expect(admin.tickets.map((t) => t.id).sort()).toEqual(
        [a1.id, a2.id].sort(),
      );

      const member = await service.list(ORG_A, users.memberA as never);
      expect(member.scope).toBe('own');
      expect(member.tickets.map((t) => t.id)).toEqual([a1.id]);

      const other = await service.list(ORG_B, users.adminB as never);
      expect(other.tickets.map((t) => t.id)).toEqual([b1.id]);
    });

    it('never returns a ticket of another organization', async () => {
      const { service, a1 } = await seed();

      // Org B asks for org A's ticket through its own organization.
      await expect(
        service.detail(ORG_B, a1.id, users.adminB as never),
      ).rejects.toBeInstanceOf(NotFoundException);
      // …or through org A, where it is not a member.
      await expect(
        service.detail(ORG_A, a1.id, users.adminB as never),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.reply(ORG_B, a1.id, users.adminB as never, 'hallo'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('members cannot open a colleague’s ticket, admins can', async () => {
      const { service, a2 } = await seed();
      await expect(
        service.detail(ORG_A, a2.id, users.memberA as never),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.detail(ORG_A, a2.id, users.adminA as never),
      ).resolves.toMatchObject({ id: a2.id });
    });

    it('never proxies an attachment of another organization', async () => {
      const { service, zammad, a1, tickets } = await seed();
      const zammadId = tickets.rows.find(
        (t) => t.id === a1.id,
      )!.zammadTicketId!;
      const file = zammad.file('bild.png', 'image/png', Buffer.from('png'));
      const article = zammad.addArticle(zammadId, {
        sender: 'Agent',
        type: 'email',
        content_type: 'text/html',
        body: '<p>Anbei</p>',
        attachments: [file],
      });
      zammad.calls.length = 0;

      await expect(
        service.attachment(
          ORG_B,
          a1.id,
          article.id,
          file.id,
          users.adminB as never,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.attachment(
          ORG_A,
          a1.id,
          article.id,
          file.id,
          users.adminB as never,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(
        zammad.calls.some((c) => c.path.startsWith('/ticket_attachment')),
      ).toBe(false);

      const ok = await service.attachment(
        ORG_A,
        a1.id,
        article.id,
        file.id,
        users.memberA as never,
      );
      expect(ok.data.toString()).toBe('png');
      expect(ok.inline).toBe(true);
      expect(ok.contentType).toBe('image/png');
    });

    it('rejects attachment ids that belong to another ticket', async () => {
      const { service, zammad, a1, b1, tickets } = await seed();
      const zammadB = tickets.rows.find((t) => t.id === b1.id)!.zammadTicketId!;
      const file = zammad.file('b.png', 'image/png', Buffer.from('b'));
      const articleB = zammad.addArticle(zammadB, {
        sender: 'Agent',
        content_type: 'text/html',
        body: '<p>B</p>',
        attachments: [file],
      });
      // Org A's ticket, but article/attachment ids from org B's ticket.
      await expect(
        service.attachment(
          ORG_A,
          a1.id,
          articleB.id,
          file.id,
          users.adminA as never,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('history', () => {
    async function withConversation() {
      const ctx = setup();
      const ticket = await ctx.service.create(ORG_A, users.memberA as never, {
        body: 'Wie richte ich den Drucker ein?',
      });
      const zammadId = ctx.tickets.rows[0].zammadTicketId!;
      const image = ctx.zammad.file(
        'screenshot.png',
        'image/png',
        Buffer.from('img'),
        '<img001@zammad>',
      );
      const pdf = ctx.zammad.file(
        'anleitung.pdf',
        'application/pdf',
        Buffer.from('%PDF'),
      );
      const reply = ctx.zammad.addArticle(zammadId, {
        sender: 'Agent',
        type: 'email',
        from: 'Support Team <support@example.org>',
        content_type: 'text/html',
        body:
          '<p onclick="steal()">Hallo, <b>so geht es</b>:</p>' +
          '<script>alert(1)</script><style>p{color:red}</style>' +
          '<p><img src="cid:img001@zammad" alt="Schritt 1" style="width:10px"></p>' +
          '<img src="https://tracker.example.com/p.gif">' +
          '<a href="javascript:alert(1)">klick</a> <a href="https://docs.example.org">Doku</a>' +
          '<div data-signature="true"><p>--<br>Support Team</p></div>' +
          '<blockquote type="cite"><p>Alte Nachricht</p></blockquote>',
        attachments: [image, pdf],
      });
      const note = ctx.zammad.file(
        'intern.pdf',
        'application/pdf',
        Buffer.from('x'),
      );
      const internal = ctx.zammad.addArticle(zammadId, {
        sender: 'Agent',
        type: 'note',
        internal: true,
        content_type: 'text/html',
        body: '<p>INTERNE NOTIZ: nicht zeigen</p>',
        attachments: [note],
      });
      ctx.zammad.tickets.get(zammadId)!.state = 'pending reminder';
      return { ...ctx, ticket, zammadId, reply, internal, image, pdf, note };
    }

    it('hides internal notes and their attachments', async () => {
      const { service, ticket, internal, note } = await withConversation();
      const detail = await service.detail(
        ORG_A,
        ticket.id,
        users.memberA as never,
      );

      expect(detail.messages.map((m) => m.id)).not.toContain(
        String(internal.id),
      );
      expect(JSON.stringify(detail)).not.toContain('INTERNE NOTIZ');
      await expect(
        service.attachment(
          ORG_A,
          ticket.id,
          internal.id,
          note.id,
          users.adminA as never,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('sanitizes HTML, drops signature and quotes, maps inline images', async () => {
      const { service, ticket, reply, image, pdf } = await withConversation();
      const detail = await service.detail(
        ORG_A,
        ticket.id,
        users.memberA as never,
      );
      const message = detail.messages.find((m) => m.id === String(reply.id))!;

      expect(message.author).toBe('support');
      expect(message.authorName).toBeNull();
      expect(message.html).toContain('<b>so geht es</b>');
      expect(message.html).not.toMatch(/script|onclick|style|alert|steal/i);
      expect(message.html).not.toContain('tracker.example.com');
      expect(message.html).not.toContain('javascript:');
      expect(message.html).toContain(
        '<a href="https://docs.example.org" target="_blank" rel="noopener noreferrer nofollow">Doku</a>',
      );
      expect(message.html).not.toContain('Support Team');
      expect(message.html).not.toContain('Alte Nachricht');
      expect(message.html).toContain(
        `<img data-attachment-id="${image.id}" alt="Schritt 1" />`,
      );
      // Inline image is in the text, the PDF is listed as attachment.
      expect(message.attachments.map((a) => a.id)).toEqual([pdf.id]);
    });

    it('shows the user’s own message without the context block and maps the state', async () => {
      const { service, ticket } = await withConversation();
      const detail = await service.detail(
        ORG_A,
        ticket.id,
        users.memberA as never,
      );
      const first = detail.messages[0];
      expect(first.author).toBe('customer');
      expect(first.html).toBe('<p>Wie richte ich den Drucker ein?</p>');
      expect(detail.status).toBe('pending');
      expect(detail.active).toBe(true);
    });

    it('serves non-image attachments as download only', async () => {
      const { service, ticket, reply, pdf } = await withConversation();
      const file = await service.attachment(
        ORG_A,
        ticket.id,
        reply.id,
        pdf.id,
        users.memberA as never,
      );
      expect(file.inline).toBe(false);
      expect(file.contentType).toBe('application/octet-stream');
    });

    it('a reply adds a customer article and reopens the ticket', async () => {
      const { service, zammad, ticket, zammadId, cache } =
        await withConversation();
      zammad.tickets.get(zammadId)!.state = 'closed';
      await cache.invalidateTicket(zammadId);

      const detail = await service.reply(
        ORG_A,
        ticket.id,
        users.memberA as never,
        'Danke, klappt!',
      );

      const posted = zammad.calls.find((c) => c.path === '/ticket_articles');
      // In Zammad every app reply is the ticket's customer: name and role first.
      expect(posted?.body).toEqual({
        ticket_id: zammadId,
        body: 'Max Mitglied (Mitglied) schreibt:\n\nDanke, klappt!',
        content_type: 'text/plain',
        type: 'web',
        sender: 'Customer',
        internal: false,
      });
      const put = zammad.calls.find((c) => c.method === 'PUT');
      expect(put).toMatchObject({
        path: `/tickets/${zammadId}`,
        body: { state: 'open' },
      });
      expect(detail.status).toBe('open');
      expect(detail.messages.at(-1)?.html).toBe('<p>Danke, klappt!</p>');
    });

    it('attributes app replies to the OpenEOS user who wrote them', async () => {
      const { service, ticket } = await withConversation();
      await service.reply(
        ORG_A,
        ticket.id,
        users.adminA as never,
        'Ich übernehme',
      );

      const asAdmin = await service.detail(
        ORG_A,
        ticket.id,
        users.adminA as never,
      );
      const customer = asAdmin.messages.filter((m) => m.author === 'customer');
      expect(customer.map((m) => [m.authorName, m.own])).toEqual([
        ['Max Mitglied', false],
        ['Ada Admin', true],
      ]);
      const asMember = await service.detail(
        ORG_A,
        ticket.id,
        users.memberA as never,
      );
      expect(
        asMember.messages
          .filter((m) => m.author === 'customer')
          .map((m) => m.own),
      ).toEqual([true, false]);
    });

    it('never exposes the API token', async () => {
      const { service, ticket } = await withConversation();
      const list = await service.list(ORG_A, users.adminA as never);
      const detail = await service.detail(
        ORG_A,
        ticket.id,
        users.adminA as never,
      );
      expect(JSON.stringify([list, detail])).not.toContain('secret-token');
    });

    it('sorts open tickets first', async () => {
      const ctx = setup();
      const closed = await ctx.service.create(ORG_A, users.adminA as never, {
        body: 'Alt',
      });
      const open = await ctx.service.create(ORG_A, users.adminA as never, {
        body: 'Neu',
      });
      const zClosed = ctx.tickets.rows.find(
        (t) => t.id === closed.id,
      )!.zammadTicketId!;
      ctx.zammad.tickets.get(zClosed)!.state = 'closed';
      ctx.zammad.tickets.get(zClosed)!.updated_at = new Date(
        Date.now() + 60_000,
      ).toISOString();

      const list = await ctx.service.list(ORG_A, users.adminA as never);
      expect(list.tickets.map((t) => [t.id, t.active])).toEqual([
        [open.id, true],
        [closed.id, false],
      ]);
    });
  });

  describe('outage and retries', () => {
    it('buffers a new request while Zammad is down and delivers it later', async () => {
      const { service, zammad, delivery, outbox } = setup();
      zammad.outage = true;

      const created = await service.create(ORG_A, users.memberA as never, {
        body: 'Hilfe, alles kaputt',
      });
      expect(created.delivery).toBe('pending');
      expect(created.active).toBe(true);
      expect(outbox.rows[0]).toMatchObject({ status: 'pending', attempts: 1 });

      const detail = await service.detail(
        ORG_A,
        created.id,
        users.memberA as never,
      );
      expect(detail.messages).toEqual([
        expect.objectContaining({
          author: 'customer',
          delivery: 'pending',
          html: '<p>Hilfe, alles kaputt</p>',
        }),
      ]);

      // Not yet due.
      zammad.outage = false;
      expect(await delivery.runDue(new Date())).toBe(0);
      expect(await delivery.runDue(minutesLater(2))).toBe(1);

      expect(zammad.tickets.size).toBe(1);
      expect(outbox.rows).toHaveLength(0);
      const after = await service.detail(
        ORG_A,
        created.id,
        users.memberA as never,
      );
      expect(after.delivery).toBe('delivered');
      expect(after.number).toBe('30001');
    });

    it('does not create a duplicate ticket after an uncertain failure', async () => {
      const { service, zammad, delivery, tickets } = setup();
      zammad.dropResponses = 1; // created in Zammad, answer lost

      const created = await service.create(ORG_A, users.memberA as never, {
        body: 'Doppelt?',
      });
      expect(created.delivery).toBe('pending');
      expect(zammad.tickets.size).toBe(1);

      await delivery.runDue(minutesLater(2));
      expect(zammad.tickets.size).toBe(1);
      expect(tickets.rows[0]).toMatchObject({
        zammadTicketId: 1,
        deliveryStatus: 'delivered',
      });
    });

    it('does not post a reply twice after an uncertain failure', async () => {
      const { service, zammad, delivery } = setup();
      const created = await service.create(ORG_A, users.memberA as never, {
        body: 'Frage',
      });
      zammad.dropResponses = 1;

      await service.reply(
        ORG_A,
        created.id,
        users.memberA as never,
        'Nachtrag',
      );
      await delivery.runDue(minutesLater(2));

      const bodies = zammad.articles.get(1)!.map((a) => a.body);
      expect(
        bodies.filter(
          (b) => b === 'Max Mitglied (Mitglied) schreibt:\n\nNachtrag',
        ),
      ).toHaveLength(1);
      expect(zammad.tickets.get(1)!.state).toBe('open');
    });

    it('holds a reply until its ticket is in Zammad', async () => {
      const { service, zammad, delivery, outbox } = setup();
      zammad.outage = true;
      const created = await service.create(ORG_A, users.memberA as never, {
        body: 'Erst',
      });
      const detail = await service.reply(
        ORG_A,
        created.id,
        users.memberA as never,
        'Dann',
      );
      expect(detail.messages.map((m) => [m.html, m.delivery])).toEqual([
        ['<p>Erst</p>', 'pending'],
        ['<p>Dann</p>', 'pending'],
      ]);

      zammad.outage = false;
      await delivery.runDue(minutesLater(3));
      await delivery.runDue(minutesLater(5));
      expect(outbox.rows.map((r) => [r.kind, r.status])).toEqual([
        ['reply', 'done'],
      ]);
      expect(outbox.rows[0].payload).toEqual({});
      expect(zammad.articles.get(1)!.map((a) => a.body.split('\n')[0])).toEqual(
        ['Erst', 'Max Mitglied (Mitglied) schreibt:'],
      );
    });

    it('falls back to a mail (Reply-To customer) after 48 hours', async () => {
      const { service, zammad, delivery, email, outbox } = setup();
      zammad.outage = true;
      const created = await service.create(ORG_A, users.memberA as never, {
        body: 'Geht nicht durch',
      });

      await delivery.runDue(minutesLater(49 * 60));

      const [mail] = email.sendSupportFallbackMail.mock.calls[0] as unknown as [
        { to: string; replyTo: string; subject: string; text: string },
      ];
      expect(mail).toMatchObject({
        to: 'team@example.org',
        replyTo: 'member-a@example.org',
        subject: created.title,
      });
      expect(mail.text).toContain('Geht nicht durch\n\n-- Kontext --');
      expect(outbox.rows[0].status).toBe('mailed');
      const detail = await service.detail(
        ORG_A,
        created.id,
        users.memberA as never,
      );
      expect(detail.delivery).toBe('mailed');
      expect(detail.messages[0].delivery).toBe('mailed');
    });
  });

  describe('several API instances', () => {
    it('a stale cache on another instance never resets a reopened ticket', async () => {
      const a = setup();
      const created = await a.service.create(ORG_A, users.memberA as never, {
        body: 'Frage',
      });
      const zammadId = a.tickets.rows[0].zammadTicketId!;
      a.zammad.tickets.get(zammadId)!.state = 'closed';
      a.zammad.tickets.get(zammadId)!.updated_at = new Date(
        Date.now() + 1000,
      ).toISOString();

      // Instance B reads (and caches) the closed state.
      const b = setup({ from: a });
      expect(
        (await b.service.list(ORG_A, users.memberA as never)).tickets[0].status,
      ).toBe('closed');

      // The reply goes through instance A and reopens the ticket.
      await new Promise((r) => setTimeout(r, 5));
      await a.service.reply(
        ORG_A,
        created.id,
        users.memberA as never,
        'Doch noch was',
      );
      expect(a.tickets.rows[0].state).toBe('open');

      // B still holds "closed" in its cache — but must not write it back.
      const list = await b.service.list(ORG_A, users.memberA as never);
      expect(list.tickets[0].status).toBe('open');
      expect(a.tickets.rows[0].state).toBe('open');
    });

    it('a write on one instance invalidates the cache of the others (Redis)', async () => {
      const redis = new FakeRedis();
      const a = setup({ redis });
      const created = await a.service.create(ORG_A, users.memberA as never, {
        body: 'Frage',
      });
      const b = setup({ from: a, redis });
      await b.service.detail(ORG_A, created.id, users.memberA as never);

      await new Promise((r) => setTimeout(r, 5));
      await a.service.reply(
        ORG_A,
        created.id,
        users.memberA as never,
        'Nachtrag',
      );
      // B's cached history (15 s) is ignored: the reply shows up at once.
      const detail = await b.service.detail(
        ORG_A,
        created.id,
        users.memberA as never,
      );
      expect(detail.messages.map((m) => m.html)).toEqual([
        '<p>Frage</p>',
        '<p>Nachtrag</p>',
      ]);
    });
  });

  describe('attachments from the app', () => {
    const png = Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      Buffer.from('image'),
    ]);

    it('sends files with a new request and a reply, then drops them', async () => {
      const { service, zammad, tickets, attachments } = setup();
      const created = await service.create(
        ORG_A,
        users.memberA as never,
        { body: 'Siehe Bild' },
        {},
        [
          {
            filename: 'kasse.png',
            contentType: 'image/png',
            size: png.length,
            data: png,
          },
        ],
      );
      const zammadId = tickets.rows[0].zammadTicketId!;
      const create = zammad.calls.find((c) => c.path === '/tickets');
      expect(create?.body?.article?.attachments).toEqual([
        {
          filename: 'kasse.png',
          data: png.toString('base64'),
          'mime-type': 'image/png',
        },
      ]);
      expect(create?.body?.article?.body).toContain('Anhänge: kasse.png');
      expect(attachments.rows).toHaveLength(0);

      const detail = await service.reply(
        ORG_A,
        created.id,
        users.memberA as never,
        'Und das Protokoll',
        [
          {
            filename: 'log.txt',
            contentType: 'text/plain',
            size: 3,
            data: Buffer.from('abc'),
          },
        ],
      );
      const article = zammad.calls.find((c) => c.path === '/ticket_articles');
      expect(article?.body?.attachments).toEqual([
        {
          filename: 'log.txt',
          data: Buffer.from('abc').toString('base64'),
          'mime-type': 'text/plain',
        },
      ]);
      expect(attachments.rows).toHaveLength(0);
      // The app lists them with the messages (served via the proxy).
      expect(
        detail.messages.map((m) => m.attachments.map((a) => a.filename)),
      ).toEqual([['kasse.png'], ['log.txt']]);
      expect(zammad.articles.get(zammadId)).toHaveLength(2);
    });

    it('keeps files while Zammad is down and delivers them later', async () => {
      const { service, zammad, delivery, attachments } = setup();
      zammad.outage = true;
      await service.create(
        ORG_A,
        users.memberA as never,
        { body: 'Mit Anhang' },
        {},
        [
          {
            filename: 'a.pdf',
            contentType: 'application/pdf',
            size: 5,
            data: Buffer.from('%PDF-'),
          },
        ],
      );
      expect(attachments.rows).toHaveLength(1);
      zammad.outage = false;
      await delivery.runDue(minutesLater(2));
      expect(
        zammad.articles.get(1)![0].attachments.map((a) => a.filename),
      ).toEqual(['a.pdf']);
      expect(attachments.rows).toHaveLength(0);
    });

    it('a fallback mail carries the files', async () => {
      const { service, zammad, delivery, email, attachments } = setup();
      zammad.outage = true;
      await service.create(
        ORG_A,
        users.memberA as never,
        { body: 'Mit Anhang' },
        {},
        [
          {
            filename: 'a.pdf',
            contentType: 'application/pdf',
            size: 5,
            data: Buffer.from('%PDF-'),
          },
        ],
      );
      await delivery.runDue(minutesLater(49 * 60));
      const [mail] = email.sendSupportFallbackMail.mock.calls[0] as unknown as [
        { attachments: { filename: string }[] },
      ];
      expect(mail.attachments.map((a) => a.filename)).toEqual(['a.pdf']);
      expect(attachments.rows).toHaveLength(0);
    });
  });

  describe('replies from the support team', () => {
    async function withAgentReply(
      options: { internal?: boolean; sender?: string; age?: number } = {},
    ) {
      const ctx = setup();
      const ticket = await ctx.service.create(ORG_A, users.memberA as never, {
        body: 'Wie geht das?',
      });
      const zammadId = ctx.tickets.rows[0].zammadTicketId!;
      const article = ctx.zammad.addArticle(zammadId, {
        sender: options.sender ?? 'Agent',
        type: 'note',
        internal: options.internal ?? false,
        content_type: 'text/html',
        body: '<p>So geht es: <b>Einstellungen</b> &amp; fertig.</p>',
        created_at: new Date(Date.now() - (options.age ?? 0)).toISOString(),
      });
      return { ...ctx, ticket, zammadId, article };
    }

    const hook = (zammadId: number, article: { id: number }, extra = {}) => ({
      ticket: { id: zammadId, group: 'OpenEOS' },
      article: {
        id: article.id,
        ticket_id: zammadId,
        sender: 'Agent',
        internal: false,
        ...extra,
      },
    });

    it('webhook: one mail to the creator per article, even if sent twice', async () => {
      const { service, email, zammadId, article, ticket } =
        await withAgentReply();
      await expect(
        service.handleWebhook(hook(zammadId, article)),
      ).resolves.toEqual({ handled: true });
      await service.handleWebhook(hook(zammadId, article));
      await service.pollOnce();

      expect(email.sendSupportTicketReplyEmail).toHaveBeenCalledTimes(1);
      expect(email.sendSupportTicketReplyEmail.mock.calls[0][0]).toEqual({
        to: 'member-a@example.org',
        locale: 'de',
        recipientName: 'Max Mitglied',
        ticketTitle: ticket.title,
        ticketNumber: ticket.number,
        preview: 'So geht es: Einstellungen & fertig.',
        url: `https://app.example.org/support/${ticket.id}`,
      });
    });

    it('webhook ignores internal notes, customer articles, other groups and unknown tickets', async () => {
      const { service, email, zammadId, article } = await withAgentReply();
      const results = await Promise.all([
        service.handleWebhook(hook(zammadId, article, { internal: true })),
        service.handleWebhook(hook(zammadId, article, { sender: 'Customer' })),
        service.handleWebhook({
          ...hook(zammadId, article),
          ticket: { id: zammadId, group: 'Vertrieb' },
        }),
        service.handleWebhook(hook(9999, article)),
        service.handleWebhook({} as never),
      ]);
      expect(results.map((r) => r.handled)).toEqual([
        false,
        false,
        false,
        false,
        false,
      ]);
      expect(email.sendSupportTicketReplyEmail).not.toHaveBeenCalled();
    });

    it('without webhook the poll finds the reply and mails once', async () => {
      const { service, email } = await withAgentReply();
      await service.pollOnce();
      await service.pollOnce();
      expect(email.sendSupportTicketReplyEmail).toHaveBeenCalledTimes(1);
    });

    it('no mail for internal notes or for replies older than a day', async () => {
      const internal = await withAgentReply({ internal: true });
      await internal.service.pollOnce();
      expect(internal.email.sendSupportTicketReplyEmail).not.toHaveBeenCalled();

      const old = await withAgentReply({ age: 25 * 60 * 60 * 1000 });
      await old.service.pollOnce();
      expect(old.email.sendSupportTicketReplyEmail).not.toHaveBeenCalled();
      // …but it is remembered: no mail later either.
      expect(old.tickets.rows[0].notifiedArticleId).toBe(old.article.id);
    });

    it('no mail when the creator has the conversation open', async () => {
      const { service, email, ticket } = await withAgentReply();
      await service.detail(ORG_A, ticket.id, users.memberA as never);
      await service.pollOnce();
      expect(email.sendSupportTicketReplyEmail).not.toHaveBeenCalled();
    });

    it('unread badge: creator sees it until opening, colleagues never by default', async () => {
      const { service, ticket } = await withAgentReply();
      await service.pollOnce();

      expect(await service.unreadCount(ORG_A, users.memberA as never)).toEqual({
        count: 1,
        ticketIds: [ticket.id],
      });
      const list = await service.list(ORG_A, users.memberA as never);
      expect(list.tickets[0]).toMatchObject({ unread: true, answered: true });
      expect(
        (await service.unreadCount(ORG_A, users.adminA as never)).count,
      ).toBe(0);

      const detail = await service.detail(
        ORG_A,
        ticket.id,
        users.memberA as never,
      );
      expect(detail.unread).toBe(false);
      expect(
        (await service.unreadCount(ORG_A, users.memberA as never)).count,
      ).toBe(0);
    });

    it('"answered" while the support team wrote last; activity = newest public article', async () => {
      const { service, zammad, zammadId, ticket, article } =
        await withAgentReply();
      let list = await service.list(ORG_A, users.memberA as never);
      expect(list.tickets[0]).toMatchObject({ status: 'new', answered: true });
      expect(new Date(list.tickets[0].lastActivityAt).toISOString()).toBe(
        article.created_at,
      );

      // An internal note later does not count as activity.
      zammad.addArticle(zammadId, {
        sender: 'Agent',
        type: 'note',
        internal: true,
        body: 'intern',
        created_at: new Date(Date.now() + 60_000).toISOString(),
      });
      list = await service.list(ORG_A, users.memberA as never);
      expect(new Date(list.tickets[0].lastActivityAt).toISOString()).toBe(
        article.created_at,
      );

      await service.reply(ORG_A, ticket.id, users.memberA as never, 'Danke');
      list = await service.list(ORG_A, users.memberA as never);
      expect(list.tickets[0]).toMatchObject({
        status: 'open',
        answered: false,
      });
    });

    it('app replies show without the author line the support team sees', async () => {
      const { service, ticket } = await withAgentReply();
      const detail = await service.reply(
        ORG_A,
        ticket.id,
        users.adminA as never,
        'Ich übernehme',
      );
      const last = detail.messages.at(-1)!;
      expect(last.html).toBe('<p>Ich übernehme</p>');
      expect(last.authorName).toBe('Ada Admin');
    });
  });
});
