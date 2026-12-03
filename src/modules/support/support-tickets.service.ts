import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  Organization,
  OrganizationRole,
  SupportMessage,
  SupportOutbox,
  SupportTicket,
  User,
} from '../../database/entities';
import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import { ZammadClient } from '../zammad/zammad.client';
import { ZAMMAD_CONFIG, type ZammadConfig } from '../zammad/zammad.config';
import {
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
} from '../zammad/zammad.types';
import { CreateSupportTicketDto } from './dto';
import { SupportDeliveryService } from './support-delivery.service';
import { SupportReadCache } from './support-read-cache';
import { SupportService } from './support.service';
import {
  buildArticleBody,
  buildTicketTitle,
  outboxCreateText,
  outboxReplyText,
  REFERENCE_LABEL,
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

    const summaries = tickets.map((t) => this.toSummary(t, user.id));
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
              'Betriebsart',
              OPERATING_MODE_LABELS[organization.operatingMode] ??
                organization.operatingMode,
            ],
            ['Land', organization.country],
            ['Abrechnung', organization.billingMode],
            ['App-Version', dto.appVersion],
            ['Seite', dto.pageUrl],
            ['Browser', meta.userAgent?.slice(0, 300)],
            ['Quelle', 'OpenEOS-App (Support)'],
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
      await this.refreshStates([ticket]);
      try {
        const articles = await this.articles(ticket.zammadTicketId);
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
      } catch (error) {
        historyUnavailable = true;
        this.logger.warn(
          `Support history for ${ticket.id} unavailable: ${(error as Error).message}`,
        );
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

    return {
      ...this.toSummary(ticket, user.id),
      messages,
      historyUnavailable,
    };
  }

  // ------------------------------------------------------------ reply

  async reply(
    organizationId: string,
    ticketId: string,
    user: User,
    rawBody: string,
  ): Promise<SupportTicketDetailDto> {
    const ticket = await this.findAccessible(organizationId, ticketId, user);
    const body = this.assertNonEmpty(rawBody);
    await this.delivery.addReply({ ticket, userId: user.id, body });
    return this.detail(organizationId, ticketId, user);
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
        due.slice(i, i + REFRESH_CONCURRENCY).map(async (ticket) => {
          try {
            const remote = await this.cache.ticket(ticket.zammadTicketId!, () =>
              this.zammad.getTicket(ticket.zammadTicketId!),
            );
            const state =
              typeof remote.state === 'string' ? remote.state : null;
            const activityRaw = remote.last_contact_at ?? remote.updated_at;
            const activity = activityRaw ? new Date(activityRaw) : null;
            const changes: { state?: string; lastActivityAt?: Date } = {};
            if (state && state !== ticket.state) changes.state = state;
            if (
              activity &&
              !Number.isNaN(activity.getTime()) &&
              activity.getTime() > ticket.lastActivityAt.getTime()
            ) {
              changes.lastActivityAt = activity;
            }
            if (Object.keys(changes).length > 0) {
              Object.assign(ticket, changes);
              await this.ticketRepository.update(
                { id: ticket.id },
                { ...changes, stateCheckedAt: new Date() },
              );
            }
          } catch (error) {
            this.logger.debug(
              `Zammad state for ${ticket.id} unavailable: ${(error as Error).message}`,
            );
          }
        }),
      );
    }
  }

  private toSummary(
    ticket: SupportTicket,
    userId: string,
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
    };
  }

  private toMessage(
    article: ZammadArticle,
    author: { userId: string | null; name: string | null } | undefined,
    viewerId: string,
  ): SupportTicketMessageDto {
    const html = renderArticleHtml(article);
    const inline = inlineAttachmentIds(html);
    const isCustomer = article.sender === 'Customer';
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
