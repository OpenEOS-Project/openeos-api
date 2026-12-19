import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import {
  Event,
  Order,
  Organization,
  Payment,
  TseExport,
  TseOutage,
  TseTransaction,
  TseUnit,
  UserOrganization,
} from '../../database/entities';
import {
  TseProviderBootstrap,
  tseProviderFactory,
} from './provider/tse-provider.factory';
import { TseAdminController } from './tse-admin.controller';
import { TseAutoActivationService } from './tse-auto-activation.service';
import { TseConfig } from './tse.config';
import { TseController } from './tse.controller';
import { TseCreditMonitorService } from './tse-credit-monitor.service';
import { TseCryptoService } from './tse-crypto.service';
import { TseExportService } from './tse-export.service';
import { TseMonthlyCycleService } from './tse-monthly-cycle.service';
import { TseNotifyService } from './tse-notify.service';
import { TseOutageService } from './tse-outage.service';
import { TseReconcileService } from './tse-reconcile.service';
import { TseSigningService } from './tse-signing.service';
import { TseStatusService } from './tse-status.service';
import { TseStorageMonitorService } from './tse-storage-monitor.service';
import { TseUnitCache } from './tse-unit-cache.service';
import { TseUnitService } from './tse-unit.service';

/**
 * Cloud-TSE. Der Anbieter ist austauschbar (`TseProvider`, docs/plugins.md). Importiert bewusst keine
 * Fachmodule (Geraete, Zahlungen, Gateway …): die importieren dieses Modul
 * fuer `TseSigningService`/`TseStatusService`. Das Gateway wird zur
 * Laufzeit geholt (TseNotifyService).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      TseUnit,
      TseTransaction,
      TseOutage,
      TseExport,
      Organization,
      UserOrganization,
      Event,
      Order,
      Payment,
    ]),
  ],
  controllers: [TseController, TseAdminController],
  providers: [
    TseConfig,
    tseProviderFactory,
    TseProviderBootstrap,
    TseCryptoService,
    TseUnitCache,
    TseNotifyService,
    TseOutageService,
    TseSigningService,
    TseUnitService,
    TseExportService,
    TseReconcileService,
    TseMonthlyCycleService,
    TseStatusService,
    TseAutoActivationService,
    TseCreditMonitorService,
    TseStorageMonitorService,
  ],
  exports: [
    TseSigningService,
    TseExportService,
    TseOutageService,
    TseStatusService,
    TseUnitService,
    TseConfig,
    TseAutoActivationService,
    TseMonthlyCycleService,
  ],
})
export class TseModule {}
