import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

import type { NewsletterTopic } from './newsletter-topics';

/**
 * Abmeldelinks fuer kuenftige Newsletter-Mails (Datenschutzerklaerung 13.3).
 *
 * - Konto: `<userId>.<Signatur>` (Format seit api #117, unveraendert).
 * - Website-Anmeldung: `s.<subscriberId>.<Signatur>`.
 *
 * HMAC-SHA256 mit einem aus `JWT_SECRET` abgeleiteten Schluessel, je Art
 * ein eigener Zweck. Ohne Ablauf, damit der Link in jeder alten Mail
 * funktioniert; das Versandwerkzeug kann ihn jederzeit neu berechnen, ohne
 * etwas zu speichern. Ein Token kann nur abmelden (einzelne Themen oder
 * alle) und den Stand anzeigen, nie anmelden. Das Thema steht deshalb
 * ungesigniert als eigener Parameter (`&topic=`) im Link.
 */
const PURPOSE_USER = 'openeos:newsletter-unsubscribe:v1';
const PURPOSE_SUBSCRIBER = 'openeos:newsletter-subscriber-unsubscribe:v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type NewsletterRecipient =
  | { kind: 'account'; id: string }
  | { kind: 'subscriber'; id: string };

function signature(purpose: string, id: string, secret: string): Buffer {
  return createHmac('sha256', `${purpose}:${secret}`)
    .update(id.toLowerCase())
    .digest();
}

function matches(sig: string, expected: Buffer): boolean {
  let given: Buffer;
  try {
    given = Buffer.from(sig, 'base64url');
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function newsletterUnsubscribeToken(
  userId: string,
  secret: string,
): string {
  return `${userId.toLowerCase()}.${signature(PURPOSE_USER, userId, secret).toString('base64url')}`;
}

export function newsletterSubscriberToken(
  subscriberId: string,
  secret: string,
): string {
  return `s.${subscriberId.toLowerCase()}.${signature(PURPOSE_SUBSCRIBER, subscriberId, secret).toString('base64url')}`;
}

/** Empfaenger aus einem gueltigen Token, sonst `null`. */
export function verifyNewsletterToken(
  token: unknown,
  secret: string,
): NewsletterRecipient | null {
  // Query-Parameter koennen als Liste ankommen (?token=a&token=b).
  if (typeof token !== 'string' || !token || token.length > 200 || !secret) {
    return null;
  }
  const parts = token.trim().split('.');
  if (parts.length === 2) {
    const [id, sig] = parts;
    if (!id || !sig || !UUID.test(id)) return null;
    return matches(sig, signature(PURPOSE_USER, id, secret))
      ? { kind: 'account', id: id.toLowerCase() }
      : null;
  }
  if (parts.length === 3 && parts[0] === 's') {
    const [, id, sig] = parts;
    if (!id || !sig || !UUID.test(id)) return null;
    return matches(sig, signature(PURPOSE_SUBSCRIBER, id, secret))
      ? { kind: 'subscriber', id: id.toLowerCase() }
      : null;
  }
  return null;
}

/** Benutzer-ID aus einem gueltigen Konto-Token, sonst `null`. */
export function verifyNewsletterUnsubscribeToken(
  token: unknown,
  secret: string,
): string | null {
  const recipient = verifyNewsletterToken(token, secret);
  return recipient?.kind === 'account' ? recipient.id : null;
}

function withTopic(url: string, topic?: NewsletterTopic): string {
  return topic ? `${url}&topic=${topic}` : url;
}

/** Abmeldeseite in der App (Konten), fuer Mails. */
export function newsletterUnsubscribeUrl(
  appUrl: string,
  userId: string,
  secret: string,
  topic?: NewsletterTopic,
): string {
  const token = encodeURIComponent(newsletterUnsubscribeToken(userId, secret));
  return withTopic(
    `${appUrl.replace(/\/+$/, '')}/newsletter/abmelden?token=${token}`,
    topic,
  );
}

/** Pfad auf openeos.de; Englisch mit `/en`-Praefix, deutsche Slugs. */
export function websitePath(
  siteUrl: string,
  locale: 'de' | 'en',
  path: string,
): string {
  const prefix = locale === 'en' ? '/en' : '';
  return `${siteUrl.replace(/\/+$/, '')}${prefix}${path}`;
}

/** Abmeldeseite auf der Website (Anmeldungen ohne Konto), fuer Mails. */
export function newsletterSubscriberUnsubscribeUrl(
  siteUrl: string,
  locale: 'de' | 'en',
  subscriberId: string,
  secret: string,
  topic?: NewsletterTopic,
): string {
  const token = encodeURIComponent(
    newsletterSubscriberToken(subscriberId, secret),
  );
  return withTopic(
    `${websitePath(siteUrl, locale, '/newsletter/abmelden')}?token=${token}`,
    topic,
  );
}

/**
 * Bestaetigungs-Token (Double-Opt-in): zufaellig, gespeichert wird nur der
 * SHA-256-Hash. Einmal gueltig, laeuft ab.
 */
export function newConfirmToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashConfirmToken(token) };
}

export function hashConfirmToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
