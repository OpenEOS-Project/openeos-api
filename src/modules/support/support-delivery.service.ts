import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';

import {
  SupportAttachment,
  SupportOutbox,
  SupportTicket,
} from '../../database/entities';
import { CronLockService } from '../../common/redis/cron-lock.service';
import { EmailService } from '../email/email.service';
import { PlatformSettingsService } from '../platform-settings/platform-settings.service';
import { ZammadClient, ZammadError } from '../zammad/zammad.client';
import { ZAMMAD_CONFIG, type ZammadConfig } from '../zammad/zammad.config';
import type { ZammadCreateTicketBody } from '../zammad/zammad.types';
import { type SupportFile, zammadAttachments } from './support-attachments';
import { SupportReadCache } from './support-read-cache';
import {
  outboxCreateText,
  outboxReplyArticle,
  referenceLine,
} from './support-ticket-content';

const MINUTE = 60_000;

/**
 * Pause after the n-th failed attempt: 1, 2, 5, 10, 30 minutes, then 1, 2,
 * 4 and from then on 6 hours. After `GIVE_UP_AFTER_MS` the text goes to
 * the support address by mail instead.
 */
export const SUPPORT_RETRY_DELAYS_MS: readonly number[] = [
  1 * MINUTE,
  2 * MINUTE,
  5 * MINUTE,
  10 * MINUTE,
  30 * MINUTE,
  60 * MINUTE,
  120 * MINUTE,
  240 * MINUTE,
  360 * MINUTE,
];
export const GIVE_UP_AFTER_MS = 48 * 60 * MINUTE;
/** A claimed row stays with one instance this long (crash recovery). */
const CLAIM_MS = 5 * MINUTE;
/** Window for the duplicate check after an uncertain attempt. */
const DEDUPE_SLACK_MS = 5 * MINUTE;
const BATCH = 20;

export function supportRetryDelay(attempts: number): number {
  const index = Math.min(
    Math.max(attempts - 1, 0),
    SUPPORT_RETRY_DELAYS_MS.length - 1,
  );
  return SUPPORT_RETRY_DELAYS_MS[index];
}

export type DeliveryOutcome =
  | 'delivered'
  | 'pending'
  | 'waiting'
  | 'mailed'
  | 'failed';

/**
 * Writes support requests to Zammad through an outbox.
 *
 * Every new ticket and reply is stored first (`support_outbox`) and then
 * sent — right away and, if that fails, by a job every minute with
 * backoff. Users never see an error, only "being delivered". Rows are
 * claimed with `FOR UPDATE SKIP LOCKED` and the job runs under the cron
 * lock, so several API instances never send the same row. After an
 * uncertain failure (timeout, 5xx) the next attempt first looks in Zammad
 * whether the ticket/article arrived after all — no duplicates.
 */
@Injectable()
export class SupportDeliveryService {
  private readonly logger = new Logger(SupportDeliveryService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(SupportTicket)
    private readonly ticketRepository: Repository<SupportTicket>,
    @InjectRepository(SupportOutbox)
    private readonly outboxRepository: Repository<SupportOutbox>,
    private readonly zammad: ZammadClient,
    @Inject(ZAMMAD_CONFIG) private readonly zammadConfig: ZammadConfig,
    private readonly cache: SupportReadCache,
    private readonly emailService: EmailService,
    private readonly platformSettings: PlatformSettingsService,
    private readonly configService: ConfigService,
    private readonly cronLock: CronLockService,
    @InjectRepository(SupportAttachment)
    private readonly attachmentRepository: Repository<SupportAttachment>,
  ) {}

  get enabled(): boolean {
    return this.zammadConfig.enabled;
  }

  get group(): string {
    return this.zammadConfig.group;
  }

  get formTag(): string {
    return this.zammadConfig.formTag;
  }

