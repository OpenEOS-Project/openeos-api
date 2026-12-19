import { Inject, Injectable, Logger, Optional } from '@nestjs/common';

import type { FetchLike } from './zammad.config';
import {
  ZAMMAD_CONFIG,
  ZAMMAD_FETCH,
  type ZammadConfig,
} from './zammad.config';
import type {
  ZammadArticle,
  ZammadAttachmentContent,
  ZammadCreateTicketBody,
  ZammadTicket,
  ZammadUploadAttachment,
} from './zammad.types';

/** Attachments larger than this are not proxied (Zammad's default limit is lower). */
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export class ZammadError extends Error {
  constructor(
    message: string,
    /** HTTP status, `0` for network errors and timeouts. */
    readonly status: number,
    /** Worth another try later (network, timeout, 5xx, 429, auth). */
    readonly retryable: boolean,
    /** The request may have been carried out despite the error. */
    readonly uncertain: boolean,
  ) {
    super(message);
    this.name = 'ZammadError';
  }
}

/**
 * Thin client for the five Zammad calls OpenEOS needs. The account
 * (`openeos-api`) is an agent of one group only; the token never leaves
 * the backend. Errors carry whether a retry makes sense and whether the
 * request might have gone through anyway (for idempotent retries).
 */
@Injectable()
export class ZammadClient {
  private readonly logger = new Logger(ZammadClient.name);
  private readonly fetchImpl: FetchLike;

  constructor(
    @Inject(ZAMMAD_CONFIG) private readonly config: ZammadConfig,
    @Optional() @Inject(ZAMMAD_FETCH) fetchImpl?: FetchLike,
  ) {
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init));
  }

  get enabled(): boolean {
    return this.config.enabled;
  }

  get group(): string {
    return this.config.group;
  }

  async createTicket(body: ZammadCreateTicketBody): Promise<ZammadTicket> {
    return this.json<ZammadTicket>('POST', '/tickets', body);
  }

  async addArticle(input: {
    ticketId: number;
    body: string;
    attachments?: ZammadUploadAttachment[];
  }): Promise<ZammadArticle> {
    return this.json<ZammadArticle>('POST', '/ticket_articles', {
      ticket_id: input.ticketId,
      body: input.body,
      content_type: 'text/plain',
      type: 'web',
      sender: 'Customer',
      internal: false,
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    });
  }

  /** Zammad does not reopen a ticket on a new article by itself. */
  async setState(ticketId: number, state: string): Promise<ZammadTicket> {
    return this.json<ZammadTicket>('PUT', `/tickets/${ticketId}`, { state });
  }

  async getTicket(ticketId: number): Promise<ZammadTicket> {
    return this.json<ZammadTicket>('GET', `/tickets/${ticketId}?expand=true`);
  }

  async getArticles(ticketId: number): Promise<ZammadArticle[]> {
    const result = await this.json<ZammadArticle[]>(
      'GET',
      `/ticket_articles/by_ticket/${ticketId}?expand=true`,
    );
    return Array.isArray(result) ? result : [];
  }

  /**
   * Newest tickets of the group (for the duplicate check after an
   * uncertain create). Zammad sorts by `sort_by`/`order_by`; older
   * versions ignore it — the caller filters by time anyway.
   */
  async listRecentTickets(perPage = 50): Promise<ZammadTicket[]> {
    const result = await this.json<ZammadTicket[]>(
      'GET',
      `/tickets?expand=true&sort_by=id&order_by=desc&page=1&per_page=${perPage}`,
    );
    return Array.isArray(result) ? result : [];
  }

  async getAttachment(
    ticketId: number,
    articleId: number,
    attachmentId: number,
  ): Promise<ZammadAttachmentContent> {
    const response = await this.request(
      'GET',
      `/ticket_attachment/${ticketId}/${articleId}/${attachmentId}`,
    );
    const length = Number(response.headers.get('content-length') ?? '0');
    if (length > MAX_ATTACHMENT_BYTES) {
      throw new ZammadError('Attachment too large', 413, false, false);
    }
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > MAX_ATTACHMENT_BYTES) {
      throw new ZammadError('Attachment too large', 413, false, false);
    }
    return {
      data,
      contentType:
        response.headers.get('content-type') ?? 'application/octet-stream',
    };
  }

  private async json<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await this.request(method, path, body);
    try {
      return (await response.json()) as T;
    } catch {
      // Went through, but the answer is unreadable.
      throw new ZammadError(
        `Zammad ${method} ${this.pathOnly(path)}: invalid JSON`,
        response.status,
        true,
        method !== 'GET',
      );
    }
  }

  private async request(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Response> {
    if (!this.config.enabled) {
      throw new ZammadError('Zammad is not configured', 0, false, false);
    }
    const write = method !== 'GET';
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Token token=${this.config.token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.config.timeoutMs),
        redirect: 'error',
      });
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'error';
      throw new ZammadError(
        `Zammad ${method} ${this.pathOnly(path)}: ${reason}`,
        0,
        true,
        // A timeout after sending may still have created the ticket.
        write,
      );
    }

    if (response.ok) return response;

    const status = response.status;
    // Body only for the log, shortened; it never contains the token.
    const detail = (await response.text().catch(() => '')).slice(0, 200);
    this.logger.warn(
      `Zammad ${method} ${this.pathOnly(path)} → ${status} ${detail}`,
    );
    const retryable =
      status >= 500 ||
      status === 408 ||
      status === 429 ||
      status === 401 ||
      status === 403;
    throw new ZammadError(
      `Zammad ${method} ${this.pathOnly(path)}: HTTP ${status}`,
      status,
      retryable,
      write && status >= 500,
    );
  }

  private pathOnly(path: string): string {
    return path.split('?')[0];
  }
}
