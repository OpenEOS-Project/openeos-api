import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type {
  NewsletterSubscriber,
  NewsletterTopicConsent,
  User,
} from '../../database/entities';
import {
  NewsletterAccountService,
  newsletterPromptPending,
} from './newsletter-account.service';
import { NewsletterSubscriptionService } from './newsletter-subscription.service';
import {
  hashConfirmToken,
  newConfirmToken,
  newsletterSubscriberToken,
  newsletterSubscriberUnsubscribeUrl,
  newsletterUnsubscribeToken,
  newsletterUnsubscribeUrl,
  verifyNewsletterToken,
  verifyNewsletterUnsubscribeToken,
} from './newsletter-token';
import {
  isTopicSubscribed,
  newsletterListUnsubscribeHeaders,
  newsletterOneClickUrl,
  normalizeTopics,
} from './newsletter-topics';

const USER = '0b6f8a2e-3c1d-4e5f-9a7b-1c2d3e4f5a6b';
const SUB = '9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
const SECRET = 'test-secret';
const t = (d: string) => new Date(d);

describe('newsletter tokens', () => {
  it('round-trips account tokens and rejects tampering or a different secret', () => {
    const token = newsletterUnsubscribeToken(USER, SECRET);
    expect(verifyNewsletterUnsubscribeToken(token, SECRET)).toBe(USER);
    expect(verifyNewsletterToken(token, SECRET)).toEqual({
      kind: 'account',
      id: USER,
    });
    expect(verifyNewsletterUnsubscribeToken(token, 'other')).toBeNull();
    const other = '1b6f8a2e-3c1d-4e5f-9a7b-1c2d3e4f5a6b';
    expect(
      verifyNewsletterUnsubscribeToken(
        `${other}.${token.split('.')[1]}`,
        SECRET,
      ),
    ).toBeNull();
    expect(verifyNewsletterUnsubscribeToken(`${token}x`, SECRET)).toBeNull();
    expect(verifyNewsletterUnsubscribeToken('garbage', SECRET)).toBeNull();
    expect(verifyNewsletterUnsubscribeToken(undefined, SECRET)).toBeNull();
    expect(verifyNewsletterUnsubscribeToken([token, token], SECRET)).toBeNull();
  });

  it('keeps subscriber and account tokens apart', () => {
    const sub = newsletterSubscriberToken(SUB, SECRET);
    expect(sub.startsWith('s.')).toBe(true);
    expect(verifyNewsletterToken(sub, SECRET)).toEqual({
      kind: 'subscriber',
      id: SUB,
    });
    // Ein Konto-Token wird nicht zum Website-Token und umgekehrt.
    expect(verifyNewsletterUnsubscribeToken(sub, SECRET)).toBeNull();
    const accountSig = newsletterUnsubscribeToken(SUB, SECRET).split('.')[1];
    expect(verifyNewsletterToken(`s.${SUB}.${accountSig}`, SECRET)).toBeNull();
    expect(verifyNewsletterToken(`x.${SUB}.${accountSig}`, SECRET)).toBeNull();
  });

  it('builds links for app and website with optional topic', () => {
    expect(newsletterUnsubscribeUrl('https://app.example/', USER, SECRET)).toBe(
      `https://app.example/newsletter/abmelden?token=${encodeURIComponent(newsletterUnsubscribeToken(USER, SECRET))}`,
    );
    expect(
      newsletterUnsubscribeUrl('https://app.example', USER, SECRET, 'tips'),
    ).toMatch(/&topic=tips$/);
    const token = encodeURIComponent(newsletterSubscriberToken(SUB, SECRET));
    expect(
      newsletterSubscriberUnsubscribeUrl(
        'https://site.example/',
        'de',
        SUB,
        SECRET,
      ),
    ).toBe(`https://site.example/newsletter/abmelden?token=${token}`);
    expect(
      newsletterSubscriberUnsubscribeUrl(
        'https://site.example',
        'en',
        SUB,
        SECRET,
        'seasonal',
      ),
    ).toBe(
      `https://site.example/en/newsletter/abmelden?token=${token}&topic=seasonal`,
    );
  });

  it('confirm tokens are random and only their hash is comparable', () => {
    const a = newConfirmToken();
    const b = newConfirmToken();
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashConfirmToken(a.token));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hash).not.toContain(a.token);
  });
});

