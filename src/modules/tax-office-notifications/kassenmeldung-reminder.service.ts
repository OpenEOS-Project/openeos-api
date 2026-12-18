import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { CronLockService } from '../../common/redis/cron-lock.service';
import {
  Organization,
  OrganizationRole,
  TaxOfficeNotification,
  UserOrganization,
  type User,
} from '../../database/entities';
import { EmailService } from '../email/email.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { TaxOfficeNotificationsService } from './tax-office-notifications.service';

/**
 * Gesperrt, weil der Verein etwas nachtragen muss (Angaben wie Rechtsform
 * oder die Datenschutzhinweise der Steuerverwaltung). `mandate_missing`
 * gehoert nicht dazu: Ohne Auftrag (nie erteilt oder widerrufen) meldet
 * der Verein selbst — daran erinnern wir nicht.
 */
export const REMINDER_BLOCKED_REASONS = [
  'data_incomplete',
  'notices_unacknowledged',
] as const;

/** Hoechstens alle drei Tage eine Erinnerung je Organisation. */
export const REMINDER_INTERVAL_MS = 3 * 24 * 60 * 60_000;

/** Ziel der Erinnerung in der App (Mail und Dashboard). */
export const KASSENMELDUNG_PATH = '/legal/kassenmeldung';

/** Fehlende Angabe (`masterData().missing`) oder `notices`. */
export type ReminderMissing = string;

const MISSING_LABELS: Record<string, string> = {
  legalName: 'offizieller Name der Organisation',
  address: 'Anschrift der Organisation',
  taxNumber: 'Steuernummer',
  taxState: 'Bundesland zur Steuernummer',
  legalForm: 'Rechtsform',
  notices: 'Bestätigung der Datenschutzhinweise der Steuerverwaltung (ELSTER)',
};

/** Lesbare Liste fuer die Mail (Anschrift einmal statt Strasse/PLZ/Ort). */
export function missingLabels(missing: ReminderMissing[]): string[] {
  const keys = missing.map((m) =>
    m === 'street' || m === 'zip' || m === 'city' ? 'address' : m,
  );
  return [...new Set(keys)].map((k) => MISSING_LABELS[k] ?? k);
}

/**
 * Faellig, wenn es gesperrte Mitteilungen gibt und die letzte Erinnerung
 * dazu (falls ueberhaupt) mindestens `REMINDER_INTERVAL_MS` her ist: also
 * einmal gleich nach dem Sperren, danach hoechstens alle drei Tage.
 */
export function reminderDue(
  rows: { remindedAt: Date | null }[],
  now: Date,
): boolean {
  if (rows.length === 0) return false;
  const last = rows.reduce<number | null>((max, row) => {
    if (!row.remindedAt) return max;
    const at = new Date(row.remindedAt).getTime();
    return max === null || at > max ? at : max;
  }, null);
  return last === null || now.getTime() - last >= REMINDER_INTERVAL_MS;
}

export interface KassenmeldungAttention {
  /** Mitteilungen, die auf Angaben des Vereins warten. */
  waiting: number;
  /** `legalName`, `street`, `zip`, `city`, `taxNumber`, `taxState`, `legalForm`, `notices`. */
  missing: ReminderMissing[];
  /** Frueheste Frist der wartenden Mitteilungen. */
  dueAt: string | null;
  /** Seite in der App, auf der sich alles nachtragen laesst. */
  path: string;
}

/**
 * Erinnerung, wenn eine Kassenmeldung auf Angaben des Vereins wartet:
 * Hinweis im Dashboard (`attention`) und Mail an die Admins der
 * Organisation (stuendlicher Lauf, je Organisation einmal beim Sperren,
 * danach hoechstens alle drei Tage). Nur mit automatischer Kassenmeldung.
 */
@Injectable()
export class KassenmeldungReminderService {
  private readonly logger = new Logger(KassenmeldungReminderService.name);

  constructor(
    @InjectRepository(TaxOfficeNotification)
    private readonly notifications: Repository<TaxOfficeNotification>,
    @InjectRepository(Organization)
    private readonly organizations: Repository<Organization>,
    @InjectRepository(UserOrganization)
    private readonly memberships: Repository<UserOrganization>,
    private readonly taxOfficeNotifications: TaxOfficeNotificationsService,
    private readonly organizationsService: OrganizationsService,
    private readonly email: EmailService,
    private readonly cronLock: CronLockService,
  ) {}

  private blockedRows(organizationId?: string) {
    return this.notifications.find({
      where: {
        ...(organizationId ? { organizationId } : {}),
        status: 'blocked',
        blockedReason: In([...REMINDER_BLOCKED_REASONS]),
      },
      order: { dueAt: 'ASC' },
      take: organizationId ? 50 : 1000,
    });
  }

