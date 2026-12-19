import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import { randomUUID } from 'crypto';
import * as path from 'path';
import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import {
  OrganizationRole,
  SupportAttachment,
  SupportMessage,
  SupportOutbox,
  SupportTicket,
  SupportTicketRead,
  Organization,
  User,
} from '../../database/entities';
import { loadRetentionConfig } from '../retention/retention.config';
import { SupportMessagesJob } from '../retention/jobs/support-messages.job';
import type { RetentionRunContext } from '../retention/retention.types';
import { rowsOf } from '../tse/tse-sql.util';
import { SupportDeliveryService } from './support-delivery.service';
import { SupportReadCache } from './support-read-cache';
import { SupportTicketsService } from './support-tickets.service';
import { FakeZammad } from './support.fake-spec';

/**
 * Support tickets against a real Postgres: the conditional updates that
 * keep several API instances from overwriting each other, the read marks
 * (upsert), files in `support_attachments` and their cleanup. Only with a
 * throwaway database, e.g.
 *
 *   TEST_SUPPORT_DATABASE_URL=postgres://openeos:openeos@127.0.0.1:55471/openeos_zf_test pnpm test support.db
 *
 * The name must end in `_test` or `_scratch`. In CI the spec shares the
 * throwaway database of the retention specs (it cleans up after itself).
 */
const TEST_DB =
  process.env.TEST_SUPPORT_DATABASE_URL ??
  process.env.TEST_RETENTION_DATABASE_URL;
const describeWithDb = TEST_DB ? describe : describe.skip;

type Row = Record<string, unknown>;

