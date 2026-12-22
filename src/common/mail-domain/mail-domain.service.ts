import { Injectable, Logger, Optional, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { promises as dns } from 'dns';
import { domainToASCII } from 'url';

/** Der Teil von `dns.promises.Resolver`, den die Pruefung braucht. */
export type MailDomainResolver = Pick<
  dns.Resolver,
  'resolveMx' | 'resolve4' | 'resolve6'
>;
export const MAIL_DOMAIN_RESOLVER = Symbol('MAIL_DOMAIN_RESOLVER');

/** `unknown`: keine verlaessliche Antwort (Zeitlimit, SERVFAIL, offline). */
export type MailDomainVerdict = 'accepts' | 'refuses' | 'unknown';

const QUERY_TIMEOUT_MS = 1000;
/** Obergrenze fuer alle Abfragen zusammen; danach gilt `unknown`. */
const TOTAL_TIMEOUT_MS = 2500;
const ACCEPTS_TTL_MS = 60 * 60 * 1000;
/** Kuerzer: ein gerade erst eingerichteter Mailempfang soll bald gelten. */
const REFUSES_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 1000;

const errorCode = (error: unknown) => (error as { code?: string }).code;

/**
 * Kann eine Domain ueberhaupt E-Mails empfangen?
 *
 * Nein bei: Domain gibt es nicht (NXDOMAIN), Null-MX (RFC 7505, `MX 0 .`),
 * MX nur auf `localhost`, weder MX noch A/AAAA. Alles Unklare zaehlt nicht
 * als Nein — ein gestoerter Namensserver darf niemanden aussperren. Das
 * Ergebnis haengt nur an der Domain, nie daran, ob es ein Konto gibt.
 */
@Injectable()
export class MailDomainService {
  private readonly logger = new Logger(MailDomainService.name);
  private readonly resolver: MailDomainResolver;
  private readonly cache = new Map<
    string,
    { verdict: MailDomainVerdict; until: number }
  >();

  constructor(
    private readonly config: ConfigService,
    @Optional() @Inject(MAIL_DOMAIN_RESOLVER) resolver?: MailDomainResolver,
  ) {
    this.resolver =
      resolver ?? new dns.Resolver({ timeout: QUERY_TIMEOUT_MS, tries: 1 });
  }

  /** Muss eine Registrierung mit dieser Adresse abgelehnt werden? */
  async refuses(email: string): Promise<boolean> {
    if (this.config.get<boolean>('registration.checkMailDomain') !== true) {
      return false;
    }
    const domain = domainToASCII(email.slice(email.lastIndexOf('@') + 1));
    if (!domain) return false;
    const exempt =
      this.config.get<string[]>('registration.mailDomainExempt') ?? [];
    if (exempt.includes(domain)) return false;
    return (await this.check(domain)) === 'refuses';
  }

  async check(domain: string): Promise<MailDomainVerdict> {
    const cached = this.cache.get(domain);
    if (cached && cached.until > Date.now()) return cached.verdict;

    const verdict = await this.withTimeout(this.lookup(domain));
    if (verdict === 'unknown') {
      this.logger.warn('Mail domain check without a result, address accepted');
      return verdict;
    }
    if (this.cache.size >= CACHE_MAX_ENTRIES) {
      this.cache.delete(this.cache.keys().next().value as string);
    }
    this.cache.set(domain, {
      verdict,
      until:
        Date.now() + (verdict === 'accepts' ? ACCEPTS_TTL_MS : REFUSES_TTL_MS),
    });
    return verdict;
  }

  private async withTimeout(
    lookup: Promise<MailDomainVerdict>,
  ): Promise<MailDomainVerdict> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<MailDomainVerdict>((resolve) => {
      timer = setTimeout(() => resolve('unknown'), TOTAL_TIMEOUT_MS);
    });
    try {
      return await Promise.race([lookup, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async lookup(domain: string): Promise<MailDomainVerdict> {
    // Punkt am Ende: vollstaendiger Name, keine Suchdomains des Servers.
    const name = `${domain}.`;
    try {
      const records = await this.resolver.resolveMx(name);
      if (records.length > 0) {
        return records.every((r) => isNowhere(r.exchange))
          ? 'refuses'
          : 'accepts';
      }
    } catch (error) {
      if (errorCode(error) === 'ENOTFOUND') return 'refuses';
      if (errorCode(error) !== 'ENODATA') return 'unknown';
    }
    // Ohne MX gilt die Adresse des Namens selbst (RFC 5321, 5.1).
    const [v4, v6] = await Promise.all([
      this.hasAddress(() => this.resolver.resolve4(name)),
      this.hasAddress(() => this.resolver.resolve6(name)),
    ]);
    if (v4 === true || v6 === true) return 'accepts';
    return v4 === false && v6 === false ? 'refuses' : 'unknown';
  }

  private async hasAddress(
    query: () => Promise<string[]>,
  ): Promise<boolean | null> {
    try {
      return (await query()).length > 0;
    } catch (error) {
      const code = errorCode(error);
      return code === 'ENODATA' || code === 'ENOTFOUND' ? false : null;
    }
  }
}

/** Null-MX (`.`, von Node als leerer Name geliefert) oder `localhost`. */
function isNowhere(exchange: string): boolean {
  const host = exchange.replace(/\.$/, '').toLowerCase();
  return host === '' || host === 'localhost';
}