  /**
   * Stores a new ticket with its outbox row (one transaction) and tries to
   * deliver it right away. `buildPayload` gets the new ticket's id for the
   * reference line.
   */
  async createTicket(input: {
    organizationId: string | null;
    userId: string | null;
    contactRequestId?: string | null;
    source: SupportTicket['source'];
    title: string;
    customerEmail: string;
    buildPayload: (ticketId: string) => ZammadCreateTicketBody;
    /** Files for the first article (kept apart until Zammad has them). */
    files?: SupportFile[];
  }): Promise<SupportTicket> {
    const now = new Date();
    const { ticket, outbox } = await this.dataSource.transaction(
      async (manager) => {
        const ticket = await manager.getRepository(SupportTicket).save(
          manager.getRepository(SupportTicket).create({
            organizationId: input.organizationId,
            userId: input.userId,
            contactRequestId: input.contactRequestId ?? null,
            source: input.source,
            title: input.title,
            customerEmail: input.customerEmail,
            deliveryStatus: 'pending',
            state: null,
            lastActivityAt: now,
          }),
        );
        const outbox = await manager.getRepository(SupportOutbox).save(
          manager.getRepository(SupportOutbox).create({
            ticketId: ticket.id,
            kind: 'create',
            payload: input.buildPayload(ticket.id) as unknown as Record<
              string,
              unknown
            >,
            userId: input.userId,
            // Claimed by this request; the job takes over after CLAIM_MS.
            status: 'sending',
            lockedUntil: new Date(now.getTime() + CLAIM_MS),
            nextAttemptAt: now,
          }),
        );
        await this.storeFiles(
          manager.getRepository(SupportAttachment),
          outbox.id,
          input.files,
        );
        return { ticket, outbox };
      },
    );

    await this.process(outbox);
    return (
      (await this.ticketRepository.findOne({ where: { id: ticket.id } })) ??
      ticket
    );
  }

  /**
   * Stores a reply and tries to deliver it right away. `author` ("Name
   * (Rolle) schreibt:") goes in front of the text in Zammad — there every
   * app reply appears as the ticket's customer.
   */
  async addReply(input: {
    ticket: SupportTicket;
    userId: string | null;
    body: string;
    author?: string | null;
    files?: SupportFile[];
  }): Promise<{ outboxId: string; outcome: DeliveryOutcome }> {
    const now = new Date();
    const outbox = await this.dataSource.transaction(async (manager) => {
      const outbox = await manager.getRepository(SupportOutbox).save(
        manager.getRepository(SupportOutbox).create({
          ticketId: input.ticket.id,
          kind: 'reply',
          payload: input.author
            ? { body: input.body, author: input.author }
            : { body: input.body },
          userId: input.userId,
          status: 'sending',
          lockedUntil: new Date(now.getTime() + CLAIM_MS),
          nextAttemptAt: now,
        }),
      );
      await this.storeFiles(
        manager.getRepository(SupportAttachment),
        outbox.id,
        input.files,
      );
      return outbox;
    });
    const outcome = await this.process(outbox);
    return { outboxId: outbox.id, outcome };
  }

  private async storeFiles(
    repository: Repository<SupportAttachment>,
    outboxId: string,
    files: SupportFile[] | undefined,
  ): Promise<void> {
    for (const file of files ?? []) {
      await repository.save(
        repository.create({
          outboxId,
          filename: file.filename,
          contentType: file.contentType,
          size: file.size,
          data: file.data,
        }),
      );
    }
  }

  private async filesOf(outboxId: string): Promise<SupportAttachment[]> {
    return this.attachmentRepository.find({
      where: { outboxId },
      order: { createdAt: 'ASC' },
    });
  }

  /** Names of the files still waiting with an outbox row (for the app). */
  async pendingFileNames(
    outboxIds: string[],
  ): Promise<Map<string, { filename: string; size: number }[]>> {
    const result = new Map<string, { filename: string; size: number }[]>();
    if (outboxIds.length === 0) return result;
    const rows = await this.attachmentRepository.find({
      where: { outboxId: In(outboxIds) },
      select: ['id', 'outboxId', 'filename', 'size', 'createdAt'],
      order: { createdAt: 'ASC' },
    });
    for (const row of rows) {
      const list = result.get(row.outboxId) ?? [];
      list.push({ filename: row.filename, size: row.size });
      result.set(row.outboxId, list);
    }
    return result;
  }