describeWithDb('Support tickets against Postgres', () => {
  let ds: DataSource;
  let orgId: string;
  let member: User;
  let admin: User;
  const mails: unknown[] = [];

  const sql = async (text: string, params: unknown[] = []): Promise<Row[]> =>
    rowsOf<Row>(await ds.query(text, params));

  /** A fake Zammad whose ticket ids do not clash with earlier cases. */
  let nextBase = 50_000 + Math.floor(Math.random() * 10_000) * 10;
  function freshZammad(): FakeZammad {
    const zammad = new FakeZammad();
    (zammad as unknown as { nextTicket: number }).nextTicket = nextBase;
    nextBase += 10;
    return zammad;
  }
  async function zammadIdOf(ticketId: string): Promise<number> {
    const [row] = await sql(
      `SELECT zammad_ticket_id FROM support_tickets WHERE id = $1`,
      [ticketId],
    );
    return Number(row.zammad_ticket_id);
  }

  function instance(zammad: FakeZammad) {
    const cache = new SupportReadCache();
    const cronLock = {
      runExclusive: async (_: string, job: () => Promise<void>) => {
        await job();
        return true;
      },
    };
    const email = {
      appUrl: 'https://app.example.test',
      sendSupportFallbackMail: () => Promise.resolve(true),
      sendSupportTicketReplyEmail: (o: unknown) => {
        mails.push(o);
        return Promise.resolve(true);
      },
    };
    const delivery = new SupportDeliveryService(
      ds,
      ds.getRepository(SupportTicket),
      ds.getRepository(SupportOutbox),
      zammad.client(),
      zammad.config,
      cache,
      email as never,
      {
        resolvePlatformAdminEmail: () => Promise.resolve('t@example.test'),
      } as never,
      { get: () => '' } as never,
      cronLock as never,
      ds.getRepository(SupportAttachment),
    );
    const supportService = {
      checkMembership: (_o: string, userId: string) =>
        Promise.resolve({
          role:
            userId === admin.id
              ? OrganizationRole.ADMIN
              : OrganizationRole.MEMBER,
        }),
      isPrioritySupport: () => Promise.resolve(false),
    };
    const service = new SupportTicketsService(
      ds.getRepository(SupportTicket),
      ds.getRepository(SupportOutbox),
      ds.getRepository(SupportMessage),
      ds.getRepository(Organization),
      supportService as never,
      delivery,
      zammad.client(),
      zammad.config,
      cache,
      ds.getRepository(SupportTicketRead),
      email as never,
      cronLock as never,
    );
    return { service, delivery };
  }

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const name = new URL(TEST_DB!).pathname.replace(/^\//, '');
    if (!/_(test|scratch)$/.test(name))
      throw new Error(`Database "${name}" does not end in _test/_scratch`);
    ds = new DataSource({
      invalidWhereValuesBehavior: INVALID_WHERE_VALUES_BEHAVIOR,
      type: 'postgres',
      url: TEST_DB,
      entities: [path.join(__dirname, '../../database/entities/*.entity.ts')],
      migrations: [path.join(__dirname, '../../database/migrations/*.ts')],
      migrationsRun: true,
      logging: false,
    });
    await ds.initialize();

    orgId = randomUUID();
    await sql(
      `INSERT INTO organizations (id, name, slug, support_pin, settings, billing_email)
       VALUES ($1, 'TSV Support', $2, '123456', $3, 'kasse@verein.example')`,
      [
        orgId,
        `tsv-${orgId}`,
        JSON.stringify({
          currency: 'EUR',
          timezone: 'Europe/Berlin',
          locale: 'de',
        }),
      ],
    );
    const users: User[] = [];
    for (const first of ['Mia', 'Ada']) {
      const id = randomUUID();
      await sql(
        `INSERT INTO users (id, email, first_name, last_name, password_hash)
         VALUES ($1, $2, $3, 'Muster', 'hash')`,
        [id, `${first.toLowerCase()}-${id}@example.test`, first],
      );
      users.push((await ds.getRepository(User).findOneBy({ id }))!);
    }
    [member, admin] = users;
  }, 120_000);

  afterAll(async () => {
    if (ds?.isInitialized) {
      await sql(`DELETE FROM organizations WHERE id = $1`, [orgId]);
      await sql(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [
        [member.id, admin.id],
      ]);
      await ds.destroy();
    }
  });

  it('stores files apart, sends them to Zammad and deletes them', async () => {
    const zammad = freshZammad();
    const { service } = instance(zammad);
    zammad.outage = true;
    const created = await service.create(
      orgId,
      member,
      { body: 'Mit Anhang' },
      {},
      [
        {
          filename: 'kasse.pdf',
          contentType: 'application/pdf',
          size: 8,
          data: Buffer.from('%PDF-1.7'),
        },
      ],
    );
    const stored = await sql(
      `SELECT a.filename, a.size, a.data FROM support_attachments a
         JOIN support_outbox o ON o.id = a.outbox_id WHERE o.ticket_id = $1`,
      [created.id],
    );
    expect(stored).toHaveLength(1);
    expect(Buffer.from(stored[0].data as Buffer).toString()).toBe('%PDF-1.7');
    const [outbox] = await sql(
      `SELECT payload::text AS payload FROM support_outbox WHERE ticket_id = $1`,
      [created.id],
    );
    expect(outbox.payload).not.toContain('PDF');

    zammad.outage = false;
    const { delivery } = instance(zammad);
    await delivery.runDue(new Date(Date.now() + 5 * 60_000));
    expect(
      zammad.articles.get(await zammadIdOf(created.id))![0].attachments[0]
        .filename,
    ).toBe('kasse.pdf');
    expect(
      await sql(
        `SELECT 1 FROM support_attachments a JOIN support_outbox o ON o.id = a.outbox_id WHERE o.ticket_id = $1`,
        [created.id],
      ),
    ).toHaveLength(0);
  });

  it('an older read from another instance does not overwrite a newer state', async () => {
    const zammad = freshZammad();
    const a = instance(zammad);
    const b = instance(zammad);
    const created = await a.service.create(orgId, member, { body: 'Frage' });
    const zammadId = await zammadIdOf(created.id);
    zammad.tickets.get(zammadId)!.state = 'closed';
    zammad.tickets.get(zammadId)!.updated_at = new Date(
      Date.now() + 1000,
    ).toISOString();
    const listed = await b.service.list(orgId, member);
    expect(listed.tickets.find((t) => t.id === created.id)!.status).toBe(
      'closed',
    );

    await new Promise((r) => setTimeout(r, 5));
    await a.service.reply(orgId, created.id, member, 'Nochmal');
    const again = await b.service.list(orgId, member);
    expect(again.tickets.find((t) => t.id === created.id)!.status).toBe('open');
    const [row] = await sql(`SELECT state FROM support_tickets WHERE id = $1`, [
      created.id,
    ]);
    expect(row.state).toBe('open');
  });

  it('read marks, unread count and one mail per support reply', async () => {
    const zammad = freshZammad();
    const { service } = instance(zammad);
    const created = await service.create(orgId, member, { body: 'Hilfe' });
    const zammadId = await zammadIdOf(created.id);
    const article = zammad.addArticle(zammadId, {
      sender: 'Agent',
      type: 'note',
      body: 'Antwort',
    });
    mails.length = 0;
    const hook = {
      ticket: { id: zammadId, group: 'OpenEOS' },
      article: { id: article.id, sender: 'Agent', internal: false },
    };
    await Promise.all([
      service.handleWebhook(hook),
      service.handleWebhook(hook),
      service.pollOnce(),
    ]);
    expect(mails).toHaveLength(1);

    expect((await service.unreadCount(orgId, member)).count).toBe(1);
    expect((await service.unreadCount(orgId, admin)).count).toBe(0);
    await service.detail(orgId, created.id, member);
    await service.detail(orgId, created.id, member);
    expect((await service.unreadCount(orgId, member)).count).toBe(0);
    const reads = await sql(
      `SELECT last_seen_article_id FROM support_ticket_reads WHERE ticket_id = $1`,
      [created.id],
    );
    expect(reads).toEqual([{ last_seen_article_id: article.id }]);
  });

  it('the retention run removes leftover files after 30 days', async () => {
    const zammad = freshZammad();
    const { service } = instance(zammad);
    zammad.outage = true;
    const created = await service.create(orgId, member, { body: 'Rest' }, {}, [
      {
        filename: 'a.txt',
        contentType: 'text/plain',
        size: 1,
        data: Buffer.from('a'),
      },
    ]);
    // Gave up and failed long ago; the file is still there.
    await sql(
      `UPDATE support_outbox SET status = 'failed' WHERE ticket_id = $1`,
      [created.id],
    );
    await sql(
      `UPDATE support_attachments SET created_at = now() - interval '31 days'
        WHERE outbox_id IN (SELECT id FROM support_outbox WHERE ticket_id = $1)`,
      [created.id],
    );
    const counts: Record<string, number> = {};
    await ds.transaction(async (manager) => {
      const ctx: RetentionRunContext = {
        now: new Date(),
        dryRun: false,
        manager,
        config: loadRetentionConfig({}),
        removed: (k, n) => {
          counts[k] = (counts[k] ?? 0) + n;
        },
        note: () => undefined,
        afterCommit: () => undefined,
      };
      await new SupportMessagesJob().run(ctx);
    });
    expect(counts.attachmentsDeleted).toBeGreaterThanOrEqual(1);
    expect(
      await sql(
        `SELECT 1 FROM support_attachments a JOIN support_outbox o ON o.id = a.outbox_id WHERE o.ticket_id = $1`,
        [created.id],
      ),
    ).toHaveLength(0);
  });
});
