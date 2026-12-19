/**
 * Test doubles for the support specs: an in-memory repository and a fake
 * Zammad behind the real `ZammadClient` (via its fetch hook). Only for
 * specs (the file name keeps it out of the build and the test run).
 */
import { randomUUID } from 'crypto';

import { ZammadClient } from '../zammad/zammad.client';
import type { FetchLike, ZammadConfig } from '../zammad/zammad.config';

type Row = Record<string, unknown>;

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, expected]) => {
    const actual: unknown = row[key];
    return matchesValue(actual, expected);
  });
}

function comparable(value: unknown): unknown {
  return value instanceof Date ? value.getTime() : value;
}

function matchesValue(actual: unknown, expected: unknown): boolean {
  if (expected && typeof expected === 'object' && '_type' in expected) {
    const op = expected as { _type: string; _value: unknown };
    if (op._type === 'in') return (op._value as unknown[]).includes(actual);
    if (op._type === 'isNull') return actual === null || actual === undefined;
    if (op._type === 'lessThan') {
      return (
        actual !== null &&
        actual !== undefined &&
        (comparable(actual) as number) < (comparable(op._value) as number)
      );
    }
    if (op._type === 'lessThanOrEqual') {
      return (
        actual !== null &&
        actual !== undefined &&
        (comparable(actual) as number) <= (comparable(op._value) as number)
      );
    }
    if (op._type === 'or') {
      return (op._value as unknown[]).some((v) => matchesValue(actual, v));
    }
    throw new Error(`operator ${op._type} not supported`);
  }
  if (expected instanceof Date) {
    return actual instanceof Date && actual.getTime() === expected.getTime();
  }
  return actual === expected;
}

/** Just enough of TypeORM's Repository for the support services. */
export class MemoryRepo<T extends Row> {
  rows: T[] = [];
  relations: Record<string, (row: T) => unknown> = {};

  constructor(private readonly defaults: () => Partial<T> = () => ({})) {}

  create(value: Partial<T>): T {
    return { ...this.defaults(), ...value } as T;
  }

  save(value: Partial<T>): Promise<T> {
    const existing = value.id ? this.rows.find((r) => r.id === value.id) : null;
    if (existing) {
      Object.assign(existing, value, { updatedAt: new Date() });
      return Promise.resolve({ ...existing });
    }
    const row = {
      id: randomUUID(),
      createdAt: new Date(),
      updatedAt: new Date(),
      ...value,
    } as T;
    this.rows.push(row);
    return Promise.resolve({ ...row });
  }

  private withRelations(row: T, relations?: string[]): T {
    const copy = { ...row };
    for (const name of relations ?? []) {
      const resolve = this.relations[name];
      if (resolve) (copy as Row)[name] = resolve(row);
    }
    return copy;
  }

  private filter(options: { where?: Row | Row[] } = {}): T[] {
    const where = options.where;
    const list = Array.isArray(where)
      ? this.rows.filter((r) => where.some((w) => matches(r, w)))
      : this.rows.filter((r) => matches(r, where));
    return list;
  }

  find(
    options: {
      where?: Row | Row[];
      relations?: string[];
      order?: Record<string, 'ASC' | 'DESC'>;
      take?: number;
    } = {},
  ): Promise<T[]> {
    let list = this.filter(options);
    const [orderKey, direction] = Object.entries(options.order ?? {})[0] ?? [];
    if (orderKey) {
      list = [...list].sort((a, b) => {
        const at = (row: T) => new Date(row[orderKey] as Date).getTime();
        const diff = at(a) - at(b);
        return direction === 'DESC' ? -diff : diff;
      });
    }
    if (options.take) list = list.slice(0, options.take);
    return Promise.resolve(
      list.map((r) => this.withRelations(r, options.relations)),
    );
  }

  findOne(options: {
    where?: Row | Row[];
    relations?: string[];
  }): Promise<T | null> {
    const row = this.filter(options)[0];
    return Promise.resolve(
      row ? this.withRelations(row, options.relations) : null,
    );
  }

  /** Insert or update by the given key columns (like ON CONFLICT). */
  upsert(value: Partial<T>, keys: string[]): Promise<void> {
    const existing = this.rows.find((r) =>
      keys.every((k) => r[k] === (value as Row)[k]),
    );
    if (existing) Object.assign(existing, value, { updatedAt: new Date() });
    else this.rows.push({ updatedAt: new Date(), ...value } as T);
    return Promise.resolve();
  }

