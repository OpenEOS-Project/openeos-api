import { Injectable } from '@nestjs/common';

import type { ZammadArticle, ZammadTicket } from '../zammad/zammad.types';

interface Entry<T> {
  value: T;
  expiresAt: number;
}

/** Ticket state: list views poll; a few seconds of delay are fine. */
export const TICKET_TTL_MS = 30_000;
/** Article history: a little fresher, it is what users wait for. */
export const ARTICLES_TTL_MS = 15_000;
const MAX_ENTRIES = 2_000;

/**
 * Short-lived in-memory cache for Zammad reads, per API instance. Keeps
 * polling clients (and several members of one organization) from hitting
 * Zammad for every request. Writes invalidate the affected ticket.
 */
@Injectable()
export class SupportReadCache {
  private readonly tickets = new Map<number, Entry<ZammadTicket>>();
  private readonly articles = new Map<number, Entry<ZammadArticle[]>>();
  private readonly inflight = new Map<string, Promise<unknown>>();

  async ticket(
    id: number,
    load: () => Promise<ZammadTicket>,
    now = Date.now(),
  ): Promise<ZammadTicket> {
    return this.read(this.tickets, `t:${id}`, id, TICKET_TTL_MS, load, now);
  }

  async articleList(
    id: number,
    load: () => Promise<ZammadArticle[]>,
    now = Date.now(),
  ): Promise<ZammadArticle[]> {
    return this.read(this.articles, `a:${id}`, id, ARTICLES_TTL_MS, load, now);
  }

  invalidateTicket(id: number): void {
    this.tickets.delete(id);
    this.articles.delete(id);
  }

  private async read<T>(
    map: Map<number, Entry<T>>,
    key: string,
    id: number,
    ttl: number,
    load: () => Promise<T>,
    now: number,
  ): Promise<T> {
    const hit = map.get(id);
    if (hit && hit.expiresAt > now) return hit.value;

    // Concurrent requests for the same ticket share one call.
    const running = this.inflight.get(key) as Promise<T> | undefined;
    if (running) return running;

    const promise = load()
      .then((value) => {
        if (map.size >= MAX_ENTRIES) map.clear();
        map.set(id, { value, expiresAt: Date.now() + ttl });
        return value;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, promise);
    return promise;
  }
}
