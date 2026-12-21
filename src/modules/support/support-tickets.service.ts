import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, LessThanOrEqual, Or, Repository } from 'typeorm';

import {
  Organization,
  OrganizationRole,
  SupportMessage,
  SupportOutbox,
  SupportTicket,
  SupportTicketRead,
  User,
} from '../../database/entities';
import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import { CronLockService } from '../../common/redis/cron-lock.service';
import { EmailService } from '../email/email.service';
import { ZammadClient } from '../zammad/zammad.client';
import { ZAMMAD_CONFIG, type ZammadConfig } from '../zammad/zammad.config';
import {
  articlePreview,
  inlineAttachmentIds,
  plainTextToHtml,
  renderArticleHtml,
  stripContextBlock,
} from '../zammad/zammad-content';
import { isActiveStatus, mapZammadState } from '../zammad/zammad-state';
import type {
  ZammadArticle,
  ZammadAttachmentContent,
  ZammadCreateTicketBody,
  ZammadTicket,
} from '../zammad/zammad.types';
import { CreateSupportTicketDto } from './dto';
import { type SupportFile } from './support-attachments';
import { SupportDeliveryService } from './support-delivery.service';
import { type Fetched, SupportReadCache } from './support-read-cache';
import { SupportService } from './support.service';
import {
  authorLine,
  buildArticleBody,
  buildTicketTitle,
  outboxCreateText,
  outboxReplyText,
  REFERENCE_LABEL,
  stripAuthorLine,
} from './support-ticket-content';
import type {
  SupportDeliveryDto,
  SupportTicketDetailDto,
  SupportTicketListDto,
  SupportTicketMessageDto,
  SupportTicketSummaryDto,
} from './support.types';

/** How many tickets per list request get a fresh state from Zammad. */
const REFRESH_LIMIT = 50;
const REFRESH_CONCURRENCY = 5;
/** Background check for new replies: at most this many tickets per run. */
const POLL_LIMIT = 100;
/** Closed tickets are still checked this long after their last activity. */
const POLL_CLOSED_FOR_MS = 14 * 24 * 60 * 60 * 1000;
/** Replies older than this when first seen get no mail (rollout baseline). */
const NOTIFY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Images the browser may show inline; everything else is a download. */
const INLINE_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

const OPERATING_MODE_LABELS: Record<string, string> = {
  orders_only: 'Nur Bons',
  cashless: 'Bargeldlos',
  full: 'Voll (mit TSE)',
};

export interface RequestMeta {
  userAgent?: string | null;
}

/** Ticket fields derived from Zammad (state and the public history). */
type RemoteFields = Partial<
  Pick<
    SupportTicket,
    'state' | 'remoteUpdatedAt' | 'lastActivityAt' | 'lastPublicSender'
  >
>;

/** The payload Zammad posts to the webhook (only what is read). */
export interface ZammadWebhookPayload {
  ticket?: {
    id?: unknown;
    group?: unknown;
  } | null;
  article?: {
    id?: unknown;
    ticket_id?: unknown;
    sender?: unknown;
    internal?: unknown;
  } | null;
}

/** Zammad sends names (`"Agent"`) or objects (`{ name: "Agent" }`). */
function nameOf(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'name' in value) {
    const name = (value as { name?: unknown }).name;
    return typeof name === 'string' ? name : null;
  }
  return null;
}

function positiveInt(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;
}

/** Public articles of the support team (agents), oldest first. */
export function agentArticles(articles: ZammadArticle[]): ZammadArticle[] {
  return articles.filter((a) => a.internal === false && a.sender === 'Agent');
}

/**
 * Support requests of an organization as Zammad tickets.
 *
 * Who sees what: organization admins see every ticket of their
 * organization, members only the ones they created. Which ticket belongs
 * to which organization is decided solely by `support_tickets`; a Zammad
 * id from the client is never trusted. Internal notes never leave the
 * backend, HTML is sanitized here.
 */
@Injectable()
export class SupportTicketsService {
  private readonly logger = new Logger(SupportTicketsService.name);

