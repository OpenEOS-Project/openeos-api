import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import {
  TaxRate,
  type TaxLabelKey,
} from '../../database/entities/tax-rate.entity';

export type { TaxLabelKey };

/** Ein waehlbarer Steuersatz mit dem Schluessel fuer seine Beschriftung. */
export interface TaxRateOption {
  /** Prozentsatz. */
  rate: number;
  labelKey: TaxLabelKey;
}

/** Was der Dienst von einer Organisation braucht. */
export interface TaxRatesOrg {
  country?: string | null;
  settings?: { vatExempt?: boolean; timezone?: string } | null;
}

export const DEFAULT_TIMEZONE = 'Europe/Berlin';

/** Reihenfolge in der Auswahl. */
const LABEL_ORDER: TaxLabelKey[] = [
  'standard',
  'reduced',
  'special',
  'zero',
  'zeroNotTaxable',
  'exempt',
];

const ZERO: TaxRateOption = { rate: 0, labelKey: 'zero' };

/** Kalendertag (`YYYY-MM-DD`) des Zeitpunkts in der Zeitzone. */
export function localDate(at: Date, timeZone: string): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(at);
  try {
    return format(timeZone);
  } catch {
    return format(DEFAULT_TIMEZONE);
  }
}

/**
 * Welche Umsatzsteuersaetze darf eine Organisation heute waehlen?
 *
 * Die Saetze stehen in `tax_rates` (Land, Gueltigkeit `valid_from`
 * einschliesslich, `valid_to` ausschliesslich). „Heute“ ist der Kalendertag
 * in der Zeitzone der Organisation. Eine steuerbefreite Organisation
 * (alles ausser ausdruecklichem `vatExempt: false`) und ein unbekanntes
 * Land bekommen nur 0: lieber keine Auswahl anbieten als eine falsche.
 */
@Injectable()
export class TaxRatesService {
  constructor(
    @InjectRepository(TaxRate)
    private readonly repository: Repository<TaxRate>,
  ) {}

  async allowedFor(
    org: TaxRatesOrg,
    at: Date = new Date(),
  ): Promise<TaxRateOption[]> {
    if (org.settings?.vatExempt !== false) return [ZERO];
    const country = (org.country || '').toUpperCase();
    if (!country) return [ZERO];

    const today = localDate(at, org.settings?.timezone || DEFAULT_TIMEZONE);
    const rows = await this.repository.find({ where: { country } });
    const options = rows
      .filter(
        (row) =>
          String(row.validFrom) <= today &&
          (row.validTo == null || String(row.validTo) > today),
      )
      .sort(
        (a, b) =>
          LABEL_ORDER.indexOf(a.labelKey) - LABEL_ORDER.indexOf(b.labelKey),
      )
      .map((row) => ({ rate: Number(row.rate), labelKey: row.labelKey }));
    return options.length > 0 ? options : [ZERO];
  }

  /** Normalsatz; 0 fuer steuerbefreite Organisationen und unbekannte Laender. */
  async standardRateFor(org: TaxRatesOrg, at?: Date): Promise<number> {
    const options = await this.allowedFor(org, at);
    return options.find((o) => o.labelKey === 'standard')?.rate ?? 0;
  }
}