  /**
   * Was der Verein jetzt noch nachtragen muss (frisch berechnet, die
   * Sperre der Zeilen holt der naechste Lauf nach).
   */
  private async missingFor(
    organization: Organization,
    rows: TaxOfficeNotification[],
  ): Promise<ReminderMissing[]> {
    const missing = [
      ...this.taxOfficeNotifications.masterData(organization).missing,
    ];
    const acknowledged = await this.taxOfficeNotifications.noticesAcknowledged(
      organization.id,
    );
    const noticesPending =
      acknowledged === false ||
      (acknowledged === null &&
        rows.some((r) => r.blockedReason === 'notices_unacknowledged'));
    if (noticesPending) missing.push('notices');
    return missing;
  }

  /** `GET …/tax-office-notifications/attention` (Admins, Dashboard). */
  async attention(
    organizationId: string,
    user: User,
  ): Promise<KassenmeldungAttention> {
    await this.organizationsService.checkRole(
      organizationId,
      user,
      OrganizationRole.ADMIN,
    );
    const none: KassenmeldungAttention = {
      waiting: 0,
      missing: [],
      dueAt: null,
      path: KASSENMELDUNG_PATH,
    };
    if (!this.taxOfficeNotifications.enabled) return none;
    const rows = await this.blockedRows(organizationId);
    if (rows.length === 0) return none;
    const organization = await this.organizations.findOne({
      where: { id: organizationId },
    });
    if (!organization) return none;
    const missing = await this.missingFor(organization, rows);
    if (missing.length === 0) return none;
    return {
      waiting: rows.length,
      missing,
      dueAt: rows[0].dueAt ? new Date(rows[0].dueAt).toISOString() : null,
      path: KASSENMELDUNG_PATH,
    };
  }

  @Cron('0 20 * * * *', { name: 'kassenmeldung-reminders' })
  async cron(): Promise<void> {
    if (!this.taxOfficeNotifications.enabled) return;
    await this.cronLock.runExclusive(
      'kassenmeldung-reminders',
      async () => {
        await this.remindAll();
      },
      new Date(),
      { quiet: true },
    );
  }

  /** Ein Lauf: je Organisation mit faelliger Erinnerung eine Mail an die Admins. */
  async remindAll(now = new Date()): Promise<number> {
    if (!this.taxOfficeNotifications.enabled) return 0;
    const rows = await this.blockedRows();
    const byOrg = new Map<string, TaxOfficeNotification[]>();
    for (const row of rows) {
      const list = byOrg.get(row.organizationId) ?? [];
      list.push(row);
      byOrg.set(row.organizationId, list);
    }
    let sent = 0;
    for (const [organizationId, orgRows] of byOrg) {
      if (!reminderDue(orgRows, now)) continue;
      try {
        if (await this.remind(organizationId, orgRows, now)) sent += 1;
      } catch (error) {
        this.logger.warn(
          `Kassenmeldung reminder for org ${organizationId} failed: ${(error as Error).message}`,
        );
      }
    }
    return sent;
  }

  private async remind(
    organizationId: string,
    rows: TaxOfficeNotification[],
    now: Date,
  ): Promise<boolean> {
    const organization = await this.organizations.findOne({
      where: { id: organizationId },
    });
    if (!organization) return false;
    const missing = await this.missingFor(organization, rows);
    // Inzwischen vollstaendig: der naechste Lauf der Kassenmeldung gibt frei.
    if (missing.length === 0) return false;
    const members = await this.memberships.find({
      where: { organizationId, role: OrganizationRole.ADMIN },
      relations: ['user'],
    });
    const recipients = [
      ...new Set(
        members
          .map((m) => m.user?.email)
          .filter((email): email is string => !!email),
      ),
    ];
    let delivered = false;
    for (const to of recipients) {
      const ok = await this.email
        .sendKassenmeldungReminderEmail({
          to,
          organizationName: organization.name ?? '',
          missing: missingLabels(missing),
          dueAt: rows[0].dueAt ?? null,
        })
        .catch(() => false);
      delivered = delivered || ok;
    }
    // Auch ohne Empfaenger vermerken, sonst versuchen wir es stuendlich.
    await this.notifications.update(
      { id: In(rows.map((r) => r.id)) },
      { remindedAt: now },
    );
    this.logger.log(
      `Kassenmeldung reminder for org ${organizationId}: ${recipients.length} admin(s), missing ${missing.join(',')}`,
    );
    return delivered;
  }
}
