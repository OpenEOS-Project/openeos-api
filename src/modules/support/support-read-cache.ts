import { Inject, Injectable, Logger, Optional } from '@nestjs/common';

import { REDIS_CLIENT } from '../../common/redis/redis.constants';
import type { RedisClient } from '../../common/redis/redis.constants';
import type { ZammadArticle, ZammadTicket } from '../zammad/zammad.types';

interface Entry<T> {
  value: T;
  /** When the value was read from Zammad (ms). */
  fetchedAt: number;
  expiresAt: number;
}

/** A cached value with the time it was read from Zammad. */
export interface Fetched<T> {
  value: T;
  fetchedAt: Date;
}

/** Ticket state: list views poll; a few seconds of delay are fine. */
export const TICKET_TTL_MS = 30_000;
/** Article history: a little fresher, it is what users wait for. */
export const ARTICLES_TTL_MS = 15_000;
const MAX_ENTRIES = 2_000;
/** Invalidation marks live a little longer than the longest entry. */
const MARK_TTL_MS = 60_000;

type MarkClient = Pick<RedisClient, 'get' | 'set'>;

/**
 * Short-lived in-memory cache for Zammad reads, per API instance. Keeps
 * polling clients (and several members of one organization) from hitting
 * Zammad for every request.
 *
 * Writes invalidate the affected ticket on every instance: the local
 * entry is dropped, and a mark in Redis (`openeos:support:inv:<id>` = time
 * of the write) makes the other instances treat older entries as misses.
 * Without Redis (tests) or when it is unreachable, only the local entry
 * goes — callers additionally compare `fetchedAt` with the stored state
 * before writing (see SupportTicketsService).
 */
@Injectable()
export class SupportReadCache {
  private readonly logger = new Logger(SupportReadCache.name);
  private readonly tickets = new Map<number, Entry<ZammadTicket>>();
  private readonly articles = new Map<number, Entry<ZammadArticle[]>>();
  private readonly inflight = new Map<string, Promise<Entry<unknown>>>();

  constructor(
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: MarkClient,
  ) {}

  async ticket(
    id: number,
    load: () => Promise<ZammadTicket>,
    now = Date.now(),
  ): Promise<ZammadTicket> {
    return (await this.ticketEntry(id, load, now)).value;
  }

  async ticketEntry(
    id: number,
    load: () => Promise<ZammadTicket>,
    now = Date.now(),
  ): Promise<Fetched<ZammadTicket>> {
    return this.read(this.tickets, `t:${id}`, id, TICKET_TTL_MS, load, now);
  }

  async articleList(
    id: number,
    load: () => Promise<ZammadArticle[]>,
    now = Date.now(),
  ): Promise<ZammadArticle[]> {
    return (await this.articleEntry(id, load, now)).value;
  }

  async articleEntry(
    id: number,
    load: () => Promise<ZammadArticle[]>,
    now = Date.now(),
  ): Promise<Fetched<ZammadArticle[]>> {
    return this.read(this.articles, `a:${id}`, id, ARTICLES_TTL_MS, load, now);
  }

  /** Drops the ticket here and marks it as changed for the other instances. */
  async invalidateTicket(id: number, at = Date.now()): Promise<void> {
    this.tickets.delete(id);
    this.articles.delete(id);
    if (!this.redis) return;
    try {
      await this.redis.set(this.markKey(id), String(at), {
        expiration: { type: 'PX', value: MARK_TTL_MS },
      });
    } catch (error) {
      this.logger.debug(
        `Support cache mark for ${id} not set: ${(error as Error).message}`,
      );
    }
  }

  private markKey(id: number): string {
    return `openeos:support:inv:${id}`;
  }

  /** Was the ticket changed (on any instance) after `fetchedAt`? */
  private async changedSince(id: number, fetchedAt: number): Promise<boolean> {
    if (!this.redis) return false;
    try {
      const raw = await this.redis.get(this.markKey(id));
      const mark = Number(raw ?? 0);
      return Number.isFinite(mark) && mark >= fetchedAt;
    } catch {
      return false;
    }
  }

  private async read<T>(
    map: Map<number, Entry<T>>,
    key: string,
    id: number,
    ttl: number,
    load: () => Promise<T>,
    now: number,
  ): Promise<Fetched<T>> {
    const hit = map.get(id);
    if (
      hit &&
      hit.expiresAt > now &&
      !(await this.changedSince(id, hit.fetchedAt))
    ) {
      return { value: hit.value, fetchedAt: new Date(hit.fetchedAt) };
    }

    // Concurrent requests for the same ticket share one call.
    const running = this.inflight.get(key) as Promise<Entry<T>> | undefined;
    const entry = await (running ?? this.load(map, key, id, ttl, load));
    return { value: entry.value, fetchedAt: new Date(entry.fetchedAt) };
  }

  private load<T>(
    map: Map<number, Entry<T>>,
    key: string,
    id: number,
    ttl: number,
    load: () => Promise<T>,
  ): Promise<Entry<T>> {
    const fetchedAt = Date.now();
    const promise = load()
      .then((value) => {
        if (map.size >= MAX_ENTRIES) map.clear();
        const entry = { value, fetchedAt, expiresAt: Date.now() + ttl };
        map.set(id, entry);
        return entry;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, promise as Promise<Entry<unknown>>);
    return promise;
  }
}
