import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { join } from 'path';
import {
  PRIVATE_TSE_EXPORT_DIR,
  UPLOAD_FALLBACK_DIR,
  absolutePath,
  isInsideDir,
  privateStorageFromEnv,
} from '../../common/storage/private-storage';
import {
  DEFAULT_KEEP_WINDOW_MONTHS,
  MAX_KEEP_WINDOW_MONTHS,
} from './tse-monthly';

/**
 * - `plugin`: Anbieter-Plugin ueber HTTP (`TSE_PLUGIN_URL`, docs/plugins.md),
 * - `fake`: simulierte TSE im Speicher (nur Entwicklung/Tests, nie Produktion),
 * - `none`: keine Cloud-TSE.
 */
export type TseProviderName = 'none' | 'plugin' | 'fake';
/**
 * - `monthly` (Standard): die TSE laeuft fuer den Kalendermonat ihrer
 *   Veranstaltung und wird zum Monatsende automatisch abgemeldet
 *   (tse-monthly.ts). Der fruehere Wert `per_event` gilt als `monthly`.
 * - `persistent`: einmal angelegt, bleibt die TSE aktiv.
 */
export type TseLifecycle = 'persistent' | 'monthly';

/**
 * Bietet dieser Server die Cloud-TSE an?
 * - `available`: eingerichtet (Provider + Zugangsdaten), siehe `enabled`,
 * - `coming_soon`: gehostete Installation, die die Cloud-TSE ankuendigt,
 *   aber noch nicht anbietet (`TSE_COMING_SOON=true`) — die Oberflaeche
 *   zeigt „Bald verfuegbar“ statt „nicht eingerichtet“,
 * - `not_configured`: keine Cloud-TSE (eigene Installation ohne Provider).
 *
 * Ausdruecklich gesetzt statt abgeleitet: „kein Provider“ allein sagt
 * nicht, ob die TSE kommt (gehostet) oder nie eingerichtet wird.
 */
export type TseAvailability = 'available' | 'coming_soon' | 'not_configured';

export function tseAvailabilityOf(input: {
  enabled: boolean;
  comingSoon: boolean;
  selfHosted: boolean;
}): TseAvailability {
  if (input.enabled) return 'available';
  // Eigene Installationen kuendigt OpenEOS nichts an — dort entscheidet
  // der Betreiber, ob er eine TSE einrichtet.
  if (input.comingSoon && !input.selfHosted) return 'coming_soon';
  return 'not_configured';
}

/** Meldung zu 503 TSE_NOT_AVAILABLE je nach Verfuegbarkeit. */
export function tseNotAvailableMessage(availability: TseAvailability): string {
  return availability === 'coming_soon'
    ? 'Die Cloud-TSE ist bald verfügbar. Bis dahin kannst du „Nur Bons“ oder „Bargeldlos“ nutzen.'
    : 'Auf diesem Server ist keine Cloud-TSE eingerichtet';
}

/** `TSE_COMING_SOON` lesen: nur `true` (Gross/klein egal) schaltet ein. */
export function parseTseComingSoon(raw: string | undefined): boolean {
  return (raw ?? '').trim().toLowerCase() === 'true';
}

/** `TSE_LIFECYCLE` lesen: `persistent` oder (Standard, auch `per_event`) `monthly`. */
export function parseTseLifecycle(raw: string): TseLifecycle {
  return raw.trim().toLowerCase() === 'persistent' ? 'persistent' : 'monthly';
}