  constructor(
    @InjectRepository(SupportTicket)
    private readonly ticketRepository: Repository<SupportTicket>,
    @InjectRepository(SupportOutbox)
    private readonly outboxRepository: Repository<SupportOutbox>,
    @InjectRepository(SupportMessage)
    private readonly supportMessageRepository: Repository<SupportMessage>,
    @InjectRepository(Organization)
    private readonly organizationRepository: Repository<Organization>,
    private readonly supportService: SupportService,
    private readonly delivery: SupportDeliveryService,
    private readonly zammad: ZammadClient,
    @Inject(ZAMMAD_CONFIG) private readonly zammadConfig: ZammadConfig,
    private readonly cache: SupportReadCache,
    @InjectRepository(SupportTicketRead)
    private readonly readRepository: Repository<SupportTicketRead>,
    private readonly emailService: EmailService,
    private readonly cronLock: CronLockService,
  ) {}

  get enabled(): boolean {
    return this.zammadConfig.enabled;
  }

  get agentUrl(): string | null {
    return this.zammadConfig.agentUrl || null;
  }

  // ------------------------------------------------------------- list

  async list(
    organizationId: string,
    user: User,
  ): Promise<SupportTicketListDto> {
    const membership = await this.supportService.checkMembership(
      organizationId,
      user.id,
    );
    const organization = await this.getOrganization(organizationId);
    const seesAll = membership.role === OrganizationRole.ADMIN;

    const tickets = await this.ticketRepository.find({
      where: seesAll ? { organizationId } : { organizationId, userId: user.id },
      relations: ['user'],
      order: { lastActivityAt: 'DESC' },
    });

    await this.refreshStates(tickets.slice(0, REFRESH_LIMIT));

    const seen = await this.seenArticles(
      user.id,
      tickets.map((t) => t.id),
    );
    const summaries = tickets.map((t) => this.toSummary(t, user.id, seen));
    summaries.sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return (
        new Date(b.lastActivityAt).getTime() -
        new Date(a.lastActivityAt).getTime()
      );
    });

    const legacy = await this.supportMessageRepository
      .createQueryBuilder('m')
      .select('count(*)::int', 'count')
      .addSelect('max(m.createdAt)', 'last')
      .where('m.organizationId = :organizationId', { organizationId })
      .getRawOne<{ count: number; last: Date | null }>();

    return {
      ticketing: this.enabled,
      prioritySupport:
        await this.supportService.isPrioritySupport(organization),
      scope: seesAll ? 'organization' : 'own',
      tickets: summaries,
      legacyChat:
        legacy && Number(legacy.count) > 0
          ? { messageCount: Number(legacy.count), lastMessageAt: legacy.last }
          : null,
    };
  }

  // ----------------------------------------------------------- create

  async create(
    organizationId: string,
    user: User,
    dto: CreateSupportTicketDto,
    meta: RequestMeta = {},
    files: SupportFile[] = [],
  ): Promise<SupportTicketSummaryDto> {
    this.assertEnabled();
    const membership = await this.supportService.checkMembership(
      organizationId,
      user.id,
    );
    const organization = await this.getOrganization(organizationId);
    const body = this.assertNonEmpty(dto.body);
    const priority = await this.supportService.isPrioritySupport(organization);

    const title = buildTicketTitle([organization.name], body, dto.subject);
    const roleLabel =
      membership.role === OrganizationRole.ADMIN ? 'Admin' : 'Mitglied';

    const ticket = await this.delivery.createTicket({
      organizationId,
      userId: user.id,
      source: 'app',
      title,
      customerEmail: user.email,
      files,
      buildPayload: (ticketId): ZammadCreateTicketBody => ({
        title,
        group: this.zammadConfig.group,
        customer_id: `guess:${user.email}`,
        tags: this.zammadConfig.appTag,
        article: {
          subject: title,
          body: buildArticleBody(body, [
            ['Verein', organization.name],
            ['Org-ID', organization.id],
            ['Benutzer', user.fullName],
            ['Rolle', roleLabel],
            ['Priority-Support', priority ? 'ja' : 'nein'],
            [
              'Betriebsart (Vorgabe)',
              OPERATING_MODE_LABELS[organization.operatingMode] ??
                organization.operatingMode,
            ],
            ['Land', organization.country],
            ['Abrechnung', organization.billingMode],
            ['App-Version', dto.appVersion],
            ['Seite', dto.pageUrl],
            ['Browser', meta.userAgent?.slice(0, 300)],
            ['Quelle', 'OpenEOS-App (Support)'],
            [
              'Anhänge',
              files.length > 0 ? files.map((f) => f.filename).join(', ') : null,
            ],
            [REFERENCE_LABEL, ticketId],
          ]),
          content_type: 'text/plain',
          type: 'web',
          sender: 'Customer',
          internal: false,
        },
      }),
    });

    ticket.user = user;
    return this.toSummary(ticket, user.id);
  }

  // ----------------------------------------------------------- detail

  async detail(
    organizationId: string,
    ticketId: string,
    user: User,
  ): Promise<SupportTicketDetailDto> {
    const ticket = await this.findAccessible(organizationId, ticketId, user);
    const pending = await this.outboxRepository.find({
      where: { ticketId: ticket.id },
      relations: ['user'],
      order: { createdAt: 'ASC' },
    });

    let historyUnavailable = false;
    const messages: SupportTicketMessageDto[] = [];

    if (ticket.zammadTicketId) {
      const articles = await this.syncTicket(ticket, {
        articles: 'always',
        viewer: user.id,
      });
      if (articles) {
        // Who wrote what: replies from the app are recorded in the outbox,
        // the first customer article is the ticket's creator.
        const authors = new Map<
          number,
          { userId: string | null; name: string | null }
        >();
        for (const row of pending) {
          if (row.zammadArticleId) {
            authors.set(row.zammadArticleId, {
              userId: row.userId,
              name: row.user?.fullName ?? null,
            });
          }
        }
        const first = articles.find(
          (a) => a.sender === 'Customer' && a.internal === false,
        );
        if (first && !authors.has(first.id)) {
          authors.set(first.id, {
            userId: ticket.userId,
            name: ticket.user?.fullName ?? null,
          });
        }
        for (const article of articles) {
          if (article.internal !== false) continue;
          messages.push(
            this.toMessage(article, authors.get(article.id), user.id),
          );
        }
      } else {
        historyUnavailable = true;
      }
    }

    // Not (yet) in Zammad: show what is buffered, marked as such.
    for (const row of pending) {
      if (row.status === 'done') continue;
      const delivery: SupportDeliveryDto =
        row.status === 'mailed' ? 'mailed' : 'pending';
      const text =
        row.kind === 'create'
          ? stripContextBlock(outboxCreateText(row.payload))
          : outboxReplyText(row.payload);
      // Already in the Zammad history (reply posted, reopening pending).
      if (row.kind === 'reply' && row.articleDone && !historyUnavailable) {
        continue;
      }
      messages.push({
        id: `outbox-${row.id}`,
        author: 'customer',
        authorName: row.user?.fullName ?? null,
        own: row.userId === user.id,
        createdAt: row.createdAt,
        html: plainTextToHtml(text),
        channel: 'web',
        attachments: [],
        delivery,
      });
    }

    messages.sort(
      (a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );

    const seen = await this.seenArticles(user.id, [ticket.id]);
    return {
      ...this.toSummary(ticket, user.id, seen),
      messages,
      historyUnavailable,
    };
  }

  /** Number of requests with a support reply the user has not opened yet. */
  async unreadCount(
    organizationId: string,
    user: User,
  ): Promise<{ count: number; ticketIds: string[] }> {
    if (!this.enabled) return { count: 0, ticketIds: [] };
    const membership = await this.supportService.checkMembership(
      organizationId,
      user.id,
    );
    const seesAll = membership.role === OrganizationRole.ADMIN;
    const tickets = await this.ticketRepository.find({
      where: seesAll ? { organizationId } : { organizationId, userId: user.id },
      select: ['id', 'userId', 'lastAgentArticleId'],
    });
    const withReply = tickets.filter((t) => t.lastAgentArticleId);
    const seen = await this.seenArticles(
      user.id,
      withReply.map((t) => t.id),
    );
    const ticketIds = withReply
      .filter((t) => this.isUnread(t, user.id, seen))
      .map((t) => t.id);
    return { count: ticketIds.length, ticketIds };
  }

  // ------------------------------------------------------------ reply

  async reply(
    organizationId: string,
    ticketId: string,
    user: User,
    rawBody: string,
    files: SupportFile[] = [],
  ): Promise<SupportTicketDetailDto> {
    const ticket = await this.findAccessible(organizationId, ticketId, user);
    const body = this.assertNonEmpty(rawBody);
    const membership = await this.supportService.checkMembership(
      organizationId,
      user.id,
    );
    await this.delivery.addReply({
      ticket,
      userId: user.id,
      body,
      author: authorLine(
        user.fullName,
        membership.role === OrganizationRole.ADMIN ? 'Admin' : 'Mitglied',
      ),
      files,
    });
    return this.detail(organizationId, ticketId, user);
  }

  // ---------------------------------------------- webhook and polling

  /**
   * Zammad reports a new article (webhook). Only a public agent article
   * of a ticket OpenEOS knows (and of the OpenEOS group) leads anywhere;
   * the content is then read from Zammad itself, never taken from the
   * payload. Safe to receive twice: the mail is claimed per article id.
   */
  async handleWebhook(
    payload: ZammadWebhookPayload,
  ): Promise<{ handled: boolean; reason?: string }> {
    if (!this.enabled) return { handled: false, reason: 'disabled' };
    const article = payload?.article ?? null;
    const zammadTicketId =
      positiveInt(payload?.ticket?.id) ?? positiveInt(article?.ticket_id);
    if (!zammadTicketId) return { handled: false, reason: 'no ticket' };
    if (article) {
      if (article.internal !== false && article.internal !== 'false') {
        return { handled: false, reason: 'internal' };
      }
      const sender = nameOf(article.sender);
      if (sender && sender !== 'Agent') {
        return { handled: false, reason: 'not an agent' };
      }
    }
    const group = nameOf(payload?.ticket?.group);
    if (group && group !== this.zammadConfig.group) {
      return { handled: false, reason: 'other group' };
    }

    const ticket = await this.ticketRepository.findOne({
      where: { zammadTicketId },
      relations: ['user'],
    });
    if (!ticket) return { handled: false, reason: 'unknown ticket' };

    await this.cache.invalidateTicket(zammadTicketId);
    const articles = await this.syncTicket(ticket, { articles: 'always' });
    return articles
      ? { handled: true }
      : { handled: false, reason: 'zammad unreachable' };
  }

  /**
   * Every five minutes: look for new replies in open requests from the app
   * — the fallback for a missing or failed webhook. With a webhook
   * configured, only every 30 minutes as a safety net.
   */
  @Cron('40 */5 * * * *', { name: 'support-reply-poll' })
  async pollReplies(now: Date = new Date()): Promise<void> {
    if (!this.enabled) return;
    if (this.zammadConfig.webhookSecret && now.getMinutes() % 30 !== 0) {
      return;
    }
    try {
      await this.cronLock.runExclusive(
        'support-reply-poll',
        async () => {
          await this.pollOnce(now);
        },
        now,
        { quiet: true },
      );
    } catch (error) {
      this.logger.warn(
        `Support reply poll failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** One polling run; returns how many tickets were checked. */
  async pollOnce(now: Date = new Date()): Promise<number> {
    const candidates = await this.ticketRepository.find({
      where: { source: 'app', deliveryStatus: 'delivered' },
      relations: ['user'],
      order: { lastActivityAt: 'DESC' },
      take: POLL_LIMIT * 3,
    });
    const due = candidates
      .filter(
        (t) =>
          t.zammadTicketId &&
          t.userId &&
          (mapZammadState(t.state) !== 'closed' ||
            now.getTime() - t.lastActivityAt.getTime() < POLL_CLOSED_FOR_MS),
      )
      .slice(0, POLL_LIMIT);
    for (let i = 0; i < due.length; i += REFRESH_CONCURRENCY) {
      await Promise.all(
        due
          .slice(i, i + REFRESH_CONCURRENCY)
          .map((ticket) => this.syncTicket(ticket, { articles: 'changed' })),
      );
    }
    return due.length;
  }

  // ------------------------------------------------------- attachment

  /**
   * Proxies an attachment from Zammad — only for a ticket the user may
   * see, only from a public (non-internal) article of that very ticket.
   */
  async attachment(
    organizationId: string,
    ticketId: string,
    articleId: number,
    attachmentId: number,
    user: User,
  ): Promise<ZammadAttachmentContent & { filename: string; inline: boolean }> {
    const ticket = await this.findAccessible(organizationId, ticketId, user);
    if (!ticket.zammadTicketId) throw this.notFound();

    const articles = await this.articles(ticket.zammadTicketId);
    const article = articles.find(
      (a) => a.id === articleId && a.ticket_id === ticket.zammadTicketId,
    );
    if (!article || article.internal !== false) throw this.notFound();
    const attachment = (article.attachments ?? []).find(
      (a) => a.id === attachmentId,
    );
    if (!attachment) throw this.notFound();

    const content = await this.zammad.getAttachment(
      ticket.zammadTicketId,
      article.id,
      attachment.id,
    );
    const declared = this.attachmentType(attachment.preferences);
    const contentType = declared || content.contentType.split(';')[0].trim();
    return {
      data: content.data,
      contentType: INLINE_IMAGE_TYPES.has(contentType)
        ? contentType
        : 'application/octet-stream',
      filename: attachment.filename || `anhang-${attachment.id}`,
      inline: INLINE_IMAGE_TYPES.has(contentType),
    };
  }

  // ------------------------------------------------------------ admin

  async adminList(limit = 200) {
    const tickets = await this.ticketRepository.find({
      relations: ['organization'],
      order: { lastActivityAt: 'DESC' },
      take: limit,
    });
    return tickets.map((t) => ({
      id: t.id,
      organizationId: t.organizationId,
      organizationName: t.organization?.name ?? null,
      source: t.source,
      title: t.title,
      customerEmail: t.customerEmail,
      number: t.zammadNumber,
      deliveryStatus: t.deliveryStatus,
      status: t.state ? mapZammadState(t.state) : null,
      createdAt: t.createdAt,
      lastActivityAt: t.lastActivityAt,
      zammadUrl:
        this.zammadConfig.agentUrl && t.zammadTicketId
          ? `${this.zammadConfig.agentUrl}/#ticket/zoom/${t.zammadTicketId}`
          : null,
    }));
  }

  // ---------------------------------------------------------- helpers

  /**
   * The ticket, if it belongs to this organization and the user may see
   * it — otherwise 404 (never 403: no hint that the id exists).
   */
  private async findAccessible(
    organizationId: string,
    ticketId: string,
    user: User,
  ): Promise<SupportTicket> {
    const membership = await this.supportService.checkMembership(
      organizationId,
      user.id,
    );
    const ticket = await this.ticketRepository.findOne({
      where: { id: ticketId, organizationId },
      relations: ['user'],
    });
    if (!ticket) throw this.notFound();
    if (
      membership.role !== OrganizationRole.ADMIN &&
      ticket.userId !== user.id
    ) {
      throw this.notFound();
    }
    return ticket;
  }

  private async articles(zammadTicketId: number): Promise<ZammadArticle[]> {
    return this.cache.articleList(zammadTicketId, () =>
      this.zammad.getArticles(zammadTicketId),
    );
  }

  /** Current state from Zammad (cached); failures keep the stored state. */
  private async refreshStates(tickets: SupportTicket[]): Promise<void> {
    if (!this.enabled) return;
    const due = tickets.filter((t) => t.zammadTicketId);
    for (let i = 0; i < due.length; i += REFRESH_CONCURRENCY) {
      await Promise.all(
        due
          .slice(i, i + REFRESH_CONCURRENCY)
          .map((ticket) => this.syncTicket(ticket, { articles: 'changed' })),
      );
    }
  }

  /**
   * Brings the stored ticket up to date with Zammad: state, time and author
   * of the newest public article, newest support article (unread badge)
   * and — once per article — the mail to the creator.
   *
   * `articles`: `always` reads the history (detail view, webhook);
   * `changed` only when Zammad's `updated_at` moved since the last sync.
   * Returns the articles if they were read, `null` if they were wanted but
   * Zammad did not answer. Never throws.
   *
   * Several API instances each keep their own cache: a value read before
   * the stored state was written (by a reply on another instance, say)
   * must not overwrite it. Hence the conditional update on
   * `stateCheckedAt` (= when the stored values were read from Zammad).
   */
  private async syncTicket(
    ticket: SupportTicket,
    options: { articles: 'always' | 'changed'; viewer?: string },
  ): Promise<ZammadArticle[] | null> {
    const zammadId = ticket.zammadTicketId;
    if (!zammadId || !this.enabled) return null;

    let remote: Fetched<ZammadTicket> | null = null;
    try {
      remote = await this.cache.ticketEntry(zammadId, () =>
        this.zammad.getTicket(zammadId),
      );
    } catch (error) {
      this.logger.debug(
        `Zammad state for ${ticket.id} unavailable: ${(error as Error).message}`,
      );
    }

    const remoteUpdated = remote?.value.updated_at
      ? new Date(remote.value.updated_at)
      : null;
    const changed =
      !remoteUpdated ||
      Number.isNaN(remoteUpdated.getTime()) ||
      ticket.remoteUpdatedAt?.getTime() !== remoteUpdated.getTime();

    let history: Fetched<ZammadArticle[]> | null = null;
    if (options.articles === 'always' || (remote && changed)) {
      try {
        history = await this.cache.articleEntry(zammadId, () =>
          this.zammad.getArticles(zammadId),
        );
      } catch (error) {
        this.logger.warn(
          `Support history for ${ticket.id} unavailable: ${(error as Error).message}`,
        );
      }
    }

    const changes: RemoteFields = {};
    const observed: number[] = [];
    if (remote) {
      observed.push(remote.fetchedAt.getTime());
      const state =
        typeof remote.value.state === 'string' ? remote.value.state : null;
      if (state && state !== ticket.state) changes.state = state;
    }
    let newestAgent: ZammadArticle | null = null;
    if (history) {
      observed.push(history.fetchedAt.getTime());
      Object.assign(changes, this.historyFields(ticket, history.value));
      if (
        remoteUpdated &&
        !Number.isNaN(remoteUpdated.getTime()) &&
        ticket.remoteUpdatedAt?.getTime() !== remoteUpdated.getTime()
      ) {
        changes.remoteUpdatedAt = remoteUpdated;
      }
      const agents = agentArticles(history.value);
      newestAgent = agents.length ? agents[agents.length - 1] : null;
    }

    try {
      if (Object.keys(changes).length > 0 && observed.length > 0) {
        const observedAt = new Date(Math.min(...observed));
        const result = await this.ticketRepository.update(
          {
            id: ticket.id,
            stateCheckedAt: Or(IsNull(), LessThanOrEqual(observedAt)),
          },
          { ...changes, stateCheckedAt: observedAt },
        );
        if ((result?.affected ?? 0) > 0) {
          Object.assign(ticket, changes, { stateCheckedAt: observedAt });
        }
      }
      if (newestAgent) {
        if (options.viewer)
          await this.markSeen(ticket, options.viewer, newestAgent.id);
        await this.recordAgentArticle(ticket, newestAgent);
      }
    } catch (error) {
      this.logger.warn(
        `Support ticket ${ticket.id} not synced: ${(error as Error).message}`,
      );
    }

    return history ? history.value : null;
  }

  /** Time and author of the newest public article (system notes aside). */
  private historyFields(
    ticket: SupportTicket,
    articles: ZammadArticle[],
  ): RemoteFields {
    const visible = articles.filter(
      (a) =>
        a.internal === false &&
        (a.sender === 'Customer' || a.sender === 'Agent'),
    );
    if (visible.length === 0) return {};
    const newest = visible.reduce((a, b) =>
      new Date(b.created_at).getTime() >= new Date(a.created_at).getTime()
        ? b
        : a,
    );
    const fields: RemoteFields = {};
    const at = new Date(newest.created_at);
    if (
      !Number.isNaN(at.getTime()) &&
      at.getTime() !== ticket.lastActivityAt?.getTime()
    ) {
      fields.lastActivityAt = at;
    }
    const sender = newest.sender === 'Agent' ? 'support' : 'customer';
    if (sender !== ticket.lastPublicSender) fields.lastPublicSender = sender;
    return fields;
  }

  /**
   * Newest support article: remembered for the unread badge (only ever
   * grows), and the creator gets one mail per new article.
   */
  private async recordAgentArticle(
    ticket: SupportTicket,
    article: ZammadArticle,
  ): Promise<void> {
    if ((ticket.lastAgentArticleId ?? 0) < article.id) {
      await this.ticketRepository.update(
        {
          id: ticket.id,
          lastAgentArticleId: Or(IsNull(), LessThan(article.id)),
        },
        { lastAgentArticleId: article.id },
      );
      ticket.lastAgentArticleId = article.id;
    }
    await this.notifyCreator(ticket, article);
  }

  private async notifyCreator(
    ticket: SupportTicket,
    article: ZammadArticle,
  ): Promise<void> {
    if (ticket.source !== 'app' || !ticket.userId) return;
    if ((ticket.notifiedArticleId ?? 0) >= article.id) return;

    // Claim the article first: of two instances (webhook and poll, say)
    // exactly one sends the mail.
    const claim = await this.ticketRepository.update(
      {
        id: ticket.id,
        notifiedArticleId: Or(IsNull(), LessThan(article.id)),
      },
      { notifiedArticleId: article.id },
    );
    ticket.notifiedArticleId = article.id;
    if ((claim?.affected ?? 0) === 0) return;

    const createdAt = new Date(article.created_at).getTime();
    if (Number.isNaN(createdAt) || Date.now() - createdAt > NOTIFY_MAX_AGE_MS) {
      // Old reply seen for the first time (e.g. after the rollout): no mail.
      return;
    }
    const seen = await this.seenArticles(ticket.userId, [ticket.id]);
    if ((seen.get(ticket.id) ?? 0) >= article.id) return; // already read it

    const user = ticket.user;
    if (!user?.email || user.isActive === false) return;
    const locale = user.preferences?.locale === 'en' ? 'en' : 'de';
    const url = `${this.emailService.appUrl}${locale === 'en' ? '/en' : ''}/support/${ticket.id}`;
    try {
      const sent = await this.emailService.sendSupportTicketReplyEmail({
        to: user.email,
        locale,
        recipientName: user.firstName || user.fullName,
        ticketTitle: ticket.title,
        ticketNumber: ticket.zammadNumber,
        preview: articlePreview(article),
        url,
      });
      if (!sent) {
        this.logger.warn(`Reply mail for support ticket ${ticket.id} failed`);
      }
    } catch (error) {
      this.logger.warn(
        `Reply mail for support ticket ${ticket.id} failed: ${(error as Error).message}`,
      );
    }
  }

  /** The user has seen the ticket up to `articleId`. */
  private async markSeen(
    ticket: SupportTicket,
    userId: string,
    articleId: number,
  ): Promise<void> {
    const existing = await this.readRepository.findOne({
      where: { ticketId: ticket.id, userId },
    });
    if (existing && existing.lastSeenArticleId >= articleId) return;
    await this.readRepository.upsert(
      { ticketId: ticket.id, userId, lastSeenArticleId: articleId },
      ['ticketId', 'userId'],
    );
  }

  /** ticket id → newest support article the user has seen. */
  private async seenArticles(
    userId: string,
    ticketIds: string[],
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (ticketIds.length === 0) return result;
    const rows = await this.readRepository.find({
      where: { userId, ticketId: In(ticketIds) },
    });
    for (const row of rows) result.set(row.ticketId, row.lastSeenArticleId);
    return result;
  }

  /**
   * Unread: a support reply newer than what the user has seen. Without a
   * read mark only the creator counts it — colleagues (admins) would
   * otherwise see every old request of the organization as unread.
   */
  private isUnread(
    ticket: Pick<SupportTicket, 'id' | 'userId' | 'lastAgentArticleId'>,
    userId: string,
    seen: Map<string, number>,
  ): boolean {
    if (!ticket.lastAgentArticleId) return false;
    const mark = seen.get(ticket.id);
    if (mark === undefined) return ticket.userId === userId;
    return ticket.lastAgentArticleId > mark;
  }

  private toSummary(
    ticket: SupportTicket,
    userId: string,
    seen: Map<string, number> = new Map(),
  ): SupportTicketSummaryDto {
    const status =
      ticket.deliveryStatus === 'delivered' && ticket.state
        ? mapZammadState(ticket.state)
        : ticket.deliveryStatus === 'delivered'
          ? 'new'
          : null;
    const delivery: SupportDeliveryDto =
      ticket.deliveryStatus === 'delivered'
        ? 'delivered'
        : ticket.deliveryStatus === 'mailed'
          ? 'mailed'
          : 'pending';
    return {
      id: ticket.id,
      number: ticket.zammadNumber,
      title: ticket.title,
      status,
      delivery,
      active: status ? isActiveStatus(status) : delivery === 'pending',
      createdAt: ticket.createdAt,
      lastActivityAt: ticket.lastActivityAt,
      createdByName: ticket.user?.fullName ?? null,
      own: ticket.userId === userId,
      // Zammad keeps `new`/`open` after an agent reply; the app says
      // "answered" while the ball is with the customer.
      answered:
        (status === 'new' || status === 'open') &&
        ticket.lastPublicSender === 'support',
      unread: this.isUnread(ticket, userId, seen),
    };
  }

  private toMessage(
    article: ZammadArticle,
    author: { userId: string | null; name: string | null } | undefined,
    viewerId: string,
  ): SupportTicketMessageDto {
    const isCustomer = article.sender === 'Customer';
    // App replies start with "Name (Rolle) schreibt:" for the team in
    // Zammad; the app shows the author in its own line instead.
    const html = renderArticleHtml(
      isCustomer && author && article.content_type === 'text/plain'
        ? { ...article, body: stripAuthorLine(article.body ?? '') }
        : article,
    );
    const inline = inlineAttachmentIds(html);
    return {
      id: String(article.id),
      author: isCustomer ? 'customer' : 'support',
      // Agents appear as "OpenEOS Support" in the app (no personal names).
      /* Customer articles written through the app: the OpenEOS user. By
         mail: the sender name. Zammad's `from` of API articles would be
         the API account, so it is not used for those. */
      authorName: !isCustomer
        ? null
        : (author?.name ??
          (article.type === 'email' ? this.displayName(article.from) : null)),
      own: isCustomer && !!author && author.userId === viewerId,
      createdAt: new Date(article.created_at),
      html,
      channel: article.type,
      attachments: (article.attachments ?? [])
        .filter((a) => !inline.has(a.id))
        .map((a) => ({
          id: a.id,
          filename: a.filename,
          size: a.size === undefined ? null : Number(a.size) || null,
          contentType:
            this.attachmentType(a.preferences) || 'application/octet-stream',
        })),
      delivery: 'delivered',
    };
  }

  /**
   * `Max Muster <max@example.org>` → `Max Muster`; bare addresses stay
   * hidden. Plain text for the app (rendered as text, never as HTML).
   */
  private displayName(from: string | null | undefined): string | null {
    if (!from) return null;
    const name = from.split('<')[0].split('"').join('').trim();
    if (!name || name.includes('@') || name.includes('>')) return null;
    return name.slice(0, 100);
  }

  private attachmentType(
    preferences: Record<string, unknown> | undefined,
  ): string {
    const raw =
      preferences?.['Content-Type'] ?? preferences?.['Mime-Type'] ?? '';
    return typeof raw === 'string'
      ? raw.split(';')[0].trim().toLowerCase()
      : '';
  }

  private async getOrganization(organizationId: string) {
    const organization = await this.organizationRepository.findOne({
      where: { id: organizationId },
    });
    if (!organization) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.ORGANIZATION_NOT_FOUND,
        message: 'Organisation nicht gefunden',
      });
    }
    return organization;
  }

  private assertEnabled() {
    if (!this.enabled) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.SUPPORT_TICKET_NOT_FOUND,
        message: 'Das Ticketsystem ist auf dieser Installation nicht aktiv',
      });
    }
  }

  private assertNonEmpty(raw: string): string {
    const body = (raw ?? '').trim();
    if (!body) {
      throw new BadRequestException({
        code: ErrorCodes.VALIDATION_ERROR,
        reason: ErrorReasons.MESSAGE_EMPTY,
        message: 'Nachricht darf nicht leer sein',
      });
    }
    return body;
  }

  private notFound() {
    return new NotFoundException({
      code: ErrorCodes.NOT_FOUND,
      reason: ErrorReasons.SUPPORT_TICKET_NOT_FOUND,
      message: 'Anfrage nicht gefunden',
    });
  }
}
