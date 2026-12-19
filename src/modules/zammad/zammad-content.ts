import sanitizeHtml from 'sanitize-html';

import type { ZammadArticle, ZammadAttachment } from './zammad.types';

/** Separator between the user's message and the meta block OpenEOS adds. */
export const CONTEXT_SEPARATOR = '\n\n-- Kontext --\n';

/** The user's own words, without the context block appended for the support team. */
export function stripContextBlock(body: string): string {
  const index = body.indexOf(CONTEXT_SEPARATOR);
  return (index >= 0 ? body.slice(0, index) : body).trimEnd();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Plain text → HTML paragraphs with line breaks; everything escaped. */
export function plainTextToHtml(text: string): string {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  return paragraphs
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br />')}</p>`)
    .join('');
}

const ALLOWED_TAGS = [
  'p',
  'br',
  'div',
  'span',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'strike',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'pre',
  'code',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'img',
];

function isQuoteOrSignature(attribs: Record<string, string>): boolean {
  if ((attribs.type ?? '').toLowerCase() === 'cite') return true;
  if ('data-signature' in attribs) return true;
  const className = attribs.class ?? '';
  return /(^|\s)(gmail_quote|moz-cite-prefix|yahoo_quoted|OutlookMessageHeader)(\s|$)/i.test(
    className,
  );
}

/**
 * Finds the attachment an inline image points to: Zammad's own
 * `/ticket_attachment/<ticket>/<article>/<attachment>` link or a
 * `cid:` reference from the original email.
 */
function resolveImageAttachment(
  src: string,
  article: Pick<ZammadArticle, 'id' | 'ticket_id' | 'attachments'>,
): ZammadAttachment | null {
  const attachments = article.attachments ?? [];
  const direct = /\/ticket_attachment\/(\d+)\/(\d+)\/(\d+)/.exec(src);
  if (direct) {
    const [, ticketId, articleId, attachmentId] = direct.map(Number);
    if (ticketId !== article.ticket_id || articleId !== article.id) {
      return null;
    }
    return attachments.find((a) => a.id === attachmentId) ?? null;
  }
  if (/^cid:/i.test(src)) {
    const cid = src.slice(4).replace(/^<|>$/g, '').toLowerCase();
    return (
      attachments.find((a) => {
        const contentId = String(a.preferences?.['Content-ID'] ?? '')
          .replace(/^<|>$/g, '')
          .toLowerCase();
        return contentId !== '' && contentId === cid;
      }) ?? null
    );
  }
  return null;
}

/**
 * Article body → HTML that is safe to render in the browser.
 *
 * Strict allowlist: no styles, classes, scripts, forms or event handlers;
 * links only http(s)/mailto and open in a new tab. Quoted earlier mails
 * and Zammad signatures are dropped — the history already shows the
 * earlier messages. Images only from the article's own attachments: they
 * get `data-attachment-id` instead of `src` and the app loads them through
 * the authorized proxy; external images (tracking pixels) are removed.
 */
export function renderArticleHtml(article: ZammadArticle): string {
  const isHtml = (article.content_type ?? '').toLowerCase().includes('html');
  if (!isHtml) {
    const text =
      article.sender === 'Customer'
        ? stripContextBlock(article.body ?? '')
        : (article.body ?? '');
    return plainTextToHtml(text);
  }

  return sanitizeHtml(article.body ?? '', {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href', 'target', 'rel'],
      img: ['data-attachment-id', 'alt'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesAppliedToAttributes: ['href'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: {
          ...(attribs.href ? { href: attribs.href } : {}),
          target: '_blank',
          rel: 'noopener noreferrer nofollow',
        },
      }),
      img: (tagName, attribs) => {
        const attachment = resolveImageAttachment(attribs.src ?? '', article);
        const next: Record<string, string> = attachment
          ? {
              'data-attachment-id': String(attachment.id),
              alt: attribs.alt ?? attachment.filename ?? '',
            }
          : {};
        return { tagName, attribs: next };
      },
    },
    exclusiveFilter: (frame) =>
      isQuoteOrSignature(frame.attribs) ||
      (frame.tag === 'img' && !frame.attribs['data-attachment-id']),
  }).trim();
}

/** Ids of attachments shown inline in the body (not listed separately). */
export function inlineAttachmentIds(html: string): Set<number> {
  const ids = new Set<number>();
  for (const match of html.matchAll(/data-attachment-id="(\d+)"/g)) {
    ids.add(Number(match[1]));
  }
  return ids;
}

/**
 * Short plain-text excerpt of an article (for notification mails): the
 * sanitized HTML without tags, quotes and signatures already removed.
 */
export function articlePreview(article: ZammadArticle, max = 400): string {
  const html = renderArticleHtml(article)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|pre)>/gi, '\n');
  const text = sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