describe('newsletter topics', () => {
  it('normalizes topics into fixed order without duplicates or unknowns', () => {
    expect(normalizeTopics(['seasonal', 'x', 'releases', 'seasonal'])).toEqual([
      'releases',
      'seasonal',
    ]);
  });

  it('is subscribed only with a consent newer than the withdrawal', () => {
    expect(isTopicSubscribed({ optedInAt: null, optedOutAt: null })).toBe(
      false,
    );
    expect(
      isTopicSubscribed({ optedInAt: t('2026-01-01'), optedOutAt: null }),
    ).toBe(true);
    expect(
      isTopicSubscribed({
        optedInAt: t('2026-01-01'),
        optedOutAt: t('2026-02-01'),
      }),
    ).toBe(false);
    expect(
      isTopicSubscribed({
        optedInAt: t('2026-03-01'),
        optedOutAt: t('2026-02-01'),
      }),
    ).toBe(true);
  });

  it('builds RFC 8058 one-click headers pointing at the API', () => {
    const url = newsletterOneClickUrl('https://api.example/', 'tok.en', 'tips');
    expect(url).toBe(
      'https://api.example/api/public/newsletter/unsubscribe?token=tok.en&topic=tips',
    );
    expect(
      newsletterListUnsubscribeHeaders(url, 'abmelden@example.org'),
    ).toEqual({
      'List-Unsubscribe': `<${url}>, <mailto:abmelden@example.org?subject=unsubscribe>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(() =>
      newsletterListUnsubscribeHeaders('http://evil.example/x'),
    ).toThrow();
  });
});

describe('newsletterPromptPending', () => {
  const verified = {
    emailVerifiedAt: t('2026-01-01'),
    newsletterPromptDismissedAt: null,
    deletedAt: null,
    isActive: true,
  } as unknown as User;

  it('asks verified users who never decided and never dismissed', () => {
    expect(newsletterPromptPending(verified, [])).toBe(true);
  });

  it('never asks unverified, dismissed, deleted or decided users', () => {
    expect(
      newsletterPromptPending(
        { ...verified, emailVerifiedAt: null } as User,
        [],
      ),
    ).toBe(false);
    expect(
      newsletterPromptPending(
        { ...verified, newsletterPromptDismissedAt: t('2026-02-01') } as User,
        [],
      ),
    ).toBe(false);
    expect(
      newsletterPromptPending(
        { ...verified, deletedAt: t('2026-02-01') } as User,
        [],
      ),
    ).toBe(false);
    expect(
      newsletterPromptPending({ ...verified, isActive: false } as User, []),
    ).toBe(false);
    // Auch ein alter Widerruf ist eine Entscheidung.
    expect(newsletterPromptPending(verified, [{ topic: 'releases' }])).toBe(
      false,
    );
  });
});

/** Kleiner Speicher fuer Einwilligungen, wie das TypeORM-Repository. */
function consentStore(initial: Partial<NewsletterTopicConsent>[] = []) {
  const rows = initial.map((r, i) => ({
    id: `c${i}`,
    userId: USER,
    subscriberId: null,
    requestedAt: null,
    optedInAt: null,
    optInSource: null,
    optedOutAt: null,
    optOutSource: null,
    ...r,
  })) as NewsletterTopicConsent[];
  const repo = {
    rows,
    find: jest.fn(() => Promise.resolve(rows.map((r) => ({ ...r })))),
    insert: jest.fn((row: Partial<NewsletterTopicConsent>) => {
      rows.push({
        id: `c${rows.length}`,
        subscriberId: null,
        requestedAt: null,
        optedOutAt: null,
        optOutSource: null,
        ...row,
      } as NewsletterTopicConsent);
      return Promise.resolve();
    }),
    update: jest.fn((id: string, patch: Partial<NewsletterTopicConsent>) => {
      Object.assign(rows.find((r) => r.id === id)!, patch);
      return Promise.resolve();
    }),
  };
  return repo;
}

describe('NewsletterAccountService', () => {
  function setup(
    user: Partial<User>,
    consents: Partial<NewsletterTopicConsent>[] = [],
    selfHosted = false,
  ) {
    const stored = {
      id: USER,
      emailVerifiedAt: t('2026-01-01'),
      newsletterPromptDismissedAt: null,
      deletedAt: null,
      isActive: true,
      ...user,
    } as User;
    const users = {
      findOneOrFail: jest.fn(() => Promise.resolve(stored)),
      findOne: jest.fn(() => Promise.resolve(stored)),
      update: jest.fn((_id: string, patch: Partial<User>) => {
        Object.assign(stored, patch);
        return Promise.resolve();
      }),
    };
    const store = consentStore(consents);
    const config = new ConfigService({ jwt: { secret: SECRET } });
    const service = new NewsletterAccountService(
      users as never,
      store as never,
      config,
      { isSelfHosted: selfHosted } as never,
    );
    return { service, stored, store, users };
  }

  it('returns all three topics with proof and the prompt state', async () => {
    const { service } = setup({}, [
      {
        topic: 'releases',
        optedInAt: t('2026-03-01'),
        optInSource: 'registration',
      },
    ]);
    const status = await service.get(USER);
    expect(status.topics.map((x) => [x.topic, x.subscribed])).toEqual([
      ['releases', true],
      ['tips', false],
      ['seasonal', false],
    ]);
    expect(status.topics[0].optInSource).toBe('registration');
    expect(status.subscribed).toBe(true);
    expect(status.consentedAt).toEqual(t('2026-03-01'));
    expect(status.promptPending).toBe(false);
  });

  it('records opt-in and opt-out per topic with source, keeping the old proof', async () => {
    const consented = t('2026-03-01');
    const { service, store } = setup({}, [
      { topic: 'releases', optedInAt: consented, optInSource: 'registration' },
    ]);
    const status = await service.set(USER, { releases: false, tips: true });
    const releases = store.rows.find((r) => r.topic === 'releases')!;
    expect(releases.optedInAt).toBe(consented);
    expect(releases.optedOutAt).toBeInstanceOf(Date);
    expect(releases.optOutSource).toBe('settings');
    const tips = store.rows.find((r) => r.topic === 'tips')!;
    expect(tips.optInSource).toBe('settings');
    expect(status.topics.map((x) => x.subscribed)).toEqual([
      false,
      true,
      false,
    ]);
  });

  it('does not touch timestamps when nothing changes', async () => {
    const consented = t('2026-03-01');
    const { service, store } = setup({}, [
      { topic: 'tips', optedInAt: consented, optInSource: 'settings' },
    ]);
    await service.set(USER, { tips: true, seasonal: false });
    expect(store.update).not.toHaveBeenCalled();
    expect(store.insert).not.toHaveBeenCalled();
  });

  it('answering the prompt records the source and closes the prompt for good', async () => {
    const { service, stored, store } = setup({});
    expect((await service.get(USER)).promptPending).toBe(true);
    const status = await service.set(
      USER,
      { releases: false, tips: true, seasonal: false },
      'prompt',
    );
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].optInSource).toBe('prompt');
    expect(stored.newsletterPromptDismissedAt).toBeInstanceOf(Date);
    expect(status.promptPending).toBe(false);
  });

  it('dismissing the prompt stores the time once', async () => {
    const { service, stored, users } = setup({});
    await service.dismissPrompt(USER);
    const first = stored.newsletterPromptDismissedAt;
    expect(first).toBeInstanceOf(Date);
    await service.dismissPrompt(USER);
    expect(users.update).toHaveBeenCalledTimes(1);
    expect(stored.newsletterPromptDismissedAt).toBe(first);
  });

  it('never prompts on self-hosted installations', async () => {
    const { service } = setup({}, [], true);
    expect((await service.get(USER)).promptPending).toBe(false);
  });

  it('unsubscribes single topics or all via link with source unsubscribe_link', async () => {
    const { service, store } = setup({}, [
      {
        topic: 'releases',
        optedInAt: t('2026-03-01'),
        optInSource: 'settings',
      },
      { topic: 'tips', optedInAt: t('2026-03-01'), optInSource: 'settings' },
    ]);
    let topics = await service.unsubscribe(USER, ['tips']);
    expect(topics.filter((x) => x.subscribed).map((x) => x.topic)).toEqual([
      'releases',
    ]);
    expect(store.rows.find((r) => r.topic === 'tips')!.optOutSource).toBe(
      'unsubscribe_link',
    );
    topics = await service.unsubscribe(USER, ['releases', 'tips', 'seasonal']);
    expect(topics.every((x) => !x.subscribed)).toBe(true);
    // Wiederholt: keine neuen Zeitpunkte.
    const calls = store.update.mock.calls.length;
    await service.unsubscribe(USER, ['releases', 'tips', 'seasonal']);
    expect(store.update.mock.calls.length).toBe(calls);
  });

  it('builds the one-click URL against the API', () => {
    const { service } = setup({});
    expect(service.oneClickUrl(USER, 'seasonal')).toMatch(
      /^https:\/\/api\.openeos\.de\/api\/public\/newsletter\/unsubscribe\?token=.+&topic=seasonal$/,
    );
  });
});

describe('NewsletterSubscriptionService', () => {
  /** Transaktion mit einfachem Speicher fuer Anmeldungen und Themen. */
  function setup(
    options: {
      subscriber?: Partial<NewsletterSubscriber>;
      consents?: Partial<NewsletterTopicConsent>[];
      allow?: boolean;
    } = {},
  ) {
    const subscribers: NewsletterSubscriber[] = options.subscriber
      ? [
          {
            id: SUB,
            email: 'a@example.org',
            locale: 'de',
            status: 'pending',
            confirmTokenHash: null,
            confirmTokenExpiresAt: null,
            requestedAt: null,
            confirmedAt: null,
            unsubscribedAt: null,
            ...options.subscriber,
          } as NewsletterSubscriber,
        ]
      : [];
    const consents = consentStore(
      (options.consents ?? []).map((c) => ({
        userId: null,
        subscriberId: SUB,
        ...c,
      })),
    );
    const isSub = (target: unknown) =>
      (target as { name?: string }).name === 'NewsletterSubscriber';
    const match = (
      row: Record<string, unknown>,
      where: Record<string, unknown>,
    ) => Object.entries(where).every(([k, v]) => row[k] === v);
    const manager = {
      query: jest.fn((_sql: string, [email, locale]: string[]) => {
        if (!subscribers.some((s) => s.email === email)) {
          subscribers.push({
            id: SUB,
            email,
            locale,
            status: 'pending',
            confirmTokenHash: null,
            confirmTokenExpiresAt: null,
            requestedAt: null,
            confirmedAt: null,
            unsubscribedAt: null,
          } as NewsletterSubscriber);
        }
        return Promise.resolve([]);
      }),
      findOneOrFail: jest.fn(
        (_t: unknown, { where }: { where: Record<string, unknown> }) =>
          Promise.resolve(subscribers.find((s) => match(s as never, where))!),
      ),
      findOne: jest.fn(
        (_t: unknown, { where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            subscribers.find((s) => match(s as never, where)) ?? null,
          ),
      ),
      find: jest.fn(() => consents.find()),
      insert: jest.fn((_t: unknown, row: Partial<NewsletterTopicConsent>) =>
        consents.insert(row),
      ),
      update: jest.fn((target: unknown, id: string, patch: object) => {
        if (isSub(target)) {
          Object.assign(subscribers.find((s) => s.id === id)!, patch);
          return Promise.resolve();
        }
        return consents.update(id, patch);
      }),
      delete: jest.fn((_t: unknown, id: string) => {
        consents.rows.splice(
          consents.rows.findIndex((r) => r.id === id),
          1,
        );
        return Promise.resolve();
      }),
    };
    const dataSource = {
      transaction: jest.fn((fn: (m: typeof manager) => unknown) => fn(manager)),
    };
    const email = {
      sendNewsletterConfirmationEmail: jest.fn(() => Promise.resolve(true)),
    };
    const limits = {
      allow: jest.fn(() => Promise.resolve(options.allow ?? true)),
    };
    const config = new ConfigService({
      jwt: { secret: SECRET },
      legal: { siteUrl: 'https://site.example' },
    });
    const service = new NewsletterSubscriptionService(
      {} as never,
      consents as never,
      dataSource as never,
      email as never,
      config,
      limits as never,
    );
    return { service, subscribers, consents, email, limits };
  }

  const dto = (over: object = {}) => ({
    email: 'a@example.org',
    topics: ['tips', 'releases'] as ('tips' | 'releases')[],
    locale: 'de' as const,
    consent: true,
    startedAt: Date.now() - 10_000,
    ...over,
  });

  it('stores a pending signup with hashed token and sends the confirmation mail', async () => {
    const { service, subscribers, consents, email } = setup();
    await service.subscribe(dto());
    expect(subscribers).toHaveLength(1);
    const [s] = subscribers;
    expect(s.status).toBe('pending');
    expect(s.confirmTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(s.confirmTokenExpiresAt!.getTime()).toBeGreaterThan(
      Date.now() + 6 * 24 * 3600 * 1000,
    );
    expect(
      consents.rows.map((r) => [r.topic, !!r.requestedAt, r.optedInAt ?? null]),
    ).toEqual([
      ['releases', true, null],
      ['tips', true, null],
    ]);
    const mail = email.sendNewsletterConfirmationEmail.mock
      .calls[0] as unknown as [{ confirmUrl: string; topicLabels: string[] }];
    expect(mail[0].confirmUrl).toMatch(
      /^https:\/\/site\.example\/newsletter\/bestaetigen\?token=/,
    );
    expect(mail[0].topicLabels).toEqual([
      'Neue Funktionen & Releases',
      'Tipps & Ratgeber',
    ]);
    const token = decodeURIComponent(mail[0].confirmUrl.split('token=')[1]);
    expect(hashConfirmToken(token)).toBe(s.confirmTokenHash);
  });

  it('drops honeypot and too-fast submissions silently', async () => {
    const { service, subscribers, email } = setup();
    await service.subscribe(dto({ website: 'http://spam' }));
    await service.subscribe(dto({ startedAt: Date.now() }));
    expect(subscribers).toHaveLength(0);
    expect(email.sendNewsletterConfirmationEmail).not.toHaveBeenCalled();
  });

  it('sends no mail past the per-address limit but answers the same', async () => {
    const { service, email } = setup({ allow: false });
    await expect(service.subscribe(dto())).resolves.toBeUndefined();
    expect(email.sendNewsletterConfirmationEmail).not.toHaveBeenCalled();
  });

  it('sends nothing for topics that are already confirmed', async () => {
    const { service, email } = setup({
      subscriber: { status: 'confirmed', confirmedAt: t('2026-01-01') },
      consents: [
        {
          topic: 'releases',
          optedInAt: t('2026-01-01'),
          optInSource: 'website',
        },
        { topic: 'tips', optedInAt: t('2026-01-01'), optInSource: 'website' },
      ],
    });
    await service.subscribe(dto());
    expect(email.sendNewsletterConfirmationEmail).not.toHaveBeenCalled();
  });

  it('confirms pending topics once and returns a manage token', async () => {
    const { token, hash } = newConfirmToken();
    const { service, subscribers, consents } = setup({
      subscriber: {
        confirmTokenHash: hash,
        confirmTokenExpiresAt: new Date(Date.now() + 3600_000),
      },
      consents: [{ topic: 'seasonal', requestedAt: t('2026-12-01') }],
    });
    const result = await service.confirm(token);
    expect(result.topics).toEqual(['seasonal']);
    expect(verifyNewsletterToken(result.manageToken, SECRET)).toEqual({
      kind: 'subscriber',
      id: SUB,
    });
    expect(consents.rows[0].optInSource).toBe('website');
    expect(subscribers[0].status).toBe('confirmed');
    expect(subscribers[0].confirmedAt).toBeInstanceOf(Date);
    expect(subscribers[0].confirmTokenHash).toBeNull();
    await expect(service.confirm(token)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects expired confirmation links', async () => {
    const { token, hash } = newConfirmToken();
    const { service } = setup({
      subscriber: {
        confirmTokenHash: hash,
        confirmTokenExpiresAt: new Date(Date.now() - 1000),
      },
      consents: [{ topic: 'tips', requestedAt: t('2026-12-01') }],
    });
    await expect(service.confirm(token)).rejects.toMatchObject({
      response: { reason: 'NEWSLETTER_CONFIRM_INVALID' },
    });
  });

  it('unsubscribes per topic and marks the signup unsubscribed when nothing is left', async () => {
    const { service, subscribers, consents } = setup({
      subscriber: { status: 'confirmed', confirmedAt: t('2026-01-01') },
      consents: [
        {
          topic: 'releases',
          optedInAt: t('2026-01-01'),
          optInSource: 'website',
        },
        { topic: 'tips', optedInAt: t('2026-01-01'), optInSource: 'website' },
      ],
    });
    let topics = await service.unsubscribe(SUB, ['tips']);
    expect(topics.filter((x) => x.subscribed).map((x) => x.topic)).toEqual([
      'releases',
    ]);
    expect(subscribers[0].status).toBe('confirmed');
    topics = await service.unsubscribe(SUB, ['releases', 'tips', 'seasonal']);
    expect(topics.some((x) => x.subscribed)).toBe(false);
    expect(subscribers[0].status).toBe('unsubscribed');
    expect(
      consents.rows.every((r) => r.optOutSource === 'unsubscribe_link'),
    ).toBe(true);
  });
});
