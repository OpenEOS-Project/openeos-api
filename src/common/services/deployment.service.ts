import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { DeploymentMode } from '../../config/configuration';

/**
 * Beantwortet die Frage "in welcher Betriebsart laeuft diese Installation?".
 *
 * Bis hierher war das nur implizit beantwortbar: der Setup-Assistent kannte
 * zwar 'single' und 'multi', hat die Wahl aber nirgends festgehalten — nichts
 * im System konnte danach noch fragen. Die Betriebsart kommt deshalb aus der
 * Umgebung und nicht aus der Datenbank: ein Wert in der Datenbank waere von
 * jedem aenderbar, der die Admin-Oberflaeche erreicht.
 */
@Injectable()
export class DeploymentService {
  private readonly logger = new Logger(DeploymentService.name);

  readonly mode: DeploymentMode;

  /** Kostenpflichtige Freischaltung von Veranstaltungen aktiv? */
  readonly billingEnabled: boolean;

  /** Duerfen mehrere Organisationen nebeneinander existieren? */
  readonly multiTenant: boolean;

  /**
   * `ALLOW_CASH_WITHOUT_TSE=true` auf einer eigenen Installation: Bargeld
   * in Deutschland auch ohne TSE (§ 146a AO, Verantwortung beim Betreiber).
   */
  readonly allowCashWithoutTse: boolean;

  /**
   * Impressum und Datenschutz des Plattformbetreibers fuer oeffentliche
   * Seiten. `null`: nicht anzeigen (eigenstaendig ohne gesetzte Variable).
   */
  readonly platformLegal: {
    imprintUrl: string | null;
    privacyUrl: string | null;
    /** Kontaktstelle nach Art. 11/12 DSA; null = nicht anzeigen. */
    contactEmail: string | null;
    /** Formular „Inhalt melden“ (Art. 16 DSA); null = kein Link. */
    reportUrl: string | null;
  };

  constructor(private readonly configService: ConfigService) {
    this.mode =
      this.configService.get<DeploymentMode>('deployment.mode') ?? 'saas';
    this.billingEnabled =
      this.configService.get<boolean>('deployment.billingEnabled') ?? true;
    this.multiTenant =
      this.configService.get<boolean>('deployment.multiTenant') ?? true;
    this.allowCashWithoutTse =
      this.isSelfHosted &&
      this.configService.get<boolean>('deployment.allowCashWithoutTse') ===
        true;
    this.platformLegal = {
      imprintUrl: this.configService.get<string>('platform.imprintUrl') || null,
      privacyUrl: this.configService.get<string>('platform.privacyUrl') || null,
      contactEmail:
        this.configService.get<string>('platform.contactEmail') || null,
      reportUrl: this.configService.get<string>('platform.reportUrl') || null,
    };

    if (this.isSelfHosted) {
      this.logger.log(
        'Betriebsart: selfhosted — Abrechnung deaktiviert, genau eine Organisation.',
      );
    }
    if (this.allowCashWithoutTse) {
      this.logger.warn(
        'ALLOW_CASH_WITHOUT_TSE=true — Bargeld ist auch in Deutschland ohne TSE möglich. Das verstößt gegen § 146a AO; die Verantwortung liegt beim Betreiber.',
      );
    }
  }

  get isSelfHosted(): boolean {
    return this.mode === 'selfhosted';
  }

  /**
   * Dauerbetrieb (Veranstaltung ohne Ende — Vereinsheim, Kiosk, Kantine)
   * erlaubt? Nur auf einer eigenen Installation: gehostet wird je
   * Veranstaltungstag abgerechnet, ein offenes Ende gibt es dort nicht.
   */
  get permanentEvents(): boolean {
    return this.isSelfHosted;
  }
}
