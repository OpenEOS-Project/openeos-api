/**
 * Newsletter-Themen. Jede Einwilligung gilt fuer genau ein Thema
 * (Art. 7 DSGVO: fuer den bestimmten Fall); Pflichtmitteilungen
 * (Abrechnung, Sicherheit, TSE, Aenderungen der Rechtstexte, Konto) sind
 * kein Thema und brauchen keine Einwilligung.
 */
export const NEWSLETTER_TOPICS = ['releases', 'tips', 'seasonal'] as const;
export type NewsletterTopic = (typeof NEWSLETTER_TOPICS)[number];

export const NEWSLETTER_TOPIC_LABELS: Record<
  NewsletterTopic,
  { de: string; en: string }
> = {
  releases: { de: 'Neue Funktionen & Releases', en: 'New features & releases' },
  tips: { de: 'Tipps & Ratgeber', en: 'Tips & guides' },
  seasonal: { de: 'Saison-Erinnerungen', en: 'Seasonal reminders' },
};

/**
 * Woher eine Einwilligung bzw. ein Widerruf kam (Nachweis):
 * registration = Haken bei der Registrierung, settings = Kontoeinstellungen,
 * prompt = einmaliger Hinweis nach der Anmeldung, website = Anmeldung auf
 * openeos.de (Double-Opt-in), unsubscribe_link = Abmeldelink aus einer Mail.
 * `null` nur bei Altdaten, deren Herkunft nicht mehr feststeht.
 */
export const NEWSLETTER_SOURCES = [
  'registration',
  'settings',
  'prompt',
  'website',
  'unsubscribe_link',
] as const;
export type NewsletterSource = (typeof NEWSLETTER_SOURCES)[number];

export function isNewsletterTopic(value: unknown): value is NewsletterTopic {
  return (
    typeof value === 'string' &&
    (NEWSLETTER_TOPICS as readonly string[]).includes(value)
  );
}

/** Eindeutig, in fester Reihenfolge, Unbekanntes faellt weg. */
export function normalizeTopics(values: readonly unknown[]): NewsletterTopic[] {
  const wanted = new Set(values.filter(isNewsletterTopic));
  return NEWSLETTER_TOPICS.filter((topic) => wanted.has(topic));
}

/**
 * Ein Thema ist abonniert, wenn es eine Einwilligung ohne spaeteren
 * Widerruf gibt. Beide Zeitpunkte bleiben als Nachweis stehen.
 */
export function isTopicSubscribed(consent: {
  optedInAt: Date | null;
  optedOutAt: Date | null;
}): boolean {
  if (!consent.optedInAt) return false;
  if (!consent.optedOutAt) return true;
  return (
    new Date(consent.optedOutAt).getTime() <
    new Date(consent.optedInAt).getTime()
  );
}

/**
 * Kopfzeilen fuer kuenftige Newsletter-Mails (RFC 2369 und RFC 8058
 * „One-Click“): Mailprogramme zeigen dann einen eigenen Abmelden-Knopf
 * und schicken ein POST an `oneClickUrl`. Die Adresse muss deshalb direkt
 * die API treffen (`/api/public/newsletter/unsubscribe?token=…`), nicht
 * die Seite in der App bzw. auf der Website. `mailto` ist optional.
 */
export function newsletterListUnsubscribeHeaders(
  oneClickUrl: string,
  mailto?: string,
): Record<'List-Unsubscribe' | 'List-Unsubscribe-Post', string> {
  if (
    !/^https:\/\//i.test(oneClickUrl) &&
    !/^http:\/\/localhost/i.test(oneClickUrl)
  ) {
    throw new Error('List-Unsubscribe braucht eine HTTPS-Adresse');
  }
  const targets = [`<${oneClickUrl}>`];
  if (mailto) targets.push(`<mailto:${mailto}?subject=unsubscribe>`);
  return {
    'List-Unsubscribe': targets.join(', '),
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

/** Adresse fuer den One-Click-POST (API, nicht App/Website). */
export function newsletterOneClickUrl(
  apiBaseUrl: string,
  token: string,
  topic?: NewsletterTopic,
): string {
  const params = new URLSearchParams({ token });
  if (topic) params.set('topic', topic);
  return `${apiBaseUrl.replace(/\/+$/, '')}/api/public/newsletter/unsubscribe?${params.toString()}`;
}
