import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';

import { CronLockService } from '../../common/redis/cron-lock.service';
import {
  AdminAction,
  AdminAuditLog,
  SYSTEM_AUDIT_IP,
  type AuditLogDetails,
} from '../../database/entities/admin-audit-log.entity';
import { Event } from '../../database/entities/event.entity';
import { Organization } from '../../database/entities/organization.entity';
import { PfandType } from '../../database/entities/pfand-type.entity';
import { Product } from '../../database/entities/product.entity';
import { TaxRate } from '../../database/entities/tax-rate.entity';
import { TokenType } from '../../database/entities/token-type.entity';
import { DEFAULT_TIMEZONE, localDate } from './tax-rates.service';

interface Succession {
  old: TaxRate;
  next: TaxRate;
}

/**
 * Setzt Artikel, Pfandarten und Tokenarten auf den Nachfolgesatz, sobald
 * der Kalendertag der Organisation den `valid_from` des Nachfolgers
 * erreicht. Nur Zeilen von Organisationen im Land des Satzes, deren
 * gespeicherter Satz dem alten entspricht. Bestellpositionen bleiben
 * unveraendert (steuerlich massgeblich ist der Satz zum Verkaufszeitpunkt).
 * Wiederholbar: nach dem Wechsel trifft nichts mehr auf den alten Satz zu.
 */
@Injectable()
export class TaxRateSuccessionJob {
  private readonly logger = new Logger(TaxRateSuccessionJob.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly cronLock: CronLockService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'tax-rate-succession' })
  async handleCron(): Promise<void> {
    try {
      await this.cronLock.runExclusive('tax-rate-succession', () => this.run());
    } catch (error) {
      this.logger.error(
        `Tax rate succession failed: ${(error as Error).message}`,
      );
    }
  }

  async run(now: Date = new Date()): Promise<void> {
    const rates = await this.dataSource.getRepository(TaxRate).find();
    const successions = this.successions(rates);
    const countries = [...new Set(successions.map((s) => s.old.country))];

    for (const country of countries) {
      const orgs = await this.dataSource
        .getRepository(Organization)
        .find({ where: { country } });
      const forCountry = successions.filter((s) => s.old.country === country);
      for (const org of orgs) {
        const today = localDate(
          now,
          org.settings?.timezone || DEFAULT_TIMEZONE,
        );
        const due = forCountry.filter((s) => String(s.next.validFrom) <= today);
        if (due.length === 0) continue;
        try {
          await this.applyToOrganization(org.id, due);
        } catch (error) {
          this.logger.error(
            `Tax rate succession failed for organization ${org.id}: ${(error as Error).message}`,
          );
        }
      }
    }
  }

  /** Alte Zeile mit Nachfolger (gleiches Land und Label, `valid_from` = `valid_to`), aufsteigend. */
  private successions(rates: TaxRate[]): Succession[] {
    const result: Succession[] = [];
    for (const old of rates) {
      if (old.validTo == null) continue;
      const next = rates.find(
        (r) =>
          r.country === old.country &&
          r.labelKey === old.labelKey &&
          String(r.validFrom) === String(old.validTo),
      );
      if (next && Number(next.rate) !== Number(old.rate)) {
        result.push({ old, next });
      }
    }
    return result.sort((a, b) =>
      String(a.next.validFrom).localeCompare(String(b.next.validFrom)),
    );
  }

  private async applyToOrganization(
    organizationId: string,
    due: Succession[],
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const events = await manager.find(Event, {
        where: { organizationId },
        select: { id: true },
        withDeleted: true,
      });
      const eventIds = events.map((e) => e.id);
      const changes: Record<string, unknown>[] = [];

      for (const { old, next } of due) {
        const from = Number(old.rate);
        const to = Number(next.rate);
        const products = eventIds.length
          ? ((
              await manager.update(
                Product,
                { eventId: In(eventIds), taxRate: from },
                { taxRate: to },
              )
            ).affected ?? 0)
          : 0;
        const pfandTypes =
          (
            await manager.update(
              PfandType,
              { organizationId, vatRate: from },
              { vatRate: to },
            )
          ).affected ?? 0;
        const tokenTypes =
          (
            await manager.update(
              TokenType,
              { organizationId, vatRate: from },
              { vatRate: to },
            )
          ).affected ?? 0;
        if (products + pfandTypes + tokenTypes > 0) {
          changes.push({
            country: old.country,
            labelKey: old.labelKey,
            from,
            to,
            products,
            pfandTypes,
            tokenTypes,
          });
        }
      }

      if (changes.length === 0) return;
      await manager.insert(AdminAuditLog, {
        adminUserId: null,
        organizationId,
        action: AdminAction.TAX_RATE_SUCCEEDED,
        resourceType: 'organization',
        resourceId: organizationId,
        details: { changes } as QueryDeepPartialEntity<AuditLogDetails>,
        reason: null,
        ipAddress: SYSTEM_AUDIT_IP,
        userAgent: null,
      });
      this.logger.log(
        `Tax rates of organization ${organizationId} moved to successor rates`,
      );
    });
  }
}
