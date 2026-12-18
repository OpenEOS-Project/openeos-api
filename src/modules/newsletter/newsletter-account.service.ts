import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import { DeploymentService } from '../../common/services/deployment.service';
import { NewsletterTopicConsent, User } from '../../database/entities';
import {
  isTopicSubscribed,
  NEWSLETTER_TOPICS,
  newsletterOneClickUrl,
  type NewsletterSource,
  type NewsletterTopic,
} from './newsletter-topics';
import {
  newsletterUnsubscribeToken,
  newsletterUnsubscribeUrl,
} from './newsletter-token';

export interface NewsletterTopicStatus {
  topic: NewsletterTopic;
  subscribed: boolean;
  /** Letzte Einwilligung (bleibt nach dem Widerruf als Nachweis stehen). */
  optedInAt: Date | null;
  optInSource: NewsletterSource | null;
  /** Letzter Widerruf. */
  optedOutAt: Date | null;
  optOutSource: NewsletterSource | null;
}

export interface NewsletterStatus {
  topics: NewsletterTopicStatus[];
  /** Mindestens ein Thema abonniert. */
  subscribed: boolean;
  /** Juengste Einwilligung ueber alle Themen (fuer aeltere Oberflaechen). */
  consentedAt: Date | null;
  /** Juengster Widerruf ueber alle Themen. */
  withdrawnAt: Date | null;
  /** Ohne bestaetigte Adresse wirkt die Einwilligung noch nicht. */
  emailVerified: boolean;
  /** Den einmaligen Hinweis nach der Anmeldung zeigen? */
  promptPending: boolean;
  promptDismissedAt: Date | null;
}

type Consent = Pick<
  NewsletterTopicConsent,
  'topic' | 'optedInAt' | 'optInSource' | 'optedOutAt' | 'optOutSource'
>;

function latest(dates: (Date | null)[]): Date | null {
  return dates.reduce<Date | null>(
    (max, d) => (d && (!max || new Date(d) > new Date(max)) ? d : max),
    null,
  );
}

/**
 * Wer bekommt den einmaligen Hinweis? Nur Konten mit bestaetigter
 * Adresse, die sich noch nie entschieden haben (kein Eintrag zu irgendeinem
 * Thema) und ihn nicht weggeklickt haben. Geloeschte und deaktivierte
 * Konten nie.
 */
export function newsletterPromptPending(
  user: Pick<
    User,
    'emailVerifiedAt' | 'newsletterPromptDismissedAt' | 'deletedAt' | 'isActive'
  >,
  consents: readonly unknown[],
): boolean {
  return (
    !!user.emailVerifiedAt &&
    !user.newsletterPromptDismissedAt &&
    !user.deletedAt &&
    user.isActive !== false &&
    consents.length === 0
  );
}

/**
 * Newsletter-Einwilligungen eines Kontos je Thema (Datenschutzerklaerung
 * 4.5, 13.3): erteilen und widerrufen in den Kontoeinstellungen bzw. im
 * einmaligen Hinweis, widerrufen ueber den signierten Abmeldelink. Je Thema
 * bleiben Zeitpunkt und Herkunft von Einwilligung und Widerruf stehen.
 * Versendet wird (noch) nichts.
 */