export interface TseSettings {
  provider: TseProviderName;
  lifecycle: TseLifecycle;
  /**
   * `TSE_KEEP_WINDOW_MONTHS` (Standard 3, 0–12): Lebenszyklus `monthly`
   * behaelt die TSE zum Monatsende, wenn die naechste bezahlte
   * Veranstaltung in einem der naechsten so vielen Kalendermonate beginnt
   * (1 = nur Folgemonat wie vor 2026-11-30, 0 = nie).
   */
  keepWindowMonths: number;
  /**
   * `TSE_LOW_CREDIT_THRESHOLD` (Standard 5, ganze Zahl >= 0): Warnung an
   * den Betreiber, wenn beim Anbieter nur noch so viele TSE-Anlagen
   * moeglich sind (TseCreditMonitorService). 0 = erst bei leerem Guthaben.
   */
  lowCreditThreshold?: number;
  /**
   * Speicher der TSE ueberwachen (TseStorageMonitorService): ab
   * `warnPercent` Hinweis an Betreiber und Verein, ab `exportPercent` ein
   * vorgezogener Export (leert den TSE-Speicher). 0 = Schritt aus.
   */
  storage?: StorageThresholds;
  /** Anbieter-Plugin (docs/plugins.md). */
  plugin: {
    url: string;
    secret: string;
  };
  /**
   * Konfigurationsfehler, die beim Start protokolliert werden (z. B. ein
   * alter `TSE_PROVIDER=swissbit` ohne Plugin). Leer = alles in Ordnung.
   */
  problems: string[];
  /**
   * Absoluter Pfad fuer TAR-Exporte und das DSFinV-K-Archiv (nicht
   * oeffentlich): `TSE_EXPORT_DIR` oder `<PRIVATE_STORAGE_DIR>/tse-exports`.
   */
  exportDir: string;
  /**
   * Fruehere Ablageorte im Upload-Verzeichnis. Was dort noch liegt, zieht
   * `PrivateStorageMigrationService` beim Start nach `exportDir` um.
   */
  legacyExportDirs: string[];
  timeouts: {
    transactionMs: number;
    signBudgetMs: number;
    adminMs: number;
    /**
     * Budget fuer das Absichern einer Bestellung vor dem Kuechenbon,
     * solange ein TSE-Ausfall offen ist (Standard 1500 ms). Die Kueche soll
     * bei einem bekannten Ausfall nicht jedes Mal das volle Budget warten.
     */
    outageOrderBudgetMs?: number;
  };
}

/** Leer oder nur Leerzeichen = nicht gesetzt (compose `${VAR:-}`). */
function value(env: Record<string, string | undefined>, key: string): string {
  return (env[key] ?? '').trim();
}