  /** Every minute: retry what is due. */
  @Cron('15 * * * * *', { name: 'support-outbox' })
  async tick(): Promise<void> {
    if (!this.enabled) {
      // Without Zammad (removed from the config): mail what is still waiting.
      const waiting = await this.outboxRepository.count({
        where: { status: In(['pending', 'sending']) },
      });
      if (waiting === 0) return;
    }
    try {
      await this.cronLock.runExclusive(
        'support-outbox',
        async () => {
          await this.runDue();
        },
        new Date(),
        { quiet: true },
      );
    } catch (error) {
      this.logger.warn(
        `Support outbox run failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Claims and processes due rows; returns how many were processed. */
  async runDue(now: Date = new Date()): Promise<number> {
    const claimed = await this.claimDue(now);
    for (const row of claimed) {
      await this.process(row, now);
    }
    return claimed.length;
  }

  private async claimDue(now: Date): Promise<SupportOutbox[]> {
    const result = await this.dataSource.query<
      [{ id: string }[], number] | { id: string }[]
    >(
      `UPDATE support_outbox SET status = 'sending', locked_until = $2
        WHERE id IN (
          SELECT id FROM support_outbox
           WHERE (status = 'pending' AND next_attempt_at <= $1)
              OR (status = 'sending' AND locked_until < $1)
           ORDER BY created_at
           LIMIT $3
           FOR UPDATE SKIP LOCKED)
        RETURNING id`,
      [now, new Date(now.getTime() + CLAIM_MS), BATCH],
    );
    const rows = (Array.isArray(result[0]) ? result[0] : result) as {
      id: string;
    }[];
    if (rows.length === 0) return [];
    const loaded = await this.outboxRepository.find({
      where: { id: In(rows.map((r) => r.id)) },
      order: { createdAt: 'ASC' },
    });
    return loaded;
  }

  /** One attempt for a claimed row. Never throws. */
  async process(
    row: SupportOutbox,
    now: Date = new Date(),
  ): Promise<DeliveryOutcome> {
    const ticket = await this.ticketRepository.findOne({
      where: { id: row.ticketId },
    });
    if (!ticket) {
      await this.outboxRepository.delete({ id: row.id });
      return 'failed';
    }

    if (!this.enabled) {
      return this.giveUp(row, ticket, 'Zammad is not configured');
    }

    try {
      if (row.kind === 'create') {
        await this.deliverCreate(row, ticket, now);
        return 'delivered';
      }

      if (!ticket.zammadTicketId) {
        if (ticket.deliveryStatus === 'pending') {
          // The ticket itself is still waiting; try again with it.
          await this.release(row, new Date(now.getTime() + MINUTE));
          return 'waiting';
        }
        // The ticket went out by mail — the reply follows the same way.
        return this.giveUp(row, ticket, 'ticket was not delivered to Zammad');
      }
      await this.deliverReply(row, ticket, now);
      return 'delivered';
    } catch (error) {
      return this.handleFailure(row, ticket, error, now);
    }
  }

  private async deliverCreate(
    row: SupportOutbox,
    ticket: SupportTicket,
    now: Date,
  ): Promise<void> {
    const payload = row.payload as unknown as ZammadCreateTicketBody;
    let created: { id: number; number: string; state?: string } | null = null;

    if (row.uncertain) {
      created = await this.findCreatedTicket(row, ticket, payload);
      if (created) {
        this.logger.log(
          `Support ticket ${ticket.id} was already in Zammad (#${created.number})`,
        );
      }
    }
    if (!created) {
      if (!row.firstAttemptAt) await this.markFirstAttempt(row, now);
      const files = await this.filesOf(row.id);
      created = await this.zammad.createTicket(
        files.length > 0
          ? {
              ...payload,
              article: {
                ...payload.article,
                attachments: zammadAttachments(files),
              },
            }
          : payload,
      );
    }

    await this.ticketRepository.update(
      { id: ticket.id },
      {
        zammadTicketId: created.id,
        zammadNumber: String(created.number ?? ''),
        deliveryStatus: 'delivered',
        state: typeof created.state === 'string' ? created.state : 'new',
        stateCheckedAt: now,
        lastPublicSender: 'customer',
      },
    );
    await this.attachmentRepository.delete({ outboxId: row.id });
    await this.outboxRepository.delete({ id: row.id });
  }

