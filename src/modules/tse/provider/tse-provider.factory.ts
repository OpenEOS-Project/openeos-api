import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  type Provider,
} from '@nestjs/common';

import { TseConfig, type TseSettings } from '../tse.config';
import { FakeTseProvider } from './fake-tse-provider';
import { HttpTseProvider } from './http-tse-provider';
import { TseProvider } from './tse-provider';
import { errorMessageOf } from './tse-provider.errors';
import { UnconfiguredTseProvider } from './unconfigured-tse-provider';

const logger = new Logger('TseProvider');

/** Waehlt die Implementierung nach `TSE_PLUGIN_URL` / `TSE_PROVIDER`. */
export function createTseProvider(settings: TseSettings): TseProvider {
  if (
    settings.provider === 'plugin' &&
    settings.plugin.url &&
    settings.plugin.secret
  ) {
    return new HttpTseProvider({
      baseUrl: settings.plugin.url,
      secret: settings.plugin.secret,
      timeouts: {
        transactionMs: settings.timeouts.transactionMs,
        adminMs: settings.timeouts.adminMs,
      },
      onError: (error) =>
        logger.warn(
          `${error.operation} failed: ${error.errorCode} status=${error.status ?? '-'} request=${error.requestId} ${error.durationMs ?? '-'}ms`,
        ),
    });
  }
  if (settings.provider === 'fake') return new FakeTseProvider();
  return new UnconfiguredTseProvider();
}

export const tseProviderFactory: Provider = {
  provide: TseProvider,
  inject: [TseConfig],
  useFactory: (config: TseConfig) => createTseProvider(config.settings),
};

/**
 * Meldet beim Start Konfigurationsfehler (z. B. alter
 * `TSE_PROVIDER=swissbit` ohne Plugin) und fragt einmal den Health-Endpunkt
 * des Plugins ab, damit `tse_units.provider` den Namen des Anbieters
 * bekommt. Blockiert den Start nicht.
 */
@Injectable()
export class TseProviderBootstrap
  implements OnApplicationBootstrap, OnModuleDestroy
{
  constructor(
    private readonly config: TseConfig,
    private readonly provider: TseProvider,
  ) {}

  onApplicationBootstrap(): void {
    for (const problem of this.config.settings.problems) logger.error(problem);
    if (this.config.settings.provider === 'fake') {
      logger.warn(
        'TSE_PROVIDER=fake: simulated Cloud-TSE — signatures are NOT fiscally valid (development/tests only)',
      );
    }
    if (
      !this.provider.configured ||
      this.config.settings.provider !== 'plugin'
    ) {
      return;
    }
    void this.provider.health().then(
      (health) => {
        const text = `TSE plugin ${health.name} ${health.version} (protocol ${health.protocol}, capabilities: ${health.capabilities.join(', ') || '-'})`;
        if (health.ready) logger.log(text);
        else
          logger.error(
            `${text} reports not ready — check the plugin configuration`,
          );
      },
      (error) =>
        logger.error(
          `TSE plugin not reachable at startup: ${errorMessageOf(error)}`,
        ),
    );
  }

  onModuleDestroy(): void {
    if (this.provider instanceof HttpTseProvider) this.provider.destroy();
  }
}
