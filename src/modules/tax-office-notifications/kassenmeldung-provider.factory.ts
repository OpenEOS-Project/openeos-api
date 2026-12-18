import type { FactoryProvider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  KassenmeldungPluginClient,
  type KassenmeldungProvider,
} from './kassenmeldung-plugin.client';
import { kassenmeldungConfig } from './kassenmeldung-availability';
import { KASSENMELDUNG_PROVIDER } from './tax-office-notifications.service';

/**
 * Plugin nur mit `KASSENMELDUNG_PLUGIN_URL` + `KASSENMELDUNG_PLUGIN_SECRET`
 * (und nicht `KASSENMELDUNG_ENABLED=false`). Sonst `null`: die Seite
 * zeigt die Anleitung zum selbst Melden (eigene Installation).
 */
export function kassenmeldungProviderFromConfig(
  get: (key: string) => string | undefined,
): KassenmeldungProvider | null {
  const config = kassenmeldungConfig(get);
  if (!config) return null;
  return new KassenmeldungPluginClient(config.url, config.secret);
}

export const KassenmeldungProviderFactory: FactoryProvider = {
  provide: KASSENMELDUNG_PROVIDER,
  inject: [ConfigService],
  useFactory: (config: ConfigService) =>
    kassenmeldungProviderFromConfig((key) => config.get<string>(key)),
};