  private async deliverReply(
    row: SupportOutbox,
    ticket: SupportTicket,
    now: Date,
  ): Promise<void> {
    const zammadId = ticket.zammadTicketId!;
    const body = outboxReplyArticle(row.payload);

    if (!row.articleDone) {
      let articleId: number | null = null;
      if (row.uncertain) {
        const since =
          (row.firstAttemptAt ?? row.createdAt).getTime() - DEDUPE_SLACK_MS;
        const articles = await this.zammad.getArticles(zammadId);
        articleId =
          articles.find(
            (a) =>
              a.sender === 'Customer' &&
              (a.body ?? '').trim() === body.trim() &&
              new Date(a.created_at).getTime() >= since,
          )?.id ?? null;
      }
      if (articleId === null) {
        if (!row.firstAttemptAt) await this.markFirstAttempt(row, now);
        const files = await this.filesOf(row.id);
        const article = await this.zammad.addArticle({
          ticketId: zammadId,
          body,
          attachments: zammadAttachments(files),
        });
        articleId = typeof article?.id === 'number' ? article.id : null;
      }
      row.articleDone = true;
      await this.outboxRepository.update(
        { id: row.id },
        { articleDone: true, uncertain: false, zammadArticleId: articleId },
      );
      await this.attachmentRepository.delete({ outboxId: row.id });
    }

    // Zammad does not reopen on its own; setting the state twice is harmless.
    const updated = await this.zammad.setState(zammadId, 'open');
    await this.ticketRepository.update(
      { id: ticket.id },
      {
        state: typeof updated?.state === 'string' ? updated.state : 'open',
        // Newer than anything another instance may still hold in its cache.
        stateCheckedAt: new Date(),
        lastActivityAt: now,
        lastPublicSender: 'customer',
      },
    );
    /* Kept as `done` without the text: it records who in the organization
       wrote this article (Zammad only knows the ticket's customer). */
    await this.outboxRepository.update(
      { id: row.id },
      { status: 'done', payload: {}, lockedUntil: null, lastError: null },
    );
    await this.cache.invalidateTicket(zammadId);
  }

  /**
   * After an uncertain create: is a ticket with our title and reference
   * line already there? Looks at the newest tickets of the group only.
   */
  private async findCreatedTicket(
    row: SupportOutbox,
    ticket: SupportTicket,
    payload: ZammadCreateTicketBody,
  ): Promise<{ id: number; number: string; state?: string } | null> {
    const since =
      (row.firstAttemptAt ?? row.createdAt).getTime() - DEDUPE_SLACK_MS;
    const recent = await this.zammad.listRecentTickets();
    const candidates = recent.filter(
      (t) =>
        t.title === payload.title &&
        (!t.created_at || new Date(t.created_at).getTime() >= since),
    );
    const reference = referenceLine(ticket.id);
    for (const candidate of candidates) {
      const articles = await this.zammad.getArticles(candidate.id);
      if (articles.some((a) => (a.body ?? '').includes(reference))) {
        return candidate;
      }
    }
    return null;
  }

  private async markFirstAttempt(row: SupportOutbox, now: Date) {
    row.firstAttemptAt = now;
    await this.outboxRepository.update({ id: row.id }, { firstAttemptAt: now });
  }

  private async release(row: SupportOutbox, nextAttemptAt: Date) {
    await this.outboxRepository.update(
      { id: row.id },
      { status: 'pending', lockedUntil: null, nextAttemptAt },
    );
  }

