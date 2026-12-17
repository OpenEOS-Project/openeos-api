import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { CronLockService } from '../../common/redis/cron-lock.service';
import {
  REDIS_CLIENT,
  type RedisClient,
} from '../../common/redis/redis.constants';
import { errorMessageOf } from './provider/tse-provider.errors';
import { TseProvider } from './provider/tse-provider';
import { TseConfig } from './tse.config';
import { TseNotifyService } from './tse-notify.service';

/** Zuletzt gemeldeter Stand (Redis), damit nicht jeden Tag dieselbe Mail kommt. */
const STATE_KEY = 'openeos:tse:low-credit-warning';
/** Bleibt das Guthaben gleich niedrig, erinnert die Warnung so oft. */
const REMIND_AFTER_MS = 7 * 24 * 3600_000;

interface WarnedState {
  remaining: number;
  at: string;
}

export type CreditCheckOutcome =
  | 'disabled'
  | 'unsupported'
  | 'unknown'
  | 'ok'
  | 'warned'
  | 'already_warned'
  | 'failed';

/**
 * Taeglich: Guthaben beim TSE-Anbieter pruefen (Faehigkeit `credit_info`,
 * `GET /v1/credit` des Plugins) und den Betreiber warnen, wenn nur noch
 * `TSE_LOW_CREDIT_THRESHOLD` (Standard 5) oder weniger TSEs angelegt werden
 * koennen. Ohne Guthaben scheitert jede weitere Anlage endgueltig
 * (E_CREDIT_TOKEN_TSE_LIMIT_REACHED).
 *
 * Entprellt: eine Warnung je Stand; erneut nur, wenn das Guthaben weiter
 * sinkt oder nach 7 Tagen. Nach dem Auffuellen beginnt es von vorn.
 */
@Injectable()
export class TseCreditMonitorService {
  private readonly logger = new Logger(TseCreditMonitorService.name);

  constructor(
    private readonly config: TseConfig,
    private readonly provider: TseProvider,
    private readonly notify: TseNotifyService,
    private readonly cronLock: CronLockService,
    @Inject(REDIS_CLIENT)
    private readonly redis: Pick<RedisClient, 'get' | 'set' | 'del'>,
  ) {}

  @Cron('0 8 * * *', { name: 'tse-credit-check', timeZone: 'Europe/Berlin' })
  async creditCheckJob(): Promise<void> {
    if (!this.config.enabled) return;
    await this.cronLock.runExclusive('tse-credit-check', async () => {
      await this.check();
    });
  }

  async check(now = new Date()): Promise<CreditCheckOutcome> {
    if (!this.config.enabled) return 'disabled';
    const threshold = this.config.lowCreditThreshold;
    try {
      if (!(await this.provider.capabilities()).has('credit_info')) {
        return 'unsupported';
      }
      const credit = (await this.provider.creditInfo()).value;
      const remaining = credit.remainingTses;
      // null: unbekannt, negativ: unbegrenzt (z. B. simulierte TSE).
      if (remaining === null || remaining < 0) return 'unknown';
      if (remaining > threshold) {
        await this.redis.del(STATE_KEY);
        return 'ok';
      }
      const previous = await this.readState();
      if (
        previous &&
        remaining >= previous.remaining &&
        now.getTime() - new Date(previous.at).getTime() < REMIND_AFTER_MS
      ) {
        return 'already_warned';
      }
      const sent = await this.notify.notifyPlatformAdmins({
        subject:
          remaining === 0
            ? 'Cloud-TSE: Guthaben beim Anbieter aufgebraucht'
            : `Cloud-TSE: nur noch ${remaining} TSE-Anlagen möglich`,
        intro:
          remaining === 0
            ? 'Beim TSE-Anbieter ist kein Guthaben mehr für neue TSEs. Jede weitere Anlage scheitert, bis es aufgefüllt ist – Vereine ohne aktive TSE können dann kein Bargeld annehmen.'
            : `Beim TSE-Anbieter reicht das Guthaben nur noch für ${remaining} neue TSE${remaining === 1 ? '' : 's'} (Warnschwelle ${threshold}).`,
        rows: [
          ['Verbleibende TSE-Anlagen', String(remaining)],
          ['Warnschwelle (TSE_LOW_CREDIT_THRESHOLD)', String(threshold)],
          ['Status beim Anbieter', credit.state || '-'],
        ],
        todo: {
          title: 'Was du tun solltest',
          text: 'Guthaben beim TSE-Anbieter auffüllen. Diese Warnung kommt erneut, wenn das Guthaben weiter sinkt, sonst frühestens in 7 Tagen.',
        },
      });
      if (sent) {
        await this.redis.set(
          STATE_KEY,
          JSON.stringify({
            remaining,
            at: now.toISOString(),
          } satisfies WarnedState),
        );
      }
      this.logger.warn(
        `TSE provider credit low: ${remaining} TSE(s) left (threshold ${threshold})`,
      );
      return sent ? 'warned' : 'failed';
    } catch (error) {
      this.logger.error(`TSE credit check failed: ${errorMessageOf(error)}`);
      return 'failed';
    }
  }

  private async readState(): Promise<WarnedState | null> {
    const raw = await this.redis.get(STATE_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(String(raw)) as Partial<WarnedState>;
      return typeof parsed.remaining === 'number' &&
        typeof parsed.at === 'string'
        ? { remaining: parsed.remaining, at: parsed.at }
        : null;
    } catch {
      return null;
    }
  }
}
