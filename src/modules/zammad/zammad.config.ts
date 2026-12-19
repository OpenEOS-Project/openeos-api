export const ZAMMAD_CONFIG = Symbol('ZAMMAD_CONFIG');
/** Injection token for the HTTP function (tests pass a fake). */
export const ZAMMAD_FETCH = Symbol('ZAMMAD_FETCH');

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export interface ZammadConfig {
  /** Zammad is used only with URL and token. Otherwise: mail/chat as before. */
  enabled: boolean;
  /** Base URL including `/api/v1`, without trailing slash. */
  baseUrl: string;
  token: string;
  group: string;
  /** Tag for requests from the app. */
  appTag: string;
  /** Tag for requests from public forms (website). */
  formTag: string;
  /** Optional agent UI URL for links in the super-admin area. */
  agentUrl: string;
  timeoutMs: number;
  /**
   * Shared secret of the Zammad webhook (HMAC signature in
   * `X-Hub-Signature`). Empty: the webhook endpoint answers 404 and new
   * replies are found by polling only.
   */
  webhookSecret: string;
}

/** Accepts `https://host`, `https://host/` and `https://host/api/v1`. */
export function normalizeZammadBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return /\/api\/v1$/.test(trimmed) ? trimmed : `${trimmed}/api/v1`;
}

export function zammadConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): ZammadConfig {
  const baseUrl = normalizeZammadBaseUrl(env.ZAMMAD_URL ?? '');
  const token = (env.ZAMMAD_TOKEN ?? '').trim();
  const timeout = parseInt(env.ZAMMAD_TIMEOUT_MS ?? '', 10);
  return {
    enabled: Boolean(baseUrl && token),
    baseUrl,
    token,
    group: env.ZAMMAD_GROUP?.trim() || 'OpenEOS',
    appTag: env.ZAMMAD_TAG_APP?.trim() || 'openeos-chat',
    formTag: env.ZAMMAD_TAG_FORM?.trim() || 'openeos-formular',
    agentUrl: (env.ZAMMAD_AGENT_URL ?? '').trim().replace(/\/+$/, ''),
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 10_000,
    webhookSecret: (env.ZAMMAD_WEBHOOK_SECRET ?? '').trim(),
  };
}

/** Link to a ticket in the Zammad agent UI, or `null` without agent URL. */
export function zammadAgentTicketUrl(
  config: Pick<ZammadConfig, 'agentUrl'>,
  ticketId: number | null,
): string | null {
  if (!config.agentUrl || !ticketId) return null;
  return `${config.agentUrl}/#ticket/zoom/${ticketId}`;
}
