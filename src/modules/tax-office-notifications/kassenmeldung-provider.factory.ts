import type { FactoryProvider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  KassenmeldungPluginClient,
  type KassenmeldungProvider,
} from './kassenmeldung-plugin.client';
import { KASSENMELDUNG_PROVIDER } from './tax-office-notifications.service';

/**
 * Plugin nur mit `KASSENMELDUNG_PLUGIN_URL` + `KASSENMELDUNG_PLUGIN_SECRET`
 * (und nicht `KASSENMELDUNG_ENABLED=false`). Sonst `null`: die Seite
 * zeigt die Anleitung zum selbst Melden (eigene Installation).
 */
export function kassenmeldungProviderFromConfig(
  get: (key: string) => string | undefined,
): KassenmeldungProvider | null {
  const url = get('KASSENMELDUNG_PLUGIN_URL')?.trim();
  const secret = get('KASSENMELDUNG_PLUGIN_SECRET')?.trim();
  const enabled =
    (get('KASSENMELDUNG_ENABLED') ?? 'true').trim().toLowerCase() !== 'false';
  if (!url || !secret || !enabled) return null;
  return new KassenmeldungPluginClient(url, secret);
}

export const KassenmeldungProviderFactory: FactoryProvider = {
  provide: KASSENMELDUNG_PROVIDER,
  inject: [ConfigService],
  useFactory: (config: ConfigService) =>
    kassenmeldungProviderFromConfig((key) => config.get<string>(key)),
};
