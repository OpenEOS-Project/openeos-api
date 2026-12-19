import { ForbiddenException } from '@nestjs/common';
import { ErrorCodes } from '../../common/constants/error-codes';

/**
 * Integrationen, die eine Organisation ein- und ausschalten kann.
 *
 * Bewusst eine feste Liste statt freier Schluessel: der Schalter landet in
 * den frei formbaren Einstellungen (`settings.integrations.<id>`), und ohne
 * Liste koennte jeder Admin dort beliebige Eintraege anlegen. Eine neue
 * Integration (etwa Stripe) kommt hier dazu und wird an ihren Endpunkten
 * mit `assertIntegrationEnabled` abgesichert.
 *
 * - `sumup`: Kartenzahlung.
 * - `tse`: Cloud-TSE (Kassensicherung, Cloud-TSE-Plan §8). Einschalten
 *   heisst „der Verein will eine Cloud-TSE“; angelegt wird sie erst mit
 *   einer bezahlten Veranstaltung (TseUnitService). Ausschalten geht nur
 *   ohne aktive TSE (409 TSE_ACTIVE_DEACTIVATE_FIRST). Seit 2026-12-19
 *   steht `tse` nicht mehr im Katalog der Oberflaeche (eigene Seite /tse):
 *   eingeschaltet wird beim Kauf mit Cloud-TSE (TseAutoActivationService),
 *   ausgeschaltet beim endgueltigen Deaktivieren bzw. Storno. Den Schalter
 *   hier nutzt die Seite nur noch zum Wiedereinschalten, wenn eine mit
 *   Cloud-TSE gekaufte Veranstaltung ansteht.
 */
export const INTEGRATION_IDS = ['sumup', 'tse'] as const;

export type IntegrationId = (typeof INTEGRATION_IDS)[number];

export function isKnownIntegration(id: string): id is IntegrationId {
  return (INTEGRATION_IDS as readonly string[]).includes(id);
}

/**
 * Ist die Integration fuer die Organisation eingeschaltet?
 *
 * Nur ein ausdrueckliches `enabled === true` zaehlt. Fehlt der Eintrag,
 * gilt die Integration als aus — auch wenn Zugangsdaten hinterlegt sind.
 * Bestandsorganisationen mit eingerichtetem SumUp hat die Migration
 * AddIntegrationActivation eingeschaltet, sonst waeren sie mit dem Update
 * still ohne Kartenzahlung gewesen.
 */
export function isIntegrationEnabled(
  settings: object | null | undefined,
  id: IntegrationId,
): boolean {
  const integrations = (settings as { integrations?: unknown } | null)
    ?.integrations;
  if (!integrations || typeof integrations !== 'object') return false;
  const entry = (integrations as Record<string, unknown>)[id];
  if (!entry || typeof entry !== 'object') return false;
  return (entry as { enabled?: unknown }).enabled === true;
}

/**
 * Kann der Shop online bezahlen lassen? SumUp eingeschaltet und mit
 * API-Schluessel und Haendlernummer eingerichtet — dieselben Bedingungen,
 * an denen das Anlegen eines SumUp-Checkouts sonst scheitert
 * (403 INTEGRATION_DISABLED, 400 SUMUP_NOT_CONFIGURED).
 */
export function isSumupOnlineConfigured(
  settings: object | null | undefined,
): boolean {
  if (!isIntegrationEnabled(settings, 'sumup')) return false;
  const sumup = (
    settings as { sumup?: { apiKey?: unknown; merchantCode?: unknown } }
  ).sumup;
  return (
    typeof sumup?.apiKey === 'string' &&
    sumup.apiKey.length > 0 &&
    typeof sumup.merchantCode === 'string' &&
    sumup.merchantCode.length > 0
  );
}

/**
 * Weist jeden Aufruf einer ausgeschalteten Integration mit 403 ab.
 *
 * Die Pruefung gehoert an den Endpunkt und nicht nur in die Oberflaeche:
 * die Kasse und Skripte rufen die API direkt auf, und eine ausgeschaltete
 * Integration darf auch mit noch hinterlegten Zugangsdaten nichts tun.
 */
export function assertIntegrationEnabled(
  settings: object | null | undefined,
  id: IntegrationId,
): void {
  if (isIntegrationEnabled(settings, id)) return;
  throw new ForbiddenException({
    code: ErrorCodes.INTEGRATION_DISABLED,
    message: 'Diese Integration ist für die Organisation nicht aktiviert',
  });
}
