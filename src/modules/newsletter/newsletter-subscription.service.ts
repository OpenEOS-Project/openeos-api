import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import {
  TARGET_LIMITS,
  TargetLimitService,
} from '../../common/rate-limit/target-limit.service';
import type { LegalConfig } from '../../config/legal.config';
import {
  NewsletterSubscriber,
  NewsletterTopicConsent,
} from '../../database/entities';
import { EmailService } from '../email/email.service';
import type { NewsletterSubscribeDto } from './dto';
import {
  hashConfirmToken,
  newConfirmToken,
  newsletterSubscriberToken,
  newsletterSubscriberUnsubscribeUrl,
  websitePath,
} from './newsletter-token';
import {
  isTopicSubscribed,
  NEWSLETTER_TOPIC_LABELS,
  NEWSLETTER_TOPICS,
  newsletterOneClickUrl,
  normalizeTopics,
  type NewsletterTopic,
} from './newsletter-topics';

/** Gueltigkeit des Bestaetigungslinks; danach loescht der Loeschlauf. */
export const NEWSLETTER_CONFIRM_DAYS = 7;

// Schneller abgeschickt gilt als automatisiert (wie das Kontaktformular).
const MIN_FILL_TIME_MS = 3000;

export interface PublicTopicState {
  topic: NewsletterTopic;
  subscribed: boolean;
}

/**
 * Newsletter-Anmeldung auf openeos.de ohne Konto, mit Double-Opt-in.
 *
 * Die Antwort ist immer dieselbe, egal ob die Adresse neu ist, schon
 * angemeldet, unbestaetigt oder zu einem Konto gehoert: Das Formular
 * verraet nicht, wer angemeldet ist. Schutz gegen Missbrauch: Honeypot,
 * Mindest-Ausfuellzeit, Rate-Limit je IP (Controller) sowie Grenzen je
 * Adresse und insgesamt fuer die Bestaetigungsmails.
 */
@Injectable()
export class NewsletterSubscriptionService {
  private readonly logger = new Logger(NewsletterSubscriptionService.name);

  constructor(
    @InjectRepository(NewsletterSubscriber)
    private readonly subscribers: Repository<NewsletterSubscriber>,
    @InjectRepository(NewsletterTopicConsent)
    private readonly consents: Repository<NewsletterTopicConsent>,
    private readonly dataSource: DataSource,
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
    @Optional() private readonly targetLimits?: TargetLimitService,
  ) {}

  private get secret(): string {
    return this.configService.get<string>('jwt.secret') ?? '';
  }

  private get siteUrl(): string {
    return (
      this.configService.get<LegalConfig>('legal')?.siteUrl ??
      'https://openeos.de'
    );
  }

  static readonly accepted = {
    message:
      'Fast geschafft: Wir haben dir eine E-Mail geschickt. Bestätige darin deine Anmeldung.',
  };

  async subscribe(dto: NewsletterSubscribeDto): Promise<void> {
    if (dto.website?.trim()) {
      this.logger.debug('Newsletter-Anmeldung verworfen: Honeypot befüllt');
      return;
    }
    if (Date.now() - dto.startedAt < MIN_FILL_TIME_MS) {
      this.logger.debug('Newsletter-Anmeldung verworfen: zu schnell');
      return;
    }
    const email = dto.email.trim().toLowerCase();
    const topics = normalizeTopics(dto.topics);
    const locale = dto.locale === 'en' ? 'en' : 'de';
    if (topics.length === 0) return;

    const now = new Date();
    const { token, hash } = newConfirmToken();
    const expiresAt = new Date(
      now.getTime() + NEWSLETTER_CONFIRM_DAYS * 24 * 60 * 60 * 1000,
    );

    const pendingTopics = await this.dataSource.transaction(async (m) => {
      await m.query(
        `INSERT INTO newsletter_subscribers (email, locale, status)
         VALUES ($1, $2, 'pending')
         ON CONFLICT (email) DO NOTHING`,
        [email, locale],
      );
      const subscriber = await m.findOneOrFail(NewsletterSubscriber, {
        where: { email },
        lock: { mode: 'pessimistic_write' },
      });
      const existing = await m.find(NewsletterTopicConsent, {
        where: { subscriberId: subscriber.id },
      });
      // Schon abonnierte Themen brauchen keine neue Bestaetigung.
      const open = topics.filter((topic) => {
        const row = existing.find((c) => c.topic === topic);
        return !row || !isTopicSubscribed(row);
      });
      if (open.length === 0) return [];
      for (const topic of open) {
        const row = existing.find((c) => c.topic === topic);
        if (row) {
          await m.update(NewsletterTopicConsent, row.id, { requestedAt: now });
        } else {
          await m.insert(NewsletterTopicConsent, {
            subscriberId: subscriber.id,
            topic,
            requestedAt: now,
          });
        }
      }
      await m.update(NewsletterSubscriber, subscriber.id, {
        locale,
        requestedAt: now,
        confirmTokenHash: hash,
        confirmTokenExpiresAt: expiresAt,
      });
      return open;
    });

    if (pendingTopics.length === 0) return;
    if (!(await this.mailAllowed(email))) return;

    const confirmUrl = `${websitePath(this.siteUrl, locale, '/newsletter/bestaetigen')}?token=${encodeURIComponent(token)}`;
    // Ohne zu warten: Die Dauer der Antwort soll nichts ueber Abos sagen.
    void this.emailService
      .sendNewsletterConfirmationEmail({
        to: email,
        locale,
        confirmUrl,
        topicLabels: pendingTopics.map(
          (t) => NEWSLETTER_TOPIC_LABELS[t][locale],
        ),
        daysValid: NEWSLETTER_CONFIRM_DAYS,
      })
      .catch((error: Error) =>
        this.logger.error(`Newsletter confirmation failed: ${error.message}`),
      );
  }