  count(options: { where?: Row } = {}): Promise<number> {
    return Promise.resolve(this.filter(options).length);
  }

  update(where: Row, changes: Partial<T>): Promise<{ affected: number }> {
    const hit = this.rows.filter((r) => matches(r, where));
    for (const row of hit) {
      Object.assign(row, changes);
    }
    return Promise.resolve({ affected: hit.length });
  }

  delete(where: Row): Promise<void> {
    this.rows = this.rows.filter((r) => !matches(r, where));
    return Promise.resolve();
  }

  createQueryBuilder() {
    // Only the legacy-chat count in SupportTicketsService.list.
    let organizationId: string | undefined;
    const builder = {
      select: () => builder,
      addSelect: () => builder,
      where: (_: string, params: { organizationId: string }) => {
        organizationId = params.organizationId;
        return builder;
      },
      getRawOne: () => {
        const list = this.rows.filter(
          (r) => r.organizationId === organizationId,
        );
        return Promise.resolve({
          count: list.length,
          last: list.length ? list[list.length - 1].createdAt : null,
        });
      },
    };
    return builder;
  }
}

// ---------------------------------------------------------------- Zammad

export interface FakeArticle {
  id: number;
  ticket_id: number;
  created_at: string;
  sender: string;
  type: string;
  internal: boolean;
  from?: string;
  body: string;
  content_type: string;
  attachments: {
    id: number;
    filename: string;
    size: string;
    preferences: Record<string, string>;
  }[];
}

/** Request bodies the fake understands (tickets, articles, state). */
export interface FakeBody {
  title?: string;
  customer_id?: string;
  tags?: string;
  state?: string;
  ticket_id?: number;
  sender?: string;
  type?: string;
  body?: string;
  content_type?: string;
  internal?: boolean;
  attachments?: FakeUpload[];
  article?: {
    sender: string;
    type: string;
    body: string;
    content_type: string;
    internal: boolean;
    attachments?: FakeUpload[];
  };
}

export interface FakeUpload {
  filename: string;
  data: string;
  'mime-type': string;
}

export interface FakeTicket {
  id: number;
  number: string;
  title: string;
  state: string;
  customer_id: string;
  tags?: string;
  created_at: string;
  updated_at: string;
}

/**
 * Fake Zammad REST API. `outage` answers 503; `dropResponses` performs
 * writes but fails the response (simulates a timeout after sending).
 */
export class FakeZammad {
  tickets = new Map<number, FakeTicket>();
  articles = new Map<number, FakeArticle[]>();
  files = new Map<number, Buffer>();
  calls: { method: string; path: string; body?: FakeBody; auth?: string }[] =
    [];
  outage = false;
  dropResponses = 0;
  private nextTicket = 1;
  private nextArticle = 100;
  private nextFile = 900;

  readonly config: ZammadConfig = {
    enabled: true,
    baseUrl: 'https://zammad.test/api/v1',
    token: 'secret-token',
    group: 'OpenEOS',
    appTag: 'openeos-chat',
    formTag: 'openeos-formular',
    agentUrl: 'https://zammad.test',
    timeoutMs: 1000,
    webhookSecret: 'hook-secret',
  };

  client(): ZammadClient {
    return new ZammadClient(this.config, this.fetch);
  }

  /** Ticket created in Zammad directly (e.g. for another organization). */
  seedTicket(title: string, customer = 'someone@example.org'): FakeTicket {
    const ticket = this.insertTicket({
      title,
      customer_id: `guess:${customer}`,
    });
    this.addArticle(ticket.id, {
      sender: 'Customer',
      type: 'web',
      body: 'Erste Nachricht',
      content_type: 'text/plain',
    });
    return ticket;
  }

  addArticle(
    ticketId: number,
    fields: Partial<FakeArticle> & { attachments?: FakeArticle['attachments'] },
  ): FakeArticle {
    const article: FakeArticle = {
      id: this.nextArticle++,
      ticket_id: ticketId,
      created_at: new Date().toISOString(),
      sender: 'Customer',
      type: 'web',
      internal: false,
      body: '',
      content_type: 'text/plain',
      attachments: [],
      ...fields,
    };
    this.articles.get(ticketId)!.push(article);
    const ticket = this.tickets.get(ticketId);
    if (ticket) ticket.updated_at = new Date().toISOString();
    return article;
  }

