import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';

import { CronLockService } from '../../common/redis/cron-lock.service';
import { TseExport } from '../../database/entities/tse-export.entity';
import { TseUnit } from '../../database/entities/tse-unit.entity';
import { errorMessageOf } from './provider/tse-provider.errors';
import { TseProvider } from './provider/tse-provider';
import { DEFAULT_STORAGE_THRESHOLDS, TseConfig } from './tse.config';
import { TseCryptoService } from './tse-crypto.service';
import { TseExportService } from './tse-export.service';
import { TseNotifyService } from './tse-notify.service';

/** Kein vorgezogener Export, wenn in dieser Zeit schon einer entstand. */
const EXPORT_COOLDOWN_MS = 30 * 60_000;
/** So lange auf den vorgezogenen Export warten (der Lauf ist gesperrt). */
const EXPORT_WAIT_MS = 5 * 60_000;
/** Merker in `tse_units.metadata`: Hinweis fuer diese Fuellung verschickt. */
const WARNED_KEY = 'storageWarnedAt';

export type StorageAction =
  | 'ok'
  | 'warned'
  | 'export_started'
  | 'export_skipped_recent'
  | 'unknown';

export interface StorageCheck {
  unitId: string;
  percent: number | null;
  action: StorageAction;
  /** Neu abgeholte Exporte des vorgezogenen Exports. */
  exported?: number;
}

/**
 * Speicher der Cloud-TSE (25 MB bei Swissbit, ~1 KiB je Log-Nachricht, ein
 * Verkauf = Start + Ende). Der naechtliche Export leert ihn; an einem
 * einzelnen sehr grossen Festtag kann er trotzdem volllaufen — dann
 * signiert die TSE nicht mehr (`E_STORAGE_FULL`).
 *
 * Alle 10 Minuten (eine Instanz, Redis-Sperre) je aktiver TSE:
 * - ab `TSE_STORAGE_WARN_PERCENT` (60) einmal je Fuellung Hinweis an den
 *   Betreiber und die Admins des Vereins,
 * - ab `TSE_STORAGE_EXPORT_PERCENT` (75) ein vorgezogener Export ueber den
 *   bestehenden Ablauf (`TseExportService.collect`: abholen, SHA-256,
 *   ablegen, erst dann beim Anbieter loeschen). Nie zwei Exporte zugleich:
 *   laufende/offene Exporte werden respektiert, und innerhalb von 30 Minuten
 *   nach einem Export (auch einem automatischen des Anbieters) wird kein
 *   weiterer gestartet. Ein Export blockiert das Signieren kurz.
 */
@Injectable()
export class TseStorageMonitorService {
  private readonly logger = new Logger(TseStorageMonitorService.name);

  constructor(
    @InjectRepository(TseUnit)
    private readonly unitRepository: Repository<TseUnit>,
    @InjectRepository(TseExport)
    private readonly exportRepository: Repository<TseExport>,
    private readonly config: TseConfig,
    private readonly provider: TseProvider,
    private readonly crypto: TseCryptoService,
    private readonly exports: TseExportService,
    private readonly notify: TseNotifyService,
    private readonly cronLock: CronLockService,
  ) {}

  private get thresholds() {
    return this.config.settings.storage ?? DEFAULT_STORAGE_THRESHOLDS;
  }

  @Cron('*/10 * * * *', { name: 'tse-storage', timeZone: 'Europe/Berlin' })
  async cronJob(): Promise<void> {
    if (!this.config.enabled) return;
    const { warnPercent, exportPercent } = this.thresholds;
    if (!warnPercent && !exportPercent) return;
    await this.cronLock.runExclusive(
      'tse-storage',
      async () => {
        await this.checkAll();
      },
      new Date(),
      { quiet: true },
    );
  }

  async checkAll(now: Date = new Date()): Promise<StorageCheck[]> {
    const units = await this.unitRepository
      .createQueryBuilder('unit')
      .addSelect('unit.accessTokenEnc')
      .where(`unit.state = 'active'`)
      .andWhere('unit.serialNumber IS NOT NULL')
      .getMany();
    const results: StorageCheck[] = [];
    for (const unit of units) {
      try {
        results.push(await this.check(unit, now));
      } catch (error) {
        this.logger.warn(
          `TSE storage check for unit ${unit.id} failed: ${errorMessageOf(error)}`,
        );
        results.push({ unitId: unit.id, percent: null, action: 'unknown' });
      }
    }
    return results;
  }