  private async mailAllowed(email: string): Promise<boolean> {
    if (!this.targetLimits) return true;
    const perAddress = await this.targetLimits.allow(
      'newsletter-signup',
      email,
      TARGET_LIMITS.newsletterSignup,
    );
    if (!perAddress) return false;
    return this.targetLimits.allow(
      'newsletter-signup-total',
      'all',
      TARGET_LIMITS.newsletterSignupTotal,
    );
  }

  /**
   * Link aus der Bestaetigungsmail: alle angefragten Themen werden
   * abonniert, das Token ist danach verbraucht.
   */
  async confirm(
    token: string,
  ): Promise<{ topics: NewsletterTopic[]; manageToken: string }> {
    const invalid = () =>
      new BadRequestException({
        code: ErrorCodes.VALIDATION_ERROR,
        reason: ErrorReasons.NEWSLETTER_CONFIRM_INVALID,
        message:
          'Dieser Bestätigungslink ist ungültig oder abgelaufen. Melde dich einfach noch einmal an.',
      });
    if (typeof token !== 'string' || token.length < 20) throw invalid();
    const hash = hashConfirmToken(token.trim());
    const now = new Date();

    return this.dataSource.transaction(async (m) => {
      const subscriber = await m.findOne(NewsletterSubscriber, {
        where: { confirmTokenHash: hash },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !subscriber ||
        !subscriber.confirmTokenExpiresAt ||
        subscriber.confirmTokenExpiresAt.getTime() < now.getTime()
      ) {
        throw invalid();
      }
      const rows = await m.find(NewsletterTopicConsent, {
        where: { subscriberId: subscriber.id },
      });
      for (const row of rows) {
        const pending =
          !!row.requestedAt &&
          (!row.optedInAt || row.requestedAt > row.optedInAt) &&
          !isTopicSubscribed(row);
        if (!pending) continue;
        row.optedInAt = now;
        row.optInSource = 'website';
        await m.update(NewsletterTopicConsent, row.id, {
          optedInAt: now,
          optInSource: 'website',
        });
      }
      const topics = NEWSLETTER_TOPICS.filter((t) =>
        rows.some((r) => r.topic === t && isTopicSubscribed(r)),
      );
      await m.update(NewsletterSubscriber, subscriber.id, {
        status: topics.length > 0 ? 'confirmed' : subscriber.status,
        confirmedAt: subscriber.confirmedAt ?? now,
        confirmTokenHash: null,
        confirmTokenExpiresAt: null,
      });
      return {
        topics,
        manageToken: newsletterSubscriberToken(subscriber.id, this.secret),
      };
    });
  }

  async topicsOf(subscriberId: string): Promise<PublicTopicState[]> {
    const rows = await this.consents.find({ where: { subscriberId } });
    return NEWSLETTER_TOPICS.map((topic) => {
      const row = rows.find((r) => r.topic === topic);
      return { topic, subscribed: row ? isTopicSubscribed(row) : false };
    });
  }

  /** Abmelden ueber den Link; wiederholbar, unbekannte IDs sind kein Fehler. */
  async unsubscribe(
    subscriberId: string,
    topics: readonly NewsletterTopic[],
  ): Promise<PublicTopicState[]> {
    const now = new Date();
    await this.dataSource.transaction(async (m) => {
      const subscriber = await m.findOne(NewsletterSubscriber, {
        where: { id: subscriberId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!subscriber) return;
      const rows = await m.find(NewsletterTopicConsent, {
        where: { subscriberId },
      });
      for (const row of rows) {
        if (!topics.includes(row.topic)) continue;
        if (isTopicSubscribed(row)) {
          row.optedOutAt = now;
          await m.update(NewsletterTopicConsent, row.id, {
            optedOutAt: now,
            optOutSource: 'unsubscribe_link',
          });
        } else if (row.requestedAt && !row.optedInAt) {
          // Noch unbestaetigt: die Anfrage zu diesem Thema faellt weg.
          await m.delete(NewsletterTopicConsent, row.id);
          row.requestedAt = null;
        }
      }
      const anyLeft = rows.some((r) => isTopicSubscribed(r));
      if (!anyLeft && subscriber.status === 'confirmed') {
        await m.update(NewsletterSubscriber, subscriberId, {
          status: 'unsubscribed',
          unsubscribedAt: now,
          confirmTokenHash: null,
          confirmTokenExpiresAt: null,
        });
      }
    });
    return this.topicsOf(subscriberId);
  }

  /** Abmeldeseite auf der Website, fuer kuenftige Newsletter-Mails. */
  unsubscribeUrl(
    subscriber: Pick<NewsletterSubscriber, 'id' | 'locale'>,
    topic?: NewsletterTopic,
  ): string {
    return newsletterSubscriberUnsubscribeUrl(
      this.siteUrl,
      subscriber.locale,
      subscriber.id,
      this.secret,
      topic,
    );
  }

  /** Ziel fuer `List-Unsubscribe` (One-Click-POST direkt an die API). */
  oneClickUrl(subscriberId: string, topic?: NewsletterTopic): string {
    const apiUrl =
      this.configService.get<string>('API_PUBLIC_URL') ||
      'https://api.openeos.de';
    return newsletterOneClickUrl(
      apiUrl,
      newsletterSubscriberToken(subscriberId, this.secret),
      topic,
    );
  }
}
