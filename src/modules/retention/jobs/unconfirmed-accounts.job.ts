import { Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import type { EntityManager } from 'typeorm';

import { daysAfter, daysBefore } from '../retention.config';
import { unconfirmedAccountMail } from '../retention-mails';
import type { RetentionNoticeService } from '../retention-notice.service';
import { affected, select } from '../retention-sql';
import type { RetentionJob, RetentionRunContext } from '../retention.types';

/**
 * Registriert, aber nie bestaetigt und nie angemeldet (`u`). Der
 * Bestaetigungscode ist das Merkmal der Selbstregistrierung: Konten aus der
 * Einrichtung oder von einem Admin sind sofort bestaetigt und haben nie
 * einen. Deaktivierte Konten bleiben — die Sperre soll weiter gelten.
 */
const UNCONFIRMED_SQL = `u.email_verified_at IS NULL
  AND u.email_verification_token IS NOT NULL
  AND u.last_login_at IS NULL
  AND u.is_superadmin = false
  AND u.is_active = true
  AND u.deleted_at IS NULL
  AND u.deletion_due_at IS NULL`;

/** Was die Registrierung selbst anlegt; alles andere zaehlt als Nutzung. */
const SIGNUP_TABLES = [
  'user_organizations',
  'legal_acceptances',
  'organization_cash_policy_changes',
  'promo_pending_codes',
  'newsletter_topic_consents',
  'login_magic_links',
];
/** Protokolle ohne Bezug zur Nutzung. */
const LOG_TABLES = ['retention_runs'];

/** Nach dem Loeschtermin bleibt der Link noch bis zum naechsten Lauf gueltig. */
const LINK_SLACK_DAYS = 2;

type Reference = { table_name: string; column_name: string };

/**
 * Konten, deren Adresse nach der Registrierung nie bestaetigt wurde.
 *
 * 1. Rund einen Tag nach der Registrierung geht genau eine Erinnerung raus,
 *    mit neuem Bestaetigungslink und Loeschtermin. Vorgemerkt wird sie in
 *    der Transaktion des Laufs (eindeutiger Index je Konto), verschickt erst
 *    danach: Zwei Instanzen koennen sie nicht doppelt senden. Lehnt der
 *    Mailserver ab, faellt die Vormerkung weg und der naechste Lauf versucht
 *    es erneut. Bricht der Prozess dazwischen ab, bleibt sie ohne Versand
 *    stehen: keine zweite Mail, aber auch keine Loeschung.
 * 2. Geloescht wird fruehestens 7 Tage nach der Registrierung und 6 Tage
 *    nach dem tatsaechlichen Versand, das Konto zusammen mit seiner
 *    Organisation. Nur, wenn beide ausser den Zeilen der Registrierung
 *    keine Daten haben; geprueft wird jede Tabelle, die auf sie verweist,
 *    auch kuenftige.
 *
 * Bestaetigen oder anmelden hebt die Loeschung jederzeit auf: Die Zeile des
 * Kontos wird vor der letzten Pruefung gesperrt. Ohne eingerichteten
 * Mailversand passiert nichts.
 */
export class UnconfirmedAccountsJob implements RetentionJob {
  readonly category = 'unconfirmed_accounts' as const;
  private readonly logger = new Logger(UnconfirmedAccountsJob.name);

  constructor(private readonly notices: RetentionNoticeService) {}

  async run(ctx: RetentionRunContext): Promise<void> {
    if (!this.notices.canSend) {
      ctx.note('skippedMailDisabled', 1);
      return;
    }
    await this.cancelObsolete(ctx);
    await this.deleteDue(ctx);
    await this.remind(ctx);
  }

  /** Inzwischen bestaetigt, angemeldet, deaktiviert oder nicht mehr da. */
  private async cancelObsolete(ctx: RetentionRunContext): Promise<void> {
    const count = await affected(
      ctx.manager,
      `UPDATE retention_notices n
          SET cancelled_at = $1, cancel_reason = 'activity'
        WHERE n.kind = 'unconfirmed_account'
          AND n.executed_at IS NULL AND n.cancelled_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM users u
                           WHERE u.id = n.subject_id AND ${UNCONFIRMED_SQL})`,
      [ctx.now],
    );
    if (count > 0) ctx.note('noticesCancelledActivity', count);
  }

  // ------------------------------------------------------------- Loeschung

  private async deleteDue(ctx: RetentionRunContext): Promise<void> {
    const { manager, now, config } = ctx;
    const open = await select<{
      id: string;
      subject_id: string;
      sent: boolean;
      due: boolean;
    }>(
      manager,
      `SELECT n.id, n.subject_id, n.recipient_count > 0 AS sent,
              (n.due_at <= $1 AND n.sent_at <= $2 AND u.created_at <= $3) AS due
         FROM retention_notices n
         JOIN users u ON u.id = n.subject_id
        WHERE n.kind = 'unconfirmed_account'
          AND n.executed_at IS NULL AND n.cancelled_at IS NULL
        ORDER BY n.due_at`,
      [
        now,
        daysBefore(now, config.unconfirmedNoticeDays),
        daysBefore(now, config.unconfirmedDeleteDays),
      ],
    );
    if (open.length === 0) return;

    const references = {
      users: await this.referencesTo(manager, 'users', '%user_id'),
      organizations: await this.referencesTo(
        manager,
        'organizations',
        'organization_id',
      ),
    };
    for (const notice of open) {
      if (!notice.sent) {
        ctx.note('remindersUnclear', 1);
        continue;
      }
      if (!notice.due) {
        ctx.note('noticesWaiting', 1);
        continue;
      }
      try {
        // Eigener Sicherungspunkt: ein Fehler betrifft nur dieses Konto.
        const outcome = await manager.transaction((tx) =>
          this.deleteAccount(tx, notice.subject_id, references),
        );
        if ('skipped' in outcome) {
          ctx.note(outcome.key, 1);
          this.logger.log(
            `Unconfirmed account ${notice.subject_id} kept: ${outcome.skipped}`,
          );
          continue;
        }
        await this.notices.markExecuted(manager, notice.id, now);
        ctx.removed('accountsDeleted', 1);
        ctx.removed('organizationsDeleted', outcome.organizations);
      } catch (error) {
        ctx.note('skippedError', 1);
        this.logger.error(
          `Unconfirmed account ${notice.subject_id} not deleted: ${(error as Error).message.split('\n')[0]}`,
        );
      }
    }
  }

  private async deleteAccount(
    manager: EntityManager,
    userId: string,
    references: { users: Reference[]; organizations: Reference[] },
  ): Promise<{ key: string; skipped: string } | { organizations: number }> {
    /* Ab hier wartet eine Bestaetigung oder Anmeldung auf diese Transaktion;
       eine schon laufende haelt die Zeile, dann kommt das Konto morgen dran. */
    const [locked] = await select<{ id: string }>(
      manager,
      `SELECT u.id FROM users u WHERE u.id = $1 AND ${UNCONFIRMED_SQL}
          FOR UPDATE SKIP LOCKED`,
      [userId],
    );
    if (!locked) {
      return { key: 'skippedInUse', skipped: 'confirmed or in use right now' };
    }

    const organizations = await select<{
      id: string;
      alone: boolean;
      untouched: boolean;
    }>(
      manager,
      `SELECT o.id,
              NOT EXISTS (SELECT 1 FROM user_organizations other
                           WHERE other.organization_id = o.id
                             AND other.user_id <> $1) AS alone,
              (o.deleted_at IS NULL AND o.stripe_customer_id IS NULL
                AND o.stripe_subscription_id IS NULL AND NOT o.tse_active) AS untouched
         FROM organizations o
        WHERE o.id IN (SELECT organization_id FROM user_organizations WHERE user_id = $1)
        ORDER BY o.id
          FOR UPDATE`,
      [userId],
    );
    for (const organization of organizations) {
      const used = !organization.alone
        ? 'other members'
        : !organization.untouched
          ? 'billing or closure data'
          : await this.usedBy(
              manager,
              references.organizations,
              organization.id,
            );
      if (used) {
        return {
          key: 'skippedOrganizationInUse',
          skipped: `organization ${organization.id} has ${used}`,
        };
      }
    }
    const used = await this.usedBy(manager, references.users, userId);
    if (used) {
      return { key: 'skippedAccountInUse', skipped: `account has ${used}` };
    }

    const ids = organizations.map((o) => o.id);
    /* Ohne bestaetigte Adresse kam kein Vertrag zustande, und die Adresse
       kann einer fremden Person gehoeren: kein Nachweis bleibt stehen. */
    await manager.query(
      `DELETE FROM legal_acceptances
        WHERE user_id = $1 OR organization_id = ANY($2::uuid[])`,
      [userId, ids],
    );
    await manager.query(
      `DELETE FROM organizations WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    await manager.query(`DELETE FROM users WHERE id = $1`, [userId]);
    return { organizations: ids.length };
  }

  /**
   * Alle Spalten, die auf `target` zeigen: per Fremdschluessel oder, wo es
   * keinen gibt, dem Namen nach. Ohne die Tabellen der Registrierung.
   */
  private referencesTo(
    manager: EntityManager,
    target: 'users' | 'organizations',
    columnPattern: string,
  ): Promise<Reference[]> {
    return select<Reference>(
      manager,
      `SELECT quote_ident(c.relname) AS table_name, quote_ident(a.attname) AS column_name
         FROM pg_class c
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
        WHERE c.relkind IN ('r', 'p') AND c.relnamespace = current_schema()::regnamespace
          AND NOT c.relispartition
          AND c.relname <> ALL($2::text[])
          AND a.atttypid = 'uuid'::regtype
          AND (a.attname LIKE $3
               OR EXISTS (SELECT 1 FROM pg_constraint k
                           WHERE k.contype = 'f' AND k.conrelid = c.oid
                             AND k.confrelid = to_regclass($1)
                             AND a.attnum = ANY(k.conkey)))
        ORDER BY 1, 2`,
      [target, [...SIGNUP_TABLES, ...LOG_TABLES], columnPattern],
    );
  }

  /** Erste Tabelle mit einer Zeile zu `id`, sonst `null`. */
  private async usedBy(
    manager: EntityManager,
    references: Reference[],
    id: string,
  ): Promise<string | null> {
    if (references.length === 0) return null;
    const [row] = await select<{ source: string }>(
      manager,
      references
        .map(
          ({ table_name, column_name }) =>
            `(SELECT '${table_name}' AS source FROM ${table_name} WHERE ${column_name} = $1 LIMIT 1)`,
        )
        .join(' UNION ALL ') + ' LIMIT 1',
      [id],
    );
    return row?.source ?? null;
  }

  // ------------------------------------------------------------ Erinnerung

  private async remind(ctx: RetentionRunContext): Promise<void> {
    const { manager, now, config } = ctx;
    const due = await select<{ id: string }>(
      manager,
      `SELECT u.id FROM users u
        WHERE ${UNCONFIRMED_SQL} AND u.created_at <= $1
          AND NOT EXISTS (SELECT 1 FROM retention_notices n
                           WHERE n.subject_id = u.id AND n.kind = 'unconfirmed_account')
        ORDER BY u.created_at`,
      [daysBefore(now, config.unconfirmedReminderDays)],
    );
    for (const { id } of due) {
      if (ctx.dryRun) {
        ctx.note('remindersDue', 1);
        continue;
      }
      // Eine parallele Instanz gewinnt oder verliert hier, nie beide.
      const [claim] = await select<{ id: string }>(
        manager,
        `INSERT INTO retention_notices
           (subject_type, subject_id, kind, sent_at, recipient_count, due_at)
         VALUES ('user', $1, 'unconfirmed_account', $2, 0, $3)
         ON CONFLICT DO NOTHING RETURNING id`,
        [id, now, daysAfter(now, config.unconfirmedNoticeDays)],
      );
      if (!claim) continue;
      ctx.afterCommit(() => this.sendReminder(ctx, claim.id, id));
    }
  }

  /** Nach dem Commit der Vormerkung, ausserhalb der Transaktion des Laufs. */
  private async sendReminder(
    ctx: RetentionRunContext,
    noticeId: string,
    userId: string,
  ): Promise<void> {
    const { config } = ctx;
    // Nicht `ctx.manager`: dessen Transaktion ist hier schon abgeschlossen.
    const db = ctx.manager.connection.manager;
    const started = Date.now();
    /** Uhr des Laufs, mit der seither vergangenen Zeit. */
    const clock = () => new Date(ctx.now.getTime() + (Date.now() - started));
    const dueAfter = (sentAt: Date, createdAt: Date) =>
      new Date(
        Math.max(
          daysAfter(createdAt, config.unconfirmedDeleteDays).getTime(),
          daysAfter(sentAt, config.unconfirmedNoticeDays).getTime(),
        ),
      );

    const [user] = await select<{
      email: string;
      locale: string | null;
      created_at: Date;
    }>(
      db,
      `SELECT u.email, u.preferences->>'locale' AS locale, u.created_at
         FROM users u WHERE u.id = $1 AND ${UNCONFIRMED_SQL}`,
      [userId],
    );
    if (!user) {
      await this.notices.cancel(db, noticeId, clock(), 'activity');
      return;
    }

    const createdAt = new Date(user.created_at);
    const announced = dueAfter(clock(), createdAt);
    const token = crypto.randomBytes(32).toString('hex');
    const renewed = await affected(
      db,
      `UPDATE users u SET email_verification_token = $2, email_verification_expires_at = $3
        WHERE u.id = $1 AND ${UNCONFIRMED_SQL}`,
      [
        userId,
        crypto.createHash('sha256').update(token).digest('hex'),
        daysAfter(announced, LINK_SLACK_DAYS),
      ],
    );
    if (renewed === 0) {
      await this.notices.cancel(db, noticeId, clock(), 'activity');
      return;
    }

    const delivered = await this.notices.deliver(
      [user.email],
      (to) =>
        unconfirmedAccountMail({
          to,
          appUrl: this.notices.appUrl,
          locale: user.locale === 'en' ? 'en' : 'de',
          token,
          registeredAt: createdAt,
          dueAt: announced,
        }),
      `Notice unconfirmed_account ${userId}`,
    );
    if (delivered === 0) {
      await db.query(`DELETE FROM retention_notices WHERE id = $1`, [noticeId]);
      ctx.note('remindersFailed', 1);
      return;
    }
    const sentAt = clock();
    await db.query(
      `UPDATE retention_notices
          SET recipient_count = 1, sent_at = $2, due_at = $3 WHERE id = $1`,
      [
        noticeId,
        sentAt,
        // Nie frueher als in der Mail angekuendigt.
        new Date(
          Math.max(announced.getTime(), dueAfter(sentAt, createdAt).getTime()),
        ),
      ],
    );
    ctx.note('remindersSent', 1);
  }
}