  /** Files sent with a new ticket or article, as Zammad would store them. */
  private uploads(list: FakeUpload[] | undefined) {
    return (list ?? []).map((u) =>
      this.file(u.filename, u['mime-type'], Buffer.from(u.data, 'base64')),
    );
  }

  file(filename: string, type: string, data: Buffer, cid?: string) {
    const id = this.nextFile++;
    this.files.set(id, data);
    return {
      id,
      filename,
      size: String(data.length),
      preferences: {
        'Content-Type': type,
        ...(cid ? { 'Content-ID': cid } : {}),
      },
    };
  }

  private insertTicket(input: {
    title: string;
    customer_id: string;
    tags?: string;
  }): FakeTicket {
    const id = this.nextTicket++;
    const ticket: FakeTicket = {
      id,
      number: String(30000 + id),
      title: input.title,
      state: 'new',
      customer_id: input.customer_id,
      tags: input.tags,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    this.tickets.set(id, ticket);
    this.articles.set(id, []);
    return ticket;
  }

  fetch: FetchLike = (input, init = {}) => {
    try {
      return Promise.resolve(this.handle(input, init));
    } catch (error) {
      return Promise.reject(error as Error);
    }
  };

  private handle(input: string, init: RequestInit): Response {
    const url = new URL(input);
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = init.method ?? 'GET';
    const body: FakeBody | undefined =
      typeof init.body === 'string'
        ? (JSON.parse(init.body) as FakeBody)
        : undefined;
    const auth = (init.headers as Record<string, string>)?.Authorization;
    this.calls.push({ method, path, body, auth });

    if (auth !== `Token token=${this.config.token}`) {
      return json(401, { error: 'auth' });
    }
    if (this.outage) return json(503, { error: 'down' });

    const respond = (status: number, value: unknown) => {
      if (method !== 'GET' && this.dropResponses > 0) {
        this.dropResponses -= 1;
        const error = new Error('The operation was aborted due to timeout');
        error.name = 'TimeoutError';
        throw error;
      }
      return json(status, value);
    };

    let m: RegExpExecArray | null;
    if (method === 'POST' && path === '/tickets') {
      const ticket = this.insertTicket({
        title: body!.title!,
        customer_id: body!.customer_id!,
        tags: body!.tags,
      });
      const article = body!.article!;
      this.addArticle(ticket.id, {
        sender: article.sender,
        type: article.type,
        body: article.body,
        content_type: article.content_type,
        internal: article.internal,
        attachments: this.uploads(article.attachments),
      });
      return respond(201, ticket);
    }
    if (method === 'GET' && path === '/tickets') {
      const list = [...this.tickets.values()];
      return json(
        200,
        url.searchParams.get('order_by') === 'desc' ? list.reverse() : list,
      );
    }
    if ((m = /^\/tickets\/(\d+)$/.exec(path))) {
      const ticket = this.tickets.get(Number(m[1]));
      if (!ticket) return json(404, {});
      if (method === 'PUT') {
        ticket.state = body!.state!;
        ticket.updated_at = new Date().toISOString();
        return respond(200, ticket);
      }
      return json(200, ticket);
    }
    if (method === 'POST' && path === '/ticket_articles') {
      const ticketId = body!.ticket_id!;
      if (!this.tickets.has(ticketId)) return json(422, {});
      return respond(
        201,
        this.addArticle(ticketId, {
          sender: body!.sender,
          type: body!.type,
          body: body!.body,
          content_type: body!.content_type,
          internal: body!.internal,
          attachments: this.uploads(body!.attachments),
        }),
      );
    }
    if ((m = /^\/ticket_articles\/by_ticket\/(\d+)$/.exec(path))) {
      const list = this.articles.get(Number(m[1]));
      return list ? json(200, list) : json(404, {});
    }
    if ((m = /^\/ticket_attachment\/(\d+)\/(\d+)\/(\d+)$/.exec(path))) {
      const data = this.files.get(Number(m[3]));
      if (!data) return json(404, {});
      return new Response(data, {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    }
    return json(404, {});
  }
}

function json(status: number, value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
