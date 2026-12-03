import { CONTEXT_SEPARATOR } from '../zammad/zammad-content';

const TITLE_MAX = 120;
const TITLE_SNIPPET = 60;

/** First line(s) of a message, shortened for a ticket title. */
export function messageSnippet(message: string, max = TITLE_SNIPPET): string {
  const flat = message.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/** `<prefix>: <subject or start of the message>`, at most 120 characters. */
export function buildTicketTitle(
  parts: (string | null | undefined)[],
  message: string,
  subject?: string | null,
): string {
  const lead = parts
    .map((p) => p?.replace(/\s+/g, ' ').trim())
    .filter((p): p is string => Boolean(p));
  const tail = subject?.trim()
    ? messageSnippet(subject, 80)
    : messageSnippet(message);
  const title = [...lead, tail].join(': ');
  return title.length > TITLE_MAX
    ? `${title.slice(0, TITLE_MAX - 1).trimEnd()}…`
    : title;
}

/**
 * The user's message plus a context block for the support team. Empty
 * values are left out; values are single-line so nobody can forge further
 * context lines through a form field.
 */
export function buildArticleBody(
  message: string,
  context: [label: string, value: string | null | undefined][],
): string {
  const lines = context
    .map(([label, value]) => [label, value?.replace(/\s+/g, ' ').trim()])
    .filter(([, value]) => Boolean(value))
    .map(([label, value]) => `${label}: ${value}`);
  return `${message.trim()}${CONTEXT_SEPARATOR}${lines.join('\n')}`;
}

/** `Referenz: <uuid>` — finds the ticket again after an uncertain create. */
export const REFERENCE_LABEL = 'Referenz';
export function referenceLine(ticketId: string): string {
  return `${REFERENCE_LABEL}: ${ticketId}`;
}

/** Text of a buffered reply (`{ body }`). */
export function outboxReplyText(payload: Record<string, unknown>): string {
  return typeof payload.body === 'string' ? payload.body : '';
}

/** Full article text (incl. context) of a buffered new ticket. */
export function outboxCreateText(payload: Record<string, unknown>): string {
  const article = payload.article as { body?: unknown } | undefined;
  return typeof article?.body === 'string' ? article.body : '';
}