@Injectable()
export class NewsletterAccountService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(NewsletterTopicConsent)
    private readonly consentRepository: Repository<NewsletterTopicConsent>,
    private readonly configService: ConfigService,
    @Optional() private readonly deployment?: DeploymentService,
  ) {}

  private get secret(): string {
    return this.configService.get<string>('jwt.secret') ?? '';
  }

  /**
   * Eigene Installationen verschicken keinen Newsletter von LUXCODE —
   * dort fragt der Hinweis nicht nach.
   */
  private status(user: User, consents: Consent[]): NewsletterStatus {
    const status = NewsletterAccountService.status(user, consents);
    if (this.deployment?.isSelfHosted) status.promptPending = false;
    return status;
  }

  static status(user: User, consents: Consent[]): NewsletterStatus {
    const byTopic = new Map(consents.map((c) => [c.topic, c]));
    const topics = NEWSLETTER_TOPICS.map((topic): NewsletterTopicStatus => {
      const c = byTopic.get(topic);
      return {
        topic,
        subscribed: c ? isTopicSubscribed(c) : false,
        optedInAt: c?.optedInAt ?? null,
        optInSource: c?.optInSource ?? null,
        optedOutAt: c?.optedOutAt ?? null,
        optOutSource: c?.optOutSource ?? null,
      };
    });
    return {
      topics,
      subscribed: topics.some((t) => t.subscribed),
      consentedAt: latest(topics.map((t) => t.optedInAt)),
      withdrawnAt: latest(topics.map((t) => t.optedOutAt)),
      emailVerified: !!user.emailVerifiedAt,
      promptPending: newsletterPromptPending(user, consents),
      promptDismissedAt: user.newsletterPromptDismissedAt ?? null,
    };
  }

  private consents(userId: string): Promise<NewsletterTopicConsent[]> {
    return this.consentRepository.find({ where: { userId } });
  }

  async get(userId: string): Promise<NewsletterStatus> {
    const user = await this.userRepository.findOneOrFail({
      where: { id: userId },
    });
    return this.status(user, await this.consents(userId));
  }

  /**
   * Themen setzen. Nur echte Aenderungen schreiben einen Zeitpunkt:
   * „an“ fuer ein schon abonniertes Thema laesst die alte Einwilligung
   * stehen. `prompt` vermerkt zugleich den Hinweis als beantwortet.
   */
  async set(
    userId: string,
    wanted: Partial<Record<NewsletterTopic, boolean>>,
    source: 'settings' | 'prompt' | 'registration' = 'settings',
  ): Promise<NewsletterStatus> {
    const user = await this.userRepository.findOneOrFail({
      where: { id: userId },
    });
    const existing = await this.consents(userId);
    await this.apply(userId, existing, wanted, source);
    if (source === 'prompt' && !user.newsletterPromptDismissedAt) {
      user.newsletterPromptDismissedAt = new Date();
      await this.userRepository.update(user.id, {
        newsletterPromptDismissedAt: user.newsletterPromptDismissedAt,
      });
    }
    return this.status(user, await this.consents(userId));
  }

  /** Hinweis weggeklickt („Nicht jetzt“): erscheint nie wieder. */
  async dismissPrompt(userId: string): Promise<NewsletterStatus> {
    const user = await this.userRepository.findOneOrFail({
      where: { id: userId },
    });
    if (!user.newsletterPromptDismissedAt) {
      user.newsletterPromptDismissedAt = new Date();
      await this.userRepository.update(user.id, {
        newsletterPromptDismissedAt: user.newsletterPromptDismissedAt,
      });
    }
    return this.status(user, await this.consents(userId));
  }

  /**
   * Abmelden ueber den Link: einzelne Themen oder alle. Wiederholbar; ein
   * geloeschtes Konto ist kein Fehler (der Link verraet nichts).
   */
  async unsubscribe(
    userId: string,
    topics: readonly NewsletterTopic[],
  ): Promise<{ topic: NewsletterTopic; subscribed: boolean }[]> {
    const user = await this.userRepository.findOne({
      where: { id: userId, deletedAt: IsNull() },
    });
    if (!user)
      return NEWSLETTER_TOPICS.map((topic) => ({ topic, subscribed: false }));
    const existing = await this.consents(userId);
    await this.apply(
      userId,
      existing,
      Object.fromEntries(topics.map((t) => [t, false])),
      'unsubscribe_link',
    );
    return this.publicTopics(userId);
  }

  /** Stand je Thema fuer die Abmeldeseite (ohne Zeitpunkte). */
  async publicTopics(
    userId: string,
  ): Promise<{ topic: NewsletterTopic; subscribed: boolean }[]> {
    const user = await this.userRepository.findOne({
      where: { id: userId, deletedAt: IsNull() },
    });
    const consents = user ? await this.consents(userId) : [];
    return NewsletterAccountService.status(
      user ?? ({} as User),
      consents,
    ).topics.map(({ topic, subscribed }) => ({ topic, subscribed }));
  }

  private async apply(
    userId: string,
    existing: NewsletterTopicConsent[],
    wanted: Partial<Record<NewsletterTopic, boolean>>,
    source: NewsletterSource,
  ): Promise<void> {
    const now = new Date();
    for (const topic of NEWSLETTER_TOPICS) {
      const want = wanted[topic];
      if (want === undefined) continue;
      const row = existing.find((c) => c.topic === topic);
      const current = row ? isTopicSubscribed(row) : false;
      if (want === current) continue;
      if (want && row) {
        await this.consentRepository.update(row.id, {
          optedInAt: now,
          optInSource: source,
        });
      } else if (want) {
        await this.insertOrUpdate(userId, topic, now, source);
      } else if (row) {
        await this.consentRepository.update(row.id, {
          optedOutAt: now,
          optOutSource: source,
        });
      }
    }
  }

  /** Doppelklick: zwei Anfragen legen dieselbe Zeile an — dann aktualisieren. */
  private async insertOrUpdate(
    userId: string,
    topic: NewsletterTopic,
    now: Date,
    source: NewsletterSource,
  ): Promise<void> {
    try {
      await this.consentRepository.insert({
        userId,
        topic,
        optedInAt: now,
        optInSource: source,
      });
    } catch (error) {
      if ((error as { code?: string }).code !== '23505') throw error;
      await this.consentRepository.update(
        { userId, topic },
        { optedInAt: now, optInSource: source },
      );
    }
  }

  /** Abmeldelink (App-Seite) fuer kuenftige Newsletter-Mails. */
  unsubscribeUrl(userId: string, topic?: NewsletterTopic): string {
    const appUrl =
      this.configService.get<string>('APP_URL') || 'https://app.openeos.de';
    return newsletterUnsubscribeUrl(appUrl, userId, this.secret, topic);
  }

  /** Ziel fuer `List-Unsubscribe` (One-Click-POST direkt an die API). */
  oneClickUrl(userId: string, topic?: NewsletterTopic): string {
    const apiUrl =
      this.configService.get<string>('API_PUBLIC_URL') ||
      'https://api.openeos.de';
    return newsletterOneClickUrl(
      apiUrl,
      newsletterUnsubscribeToken(userId, this.secret),
      topic,
    );
  }

  /** Fuer Fehlermeldungen der Abmeldeseite. */
  static invalidToken(): BadRequestException {
    return new BadRequestException({
      code: ErrorCodes.VALIDATION_ERROR,
      reason: ErrorReasons.NEWSLETTER_TOKEN_INVALID,
      message: 'Dieser Abmeldelink ist ungültig.',
    });
  }
}
