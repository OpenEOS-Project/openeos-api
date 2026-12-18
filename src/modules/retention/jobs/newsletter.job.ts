import { daysBefore, monthsBefore } from '../retention.config';
import { affected } from '../retention-sql';
import type { RetentionJob, RetentionRunContext } from '../retention.types';

/**
 * Newsletter (Datenschutzerklaerung 4.5, Loeschkonzept „Newsletter-
 * Einwilligung“):
 *
 * - Anmeldungen auf der Website, die nie bestaetigt wurden:
 *   `RETENTION_NEWSLETTER_PENDING_DAYS` (7) Tage nach der Anmeldung.
 * - Unbestaetigte weitere Themen bestaetigter Anmeldungen ebenso; abgelaufene
 *   Bestaetigungs-Tokens werden geleert.
 * - Nachweis einer widerrufenen Einwilligung je Thema (Konto und Website):
 *   `RETENTION_NEWSLETTER_PROOF_MONTHS` (36) Monate nach dem Widerruf
 *   (Verjaehrung, § 195 BGB). Bei Konten bleibt vermerkt, dass der
 *   einmalige Hinweis beantwortet ist, damit er nicht wiederkommt.
 * - Website-Anmeldungen ohne verbliebenen Nachweis: ganz.
 *
 * Bestehende Einwilligungen bleiben, solange sie nicht widerrufen sind.
 * Geloeschte Konten verlieren ihre Eintraege schon beim Anonymisieren.
 */
export class NewsletterJob implements RetentionJob {
  readonly category = 'newsletter' as const;

  async run(ctx: RetentionRunContext): Promise<void> {
    const { manager, now, config } = ctx;
    const pendingCutoff = daysBefore(now, config.newsletterPendingDays);
    const proofCutoff = monthsBefore(now, config.newsletterProofMonths);

    ctx.removed(
      'pendingSubscribersDeleted',
      await affected(
        manager,
        `DELETE FROM newsletter_subscribers
          WHERE confirmed_at IS NULL
            AND COALESCE(requested_at, created_at) < $1`,
        [pendingCutoff],
      ),
    );

    ctx.removed(
      'pendingTopicsDeleted',
      await affected(
        manager,
        `DELETE FROM newsletter_topic_consents
          WHERE subscriber_id IS NOT NULL
            AND opted_in_at IS NULL
            AND requested_at < $1`,
        [pendingCutoff],
      ),
    );

    ctx.note(
      'expiredConfirmTokensCleared',
      await affected(
        manager,
        `UPDATE newsletter_subscribers
            SET confirm_token_hash = NULL, confirm_token_expires_at = NULL
          WHERE confirm_token_expires_at < $1`,
        [now],
      ),
    );

    // Widerrufen = Widerruf nicht aelter als die Einwilligung.
    const withdrawn = `opted_out_at IS NOT NULL
            AND (opted_in_at IS NULL OR opted_out_at >= opted_in_at)
            AND opted_out_at < $1
            AND (requested_at IS NULL OR requested_at < $2)`;

    await manager.query(
      `UPDATE users u
          SET newsletter_prompt_dismissed_at = c.opted_out_at
         FROM newsletter_topic_consents c
        WHERE c.user_id = u.id
          AND u.newsletter_prompt_dismissed_at IS NULL
          AND ${withdrawn.replace(/(opted_|requested_)/g, 'c.$1')}`,
      [proofCutoff, pendingCutoff],
    );

    ctx.removed(
      'withdrawnConsentsDeleted',
      await affected(
        manager,
        `DELETE FROM newsletter_topic_consents WHERE ${withdrawn}`,
        [proofCutoff, pendingCutoff],
      ),
    );

    ctx.removed(
      'unsubscribedSubscribersDeleted',
      await affected(
        manager,
        `DELETE FROM newsletter_subscribers s
          WHERE s.status = 'unsubscribed'
            AND NOT EXISTS (
              SELECT 1 FROM newsletter_topic_consents c
               WHERE c.subscriber_id = s.id
            )`,
      ),
    );
  }
}