function intValue(
  env: Record<string, string | undefined>,
  key: string,
  fallback: number,
): number {
  const raw = value(env, key);
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export interface StorageThresholds {
  warnPercent: number;
  exportPercent: number;
}

export const DEFAULT_STORAGE_THRESHOLDS: StorageThresholds = {
  warnPercent: 60,
  exportPercent: 75,
};

/**
 * `TSE_STORAGE_WARN_PERCENT` (Standard 60) und `TSE_STORAGE_EXPORT_PERCENT`
 * (Standard 75): ganze Zahlen 0–99, 0 = aus; Ungueltiges = Standard.
 */
export function parseStorageThresholds(
  env: Record<string, string | undefined>,
): StorageThresholds {
  const read = (key: string, fallback: number) => {
    const raw = value(env, key);
    if (!raw) return fallback;
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 99
      ? parsed
      : fallback;
  };
  return {
    warnPercent: read(
      'TSE_STORAGE_WARN_PERCENT',
      DEFAULT_STORAGE_THRESHOLDS.warnPercent,
    ),
    exportPercent: read(
      'TSE_STORAGE_EXPORT_PERCENT',
      DEFAULT_STORAGE_THRESHOLDS.exportPercent,
    ),
  };
}

/** `TSE_KEEP_WINDOW_MONTHS` lesen: ganze Zahl 0–12, sonst Standard 3. */
export function parseKeepWindowMonths(raw: string | undefined): number {
  const text = (raw ?? '').trim();
  if (!text) return DEFAULT_KEEP_WINDOW_MONTHS;
  const parsed = Number(text);
  return Number.isInteger(parsed) &&
    parsed >= 0 &&
    parsed <= MAX_KEEP_WINDOW_MONTHS
    ? parsed
    : DEFAULT_KEEP_WINDOW_MONTHS;
}

/** `TSE_LOW_CREDIT_THRESHOLD` lesen: ganze Zahl >= 0, sonst Standard 5. */
export function parseLowCreditThreshold(raw: string | undefined): number {
  const text = (raw ?? '').trim();
  if (!text) return DEFAULT_LOW_CREDIT_THRESHOLD;
  const parsed = Number(text);
  return Number.isInteger(parsed) && parsed >= 0
    ? parsed
    : DEFAULT_LOW_CREDIT_THRESHOLD;
}

export const DEFAULT_LOW_CREDIT_THRESHOLD = 5;

export function tseSettingsFromEnv(
  env: Record<string, string | undefined>,
): TseSettings {
  const pluginUrl = value(env, 'TSE_PLUGIN_URL');
  const pluginSecret = value(env, 'TSE_PLUGIN_SECRET');
  const requested = value(env, 'TSE_PROVIDER').toLowerCase();
  const production = value(env, 'NODE_ENV') === 'production';
  const problems: string[] = [];
  let provider: TseProviderName = 'none';
  if (pluginUrl) {
    provider = 'plugin';
    if (!pluginSecret) {
      problems.push(
        'TSE_PLUGIN_URL is set but TSE_PLUGIN_SECRET is empty — the Cloud-TSE stays off. Set the shared secret of the TSE plugin (docs/plugins.md).',
      );
    }
  } else if (requested === 'fake') {
    if (production) {
      problems.push(
        'TSE_PROVIDER=fake is a simulated TSE for development and tests and is ignored with NODE_ENV=production.',
      );
    } else {
      provider = 'fake';
    }
  } else if (requested && requested !== 'none' && requested !== 'plugin') {
    // Frueher eingebaut (z. B. `swissbit`): laeuft jetzt als Plugin-Dienst.
    problems.push(
      `TSE_PROVIDER=${requested} is no longer built into the API — the Cloud-TSE provider runs as a separate plugin service. Start the plugin and set TSE_PLUGIN_URL and TSE_PLUGIN_SECRET (docs/plugins.md); the provider credentials move to the plugin container. Until then the Cloud-TSE is off.`,
    );
  } else if (requested === 'plugin') {
    problems.push(
      'TSE_PROVIDER=plugin needs TSE_PLUGIN_URL and TSE_PLUGIN_SECRET (docs/plugins.md). Until then the Cloud-TSE is off.',
    );
  }
  const leftovers = Object.keys(env).filter(
    (key) => key.startsWith('SWISSBIT_') && value(env, key),
  );
  if (leftovers.length > 0) {
    problems.push(
      `${leftovers.join(', ')} ${leftovers.length === 1 ? 'is' : 'are'} ignored by the API — provider credentials belong to the TSE plugin container now (docs/plugins.md).`,
    );
  }
  const lifecycle = parseTseLifecycle(value(env, 'TSE_LIFECYCLE'));
  const storage = privateStorageFromEnv(env);
  const privateDefault = join(storage.root, PRIVATE_TSE_EXPORT_DIR);
  const configured = value(env, 'TSE_EXPORT_DIR')
    ? absolutePath(value(env, 'TSE_EXPORT_DIR'))
    : null;
  /* Ein TSE_EXPORT_DIR im Upload-Verzeichnis wird nicht mehr verwendet:
     die Dateien gehoeren in die private Ablage. */
  const configuredIsPublic =
    !!configured && isInsideDir(configured, storage.uploadRoot);
  const exportDir =
    configured && !configuredIsPublic ? configured : privateDefault;
  const legacyExportDirs = [
    join(storage.uploadRoot, PRIVATE_TSE_EXPORT_DIR),
    join(storage.uploadRoot, UPLOAD_FALLBACK_DIR, PRIVATE_TSE_EXPORT_DIR),
    ...(configured && configuredIsPublic ? [configured] : []),
  ].filter(
    (dir, index, all) =>
      dir !== exportDir &&
      dir !== storage.uploadRoot &&
      !isInsideDir(exportDir, dir) &&
      all.indexOf(dir) === index,
  );
  return {
    provider,
    lifecycle,
    keepWindowMonths: parseKeepWindowMonths(env.TSE_KEEP_WINDOW_MONTHS),
    storage: parseStorageThresholds(env),
    lowCreditThreshold: parseLowCreditThreshold(env.TSE_LOW_CREDIT_THRESHOLD),
    plugin: { url: pluginUrl, secret: pluginSecret },
    problems,
    exportDir,
    legacyExportDirs,
    timeouts: {
      transactionMs: intValue(env, 'TSE_TX_TIMEOUT_MS', 5_000),
      signBudgetMs: intValue(env, 'TSE_SIGN_BUDGET_MS', 8_000),
      adminMs: intValue(env, 'TSE_ADMIN_TIMEOUT_MS', 15_000),
      outageOrderBudgetMs: intValue(env, 'TSE_OUTAGE_ORDER_BUDGET_MS', 1_500),
    },
  };
}

/**
 * Konfiguration der Cloud-TSE fuer die Nest-Welt. `enabled` heisst: der
 * Betreiber hat ein TSE-Plugin eingerichtet (URL + Secret) bzw. in der
 * Entwicklung die simulierte TSE gewaehlt. Ohne das bieten Oberflaeche
 * und API keine TSE an (503 TSE_NOT_AVAILABLE beim Anlegen).
 */
@Injectable()
export class TseConfig {
  readonly settings: TseSettings;
  /** `TSE_COMING_SOON=true`: die Cloud-TSE als „Bald verfuegbar“ zeigen. */
  readonly comingSoon: boolean;
  private readonly selfHosted: boolean;

  constructor(configService: ConfigService) {
    const keys = [
      'TSE_PROVIDER',
      'TSE_PLUGIN_URL',
      'TSE_PLUGIN_SECRET',
      'NODE_ENV',
      'TSE_LIFECYCLE',
      'TSE_KEEP_WINDOW_MONTHS',
      'TSE_STORAGE_WARN_PERCENT',
      'TSE_STORAGE_EXPORT_PERCENT',
      'TSE_LOW_CREDIT_THRESHOLD',
      // Nur fuer den Hinweis beim Start: gehoeren jetzt ins Plugin.
      'SWISSBIT_BASE_URL',
      'SWISSBIT_VENDOR_CLIENT',
      'SWISSBIT_VENDOR_SECRET',
      'SWISSBIT_CREDIT_CLIENT_ID',
      'SWISSBIT_CREDIT_CLIENT_SECRET',
      'SWISSBIT_PRODUCT_TYPE',
      'TSE_EXPORT_DIR',
      'UPLOAD_DIR',
      'PRIVATE_STORAGE_DIR',
      'TSE_TX_TIMEOUT_MS',
      'TSE_SIGN_BUDGET_MS',
      'TSE_ADMIN_TIMEOUT_MS',
    ];
    const env: Record<string, string | undefined> = {};
    for (const key of keys) {
      const raw = configService.get<string | number>(key);
      env[key] = raw === undefined || raw === null ? undefined : String(raw);
    }
    this.settings = tseSettingsFromEnv(env);
    const comingSoon = configService.get<string | boolean>('TSE_COMING_SOON');
    this.comingSoon = parseTseComingSoon(
      comingSoon === undefined || comingSoon === null
        ? undefined
        : String(comingSoon),
    );
    this.selfHosted =
      configService.get<string>('deployment.mode') === 'selfhosted';
  }

  get enabled(): boolean {
    const s = this.settings;
    if (s.provider === 'fake') return true;
    return s.provider === 'plugin' && !!s.plugin.url && !!s.plugin.secret;
  }

  /** Fuer Oberflaeche und Status: verfuegbar, bald verfuegbar oder nicht. */
  get availability(): TseAvailability {
    return tseAvailabilityOf({
      enabled: this.enabled,
      comingSoon: this.comingSoon,
      selfHosted: this.selfHosted,
    });
  }

  get lifecycle(): TseLifecycle {
    return this.settings.lifecycle;
  }

  /** `TSE_KEEP_WINDOW_MONTHS` (Standard 3). */
  get keepWindowMonths(): number {
    return this.settings.keepWindowMonths ?? DEFAULT_KEEP_WINDOW_MONTHS;
  }

  /** `TSE_LOW_CREDIT_THRESHOLD` (Standard 5). */
  get lowCreditThreshold(): number {
    return this.settings.lowCreditThreshold ?? DEFAULT_LOW_CREDIT_THRESHOLD;
  }
}