  async check(unit: TseUnit, now: Date = new Date()): Promise<StorageCheck> {
    if (!unit.serialNumber || !unit.accessTokenEnc) {
      return { unitId: unit.id, percent: null, action: 'unknown' };
    }
    const info = (
      await this.provider.info({
        serialNumber: unit.serialNumber,
        accessToken: this.crypto.decrypt(unit.accessTokenEnc),
      })
    ).value;
    const used = info.storageUsed;
    const capacity = info.storageCapacity;
    if (used === null || capacity === null || !(capacity > 0)) {
      return { unitId: unit.id, percent: null, action: 'unknown' };
    }
    const percent = Math.round((used / capacity) * 1000) / 10;
    const { warnPercent, exportPercent } = this.thresholds;
    const warned = !!unit.metadata?.[WARNED_KEY];
    const lowest = Math.min(
      ...[warnPercent, exportPercent].filter((p) => p > 0),
    );
    let action: StorageAction = 'ok';

    if (percent < lowest) {
      // Speicher wieder frei (Export): naechste Fuellung warnt erneut.
      if (warned) await this.setWarned(unit.id, null);
      return { unitId: unit.id, percent, action };
    }

    const rows: [string, string][] = [
      ['TSE', unit.serialNumber.slice(0, 16)],
      ['Belegt', `${percent.toLocaleString('de-DE')} %`],
      [
        'Speicher',
        `${(used / 1024 / 1024).toFixed(1)} von ${(capacity / 1024 / 1024).toFixed(0)} MB`,
      ],
    ];
    if (warnPercent > 0 && percent >= warnPercent && !warned) {
      await this.setWarned(unit.id, now);
      this.logger.warn(
        `TSE ${unit.serialNumber} of org ${unit.organizationId}: storage ${percent} % used (warning at ${warnPercent} %)`,
      );
      void this.notify.notifyAdmins(unit.organizationId, 'storage_high', rows);
      void this.notify.notifyPlatformAdmins({
        subject: `Cloud-TSE-Speicher bei ${percent.toLocaleString('de-DE')} %`,
        intro: `Der Speicher einer Cloud-TSE ist stark belegt. Ab ${exportPercent || '–'} % exportiert OpenEOS automatisch vorzeitig.`,
        rows: [['Organisation', unit.organizationId], ...rows],
        todo: {
          title: 'Prüfen',
          text: 'Super-Admin → Cloud-TSE: Exporte und Ausfälle der Organisation ansehen. Bleibt der Wert hoch, Export von Hand anstoßen.',
        },
      });
      action = 'warned';
    }

    if (exportPercent > 0 && percent >= exportPercent) {
      const recent = await this.exportRepository.count({
        where: {
          tseUnitId: unit.id,
          createdAt: MoreThan(new Date(now.getTime() - EXPORT_COOLDOWN_MS)),
        },
      });
      if (recent > 0) {
        this.logger.log(
          `TSE ${unit.serialNumber}: storage ${percent} % – export within the last 30 min, not starting another`,
        );
        return { unitId: unit.id, percent, action: 'export_skipped_recent' };
      }
      this.logger.warn(
        `TSE ${unit.serialNumber} of org ${unit.organizationId}: storage ${percent} % used – starting an early export (threshold ${exportPercent} %)`,
      );
      const exported = await this.exports.collect(unit, {
        startNew: true,
        trigger: 'scheduled',
        waitMs: EXPORT_WAIT_MS,
      });
      this.logger.log(
        `TSE ${unit.serialNumber}: early export done, ${exported.length} export(s) stored`,
      );
      return {
        unitId: unit.id,
        percent,
        action: 'export_started',
        exported: exported.length,
      };
    }
    return { unitId: unit.id, percent, action };
  }

  /** Merker atomar setzen/loeschen, ohne andere Metadaten zu ueberschreiben. */
  private async setWarned(unitId: string, at: Date | null): Promise<void> {
    if (at) {
      await this.unitRepository.query(
        `UPDATE tse_units SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object($2::text, $3::text) WHERE id = $1`,
        [unitId, WARNED_KEY, at.toISOString()],
      );
    } else {
      await this.unitRepository.query(
        `UPDATE tse_units SET metadata = COALESCE(metadata, '{}'::jsonb) - $2::text WHERE id = $1`,
        [unitId, WARNED_KEY],
      );
    }
  }
}