  private async handleFailure(
    row: SupportOutbox,
    ticket: SupportTicket,
    error: unknown,
    now: Date,
  ): Promise<DeliveryOutcome> {
    const zammadError = error instanceof ZammadError ? error : null;
    const message = error instanceof Error ? error.message : String(error);
    const attempts = row.attempts + 1;
    const retryable = zammadError ? zammadError.retryable : true;
    const uncertain = row.uncertain || (zammadError?.uncertain ?? false);
    const age = now.getTime() - row.createdAt.getTime();

    this.logger.warn(
      `Support ${row.kind} ${ticket.id}: attempt ${attempts} failed (${message})`,
    );

    if (!retryable || age >= GIVE_UP_AFTER_MS) {
      await this.outboxRepository.update(
        { id: row.id },
        { attempts, uncertain, lastError: message.slice(0, 500) },
      );
      row.attempts = attempts;
      return this.giveUp(row, ticket, message);
    }

    await this.outboxRepository.update(
      { id: row.id },
      {
        status: 'pending',
        lockedUntil: null,
        attempts,
        uncertain,
        firstAttemptAt: row.firstAttemptAt ?? now,
        lastError: message.slice(0, 500),
        nextAttemptAt: new Date(now.getTime() + supportRetryDelay(attempts)),
      },
    );
    return 'pending';
  }

  /**
   * Zammad will not take it: send the text to the support address by mail
   * (Reply-To = customer). The row stays (status `mailed`/`failed`) so the
   * app can still show the message.
   */
  private async giveUp(
    row: SupportOutbox,
    ticket: SupportTicket,
    reason: string,
  ): Promise<DeliveryOutcome> {
    let mailed = false;
    try {
      const to =
        this.configService.get<string>('support.notifyEmail') ||
        (await this.platformSettings.resolvePlatformAdminEmail());
      if (to) {
        const isCreate = row.kind === 'create';
        const text = isCreate
          ? outboxCreateText(row.payload)
          : `${outboxReplyArticle(row.payload)}\n\n-- Kontext --\nAntwort auf: ${ticket.title}${
              ticket.zammadNumber ? ` (Ticket #${ticket.zammadNumber})` : ''
            }\n${referenceLine(ticket.id)}`;
        const files = await this.filesOf(row.id);
        mailed = await this.emailService.sendSupportFallbackMail({
          to,
          replyTo: ticket.customerEmail,
          subject: isCreate ? ticket.title : `Antwort: ${ticket.title}`,
          text,
          attachments: files.map((f) => ({
            filename: f.filename,
            content: Buffer.from(f.data),
            contentType: f.contentType,
          })),
        });
      }
    } catch (error) {
      this.logger.error(
        `Support fallback mail for ${ticket.id} failed: ${(error as Error).message}`,
      );
    }

    if (!mailed) {
      this.logger.error(
        `Support ${row.kind} ${ticket.id} could not be delivered (${reason}); no fallback mail went out`,
      );
    } else {
      this.logger.warn(
        `Support ${row.kind} ${ticket.id} went out by mail instead (${reason})`,
      );
    }

    // The mail carried the files; without it they wait for the retention run.
    if (mailed) await this.attachmentRepository.delete({ outboxId: row.id });
    await this.outboxRepository.update(
      { id: row.id },
      {
        status: mailed ? 'mailed' : 'failed',
        lockedUntil: null,
        lastError: reason.slice(0, 500),
      },
    );
    if (row.kind === 'create') {
      await this.ticketRepository.update(
        { id: ticket.id },
        { deliveryStatus: mailed ? 'mailed' : 'failed' },
      );
    }
    return mailed ? 'mailed' : 'failed';
  }

  /** Counts for the monitoring / super-admin view. */
  async outboxStats(): Promise<{ pending: number; undelivered: number }> {
    const [pending, undelivered] = await Promise.all([
      this.outboxRepository.count({
        where: { status: In(['pending', 'sending']) },
      }),
      this.outboxRepository.count({
        where: { status: In(['mailed', 'failed']) },
      }),
    ]);
    return { pending, undelivered };
  }
}
