import { createHash } from 'crypto';

import { localDate } from '../tse/tse-dates';
import {
  establishmentKey,
  groupEstablishments,
  type EstablishmentEvent,
} from '../legal/elster-establishments';
import type { TaxOfficeNotificationKind } from '../../database/entities/tax-office-notification.entity';
import {
  DECOMMISSION_REASON_INTEGRATION_OFF,
  DECOMMISSION_REASON_VENUE,
  type TaxOfficeNotificationPolicy,
} from './tax-office-notification.policy';

/**
 * Plant die Kassenmeldungen einer Organisation (rein, ohne Datenbank):
 * aus Stammdaten, bezahlten Veranstaltungen und Cloud-TSEs entsteht je
 * Betriebsstaette der Soll-Stand als allgemeine Mitteilung
 * (plugin-protocol `Notification`). `decide` vergleicht ihn mit der zuletzt
 * uebermittelten Mitteilung und sagt, ob eine Anmeldung, Aenderung oder
 * Abmeldung faellig ist.
 */

export type LegalForm =
  | 'registered_association'
  | 'unregistered_association'
  | 'foundation'
  | 'gmbh'
  | 'ggmbh'
  | 'ug'
  | 'ag'
  | 'cooperative'
  | 'gbr'
  | 'ohg'
  | 'kg'
  | 'gmbh_co_kg'
  | 'public_body'
  | 'religious_body'
  | 'municipality'
  | 'other_private_legal_person';

export const LEGAL_FORMS: readonly LegalForm[] = [
  'registered_association',
  'unregistered_association',
  'foundation',
  'gmbh',
  'ggmbh',
  'ug',
  'ag',
  'cooperative',
  'gbr',
  'ohg',
  'kg',
  'gmbh_co_kg',
  'public_body',
  'religious_body',
  'municipality',
  'other_private_legal_person',
];

export function isLegalForm(value: unknown): value is LegalForm {
  return typeof value === 'string' && (LEGAL_FORMS as string[]).includes(value);
}

/** Allgemeine Mitteilung einer Betriebsstaette (plugin-protocol). */
export interface NotificationPayload {
  taxpayer: {
    kind: 'organization';
    name: string;
    legalForm: LegalForm | null;
    taxNumber: string | null;
    taxState: string | null;
    vatId: string | null;
    wIdNr: string | null;
    address: { street: string; zip: string; city: string; country: string };
  };
  establishment: {
    key: string;
    kind: 'organization' | 'venue';
    name: string | null;
    street: string;
    zip: string;
    city: string;
    decommissionedOn: string | null;
  };
  systems: NotificationSystem[];
}

export interface NotificationSystem {
  kind: TaxOfficeNotificationPolicy['systemKind'];
  software: string;
  softwareVersion: string | null;
  serialNumber: string;
  manufacturer: string;
  model: string;
  acquiredOn: string;
  commissionedOn: string | null;
  decommissionedOn: string | null;
  decommissionReason: string | null;
  tse: {
    serialNumber: string;
    kind: 'cloud';
    commissionedOn: string | null;
    certificationId: string | null;
    certificateExpiresOn: string | null;
  } | null;
}

export interface PlannerUnit {
  serialNumber: string | null;
  state: string;
  activatedAt: Date | null;
  deactivatedAt: Date | null;
  certificationId: string | null;
  certificateExpiresAt: Date | null;
}

export interface PlannerInput {
  now: Date;
  policy: TaxOfficeNotificationPolicy;
  organization: {
    id: string;
    createdAt: Date;
    legalName: string;
    legalForm: LegalForm | null;
    taxNumber: string | null;
    taxState: string | null;
    vatId: string | null;
    wIdNr: string | null;
    street: string;
    zip: string;
    city: string;
    country: string;
    tseIntegrationEnabled: boolean;
  };
  software: {
    manufacturer: string;
    version: string | null;
    serialNumber: string;
  };
  /** Bezahlte (bzw. freigeschaltete), keine Demo-Veranstaltungen. */
  events: EstablishmentEvent[];
  units: PlannerUnit[];
}

export interface PlannedNotification {
  establishmentKey: string;
  payload: NotificationPayload;
  payloadHash: string;
  semanticHash: string;
  /** Alle Systeme ausser Betrieb. */
  decommissioned: boolean;
  /** Fuer die Frist: Inbetriebnahme bzw. Ausserbetriebnahme (YYYY-MM-DD). */
  commissionedOn: string;
  decommissionedOn: string | null;
}

const day = (d: Date | null | undefined): string | null =>
  d ? localDate(new Date(d)) : null;

const maxDate = (a: Date, b: Date) => (a > b ? a : b);

/** Kanonisches JSON (sortierte Schluessel) fuer stabile Pruefsummen. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

/** Pruefsumme der meldepflichtigen Angaben (ohne TSE/Version je Richtlinie). */
export function semanticHashOf(
  payload: NotificationPayload,
  policy: TaxOfficeNotificationPolicy,
): string {
  const reduced = {
    ...payload,
    systems: payload.systems.map((s) => ({
      ...s,
      softwareVersion: policy.notifySoftwareVersionChange
        ? s.softwareVersion
        : null,
      tse: policy.notifyTseChange ? s.tse : null,
    })),
  };
  return sha256(canonicalJson(reduced));
}

/**
 * Zertifizierungs-ID einer TSE nach BSI (`BSI-K-TR-NNNN-JJJJ`, z. B.
 * `BSI-K-TR-0612-2024`). ELSTER lehnt die Mitteilung mit einer anderen ID
 * ab; die Swissbit-DEV-TSE meldet z. B. „--- NOT CERTIFIED DEV TSE ---“.
 */
export const TSE_CERTIFICATION_ID = /^BSI-K-TR-\d{4}-\d{4}$/;

/**
 * TSEs der Mitteilung ohne gueltige Zertifizierungs-ID (leer = alles gut).
 * Erfunden wird keine: die Mitteilung wartet, bis die TSE eine meldet.
 */
export function invalidCertificationIds(
  payload: NotificationPayload,
): { serialNumber: string; certificationId: string | null }[] {
  return payload.systems
    .map((s) => s.tse)
    .filter(
      (tse): tse is NonNullable<NotificationSystem['tse']> =>
        !!tse && !TSE_CERTIFICATION_ID.test(tse.certificationId ?? ''),
    )
    .map((tse) => ({
      serialNumber: tse.serialNumber,
      certificationId: tse.certificationId,
    }));
}

/**
 * Pruefsumme fuer „erneut senden?“: die ganze Mitteilung ohne
 * Software-Version. Eine neue Version (jedes Deployment) allein loest
 * keinen neuen Versuch einer gescheiterten Mitteilung aus.
 */
export function resendHashOf(payload: NotificationPayload): string {
  return sha256(
    canonicalJson({
      ...payload,
      systems: (payload.systems ?? []).map((s) => ({
        ...s,
        softwareVersion: null,
      })),
    }),
  );
}

function overlaps(
  unit: PlannerUnit,
  event: { startDate: string | null; endDate: string | null },
) {
  if (!unit.activatedAt || !event.startDate) return false;
  const from = new Date(event.startDate).getTime();
  const to = new Date(event.endDate ?? event.startDate).getTime();
  const active = new Date(unit.activatedAt).getTime();
  const inactive = unit.deactivatedAt
    ? new Date(unit.deactivatedAt).getTime()
    : Number.POSITIVE_INFINITY;
  return active <= to && inactive >= from;
}

export function planNotifications(input: PlannerInput): PlannedNotification[] {
  const { now, policy, organization: org } = input;
  const units = input.units.filter(
    (u) => u.activatedAt && u.state !== 'failed',
  );
  if (units.length === 0) return [];
  const firstActivation = units
    .map((u) => new Date(u.activatedAt as Date))
    .reduce((a, b) => (a < b ? a : b));
  const anyActive = units.some((u) => u.state === 'active' && !u.deactivatedAt);
  const lastDeactivation = units
    .map((u) => (u.deactivatedAt ? new Date(u.deactivatedAt) : null))
    .filter((d): d is Date => !!d)
    .reduce<Date | null>((a, b) => (a && a > b ? a : b), null);
  const systemOff =
    policy.decommissionTrigger === 'tse_integration_disabled' &&
    !org.tseIntegrationEnabled &&
    !anyActive &&
    !!lastDeactivation;

  const events = policy.venueEstablishments
    ? input.events
    : input.events.map((e) => ({ ...e, venue: null }));
  const groups = groupEstablishments(
    { name: org.legalName, street: org.street, zip: org.zip, city: org.city },
    events,
    units,
  );
  const acquired =
    policy.acquisitionDate === 'organization_created'
      ? new Date(org.createdAt)
      : firstActivation;

  const planned: PlannedNotification[] = [];
  for (const group of groups) {
    // Nur begonnene Veranstaltungen, waehrend derer eine TSE aktiv war.
    const used = group.events.filter(
      (e) =>
        e.startDate &&
        new Date(e.startDate) <= now &&
        units.some((u) => overlaps(u, e)),
    );
    if (used.length === 0) continue;
    const groupUnits = units.filter((u) => used.some((e) => overlaps(u, e)));
    const commissioned = used
      .flatMap((e) =>
        groupUnits
          .filter((u) => overlaps(u, e))
          .map((u) =>
            maxDate(
              new Date(e.startDate as string),
              new Date(u.activatedAt as Date),
            ),
          ),
      )
      .reduce((a, b) => (a < b ? a : b));
    const latestUnit = [...groupUnits].sort(
      (a, b) =>
        new Date(b.activatedAt as Date).getTime() -
        new Date(a.activatedAt as Date).getTime(),
    )[0];

    let decommissionedOn: string | null = null;
    let reason: string | null = null;
    if (
      group.kind === 'venue' &&
      policy.venueLifecycle === 'after_last_event'
    ) {
      const all = group.events;
      const ended = all.every(
        (e) => new Date(e.endDate ?? e.startDate ?? 0) < now,
      );
      if (ended) {
        const lastEnd = all
          .map((e) => new Date(e.endDate ?? (e.startDate as string)))
          .reduce((a, b) => (a > b ? a : b));
        decommissionedOn = day(lastEnd);
        reason = DECOMMISSION_REASON_VENUE;
      }
    }
    if (!decommissionedOn && systemOff) {
      decommissionedOn = day(lastDeactivation);
      reason = DECOMMISSION_REASON_INTEGRATION_OFF;
    }
    const commissionedOn = day(commissioned) as string;
    if (decommissionedOn && decommissionedOn < commissionedOn) {
      decommissionedOn = commissionedOn;
    }
    const acquiredOn = (() => {
      const a = day(acquired) as string;
      return a > commissionedOn ? commissionedOn : a;
    })();

    const payload: NotificationPayload = {
      taxpayer: {
        kind: 'organization',
        name: org.legalName,
        legalForm: org.legalForm,
        taxNumber: org.taxNumber,
        taxState: org.taxState,
        vatId: org.vatId,
        wIdNr: org.wIdNr,
        address: {
          street: org.street,
          zip: org.zip,
          city: org.city,
          country: org.country,
        },
      },
      establishment: {
        key: group.key,
        kind: group.kind,
        name:
          group.kind === 'venue' ? group.name || null : org.legalName || null,
        street: group.street,
        zip: group.zip,
        city: group.city,
        decommissionedOn: null,
      },
      systems: [
        {
          kind: policy.systemKind,
          software: policy.software,
          softwareVersion: input.software.version,
          serialNumber: input.software.serialNumber,
          manufacturer: input.software.manufacturer,
          model: policy.model,
          acquiredOn,
          commissionedOn,
          decommissionedOn,
          decommissionReason: decommissionedOn ? reason : null,
          tse: latestUnit?.serialNumber
            ? {
                serialNumber: latestUnit.serialNumber,
                kind: 'cloud',
                commissionedOn: day(latestUnit.activatedAt),
                certificationId: latestUnit.certificationId,
                certificateExpiresOn: day(latestUnit.certificateExpiresAt),
              }
            : null,
        },
      ],
    };
    planned.push({
      establishmentKey: group.key,
      payload,
      payloadHash: sha256(canonicalJson(payload)),
      semanticHash: semanticHashOf(payload, policy),
      decommissioned: !!decommissionedOn,
      commissionedOn,
      decommissionedOn,
    });
  }
  return planned;
}

/** Zuletzt uebermittelter Stand einer Betriebsstaette. */
export interface SubmittedState {
  semanticHash: string;
  payload: NotificationPayload;
}

export interface Decision {
  kind: TaxOfficeNotificationKind;
  reasons: string[];
  /** Frist (Ende des Tages, ein Monat nach dem Ereignis). */
  dueAt: Date;
}

export function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  const target = new Date(d);
  target.setUTCMonth(d.getUTCMonth() + months);
  // 31. Januar + 1 Monat = Ende Februar, nicht 3. Maerz
  if (target.getUTCDate() !== d.getUTCDate()) target.setUTCDate(0);
  return target;
}

const endOfDay = (isoDay: string) => new Date(`${isoDay}T23:59:59+01:00`);

function changedParts(
  prev: NotificationPayload,
  next: NotificationPayload,
): string[] {
  const parts: string[] = [];
  if (canonicalJson(prev.taxpayer) !== canonicalJson(next.taxpayer))
    parts.push('taxpayer_changed');
  if (canonicalJson(prev.establishment) !== canonicalJson(next.establishment))
    parts.push('establishment_changed');
  const p = prev.systems[0];
  const n = next.systems[0];
  if (p && n) {
    if (canonicalJson(p.tse) !== canonicalJson(n.tse))
      parts.push('tse_changed');
    const { tse: _pt, ...pRest } = p;
    const { tse: _nt, ...nRest } = n;
    if (canonicalJson(pRest) !== canonicalJson(nRest))
      parts.push('system_changed');
  }
  return parts.length ? parts : ['data_changed'];
}

/**
 * Ist fuer den Soll-Stand eine Mitteilung faellig? `null` = nein (schon so
 * uebermittelt bzw. nie angemeldet und nichts zu melden).
 */
export function decide(
  plan: PlannedNotification,
  submitted: SubmittedState | null,
  policy: TaxOfficeNotificationPolicy,
  now: Date,
): Decision | null {
  const months = policy.deadlineMonths;
  if (!submitted) {
    const reasons = ['system_commissioned'];
    if (plan.decommissioned) reasons.push('system_decommissioned');
    return {
      kind: 'registration',
      reasons,
      dueAt: addMonths(endOfDay(plan.commissionedOn), months),
    };
  }
  if (submitted.semanticHash === plan.semanticHash) return null;
  const wasDecommissioned = submitted.payload.systems.every(
    (s) => !!s.decommissionedOn,
  );
  if (plan.decommissioned && !wasDecommissioned) {
    return {
      kind: 'deregistration',
      reasons: ['system_decommissioned'],
      dueAt: addMonths(endOfDay(plan.decommissionedOn as string), months),
    };
  }
  if (wasDecommissioned && !plan.decommissioned) {
    // Wieder in Betrieb (z. B. neues Fest am selben Festort): neue Anmeldung.
    return {
      kind: 'registration',
      reasons: ['system_commissioned'],
      dueAt: addMonths(endOfDay(plan.commissionedOn), months),
    };
  }
  return {
    kind: 'change',
    reasons: changedParts(submitted.payload, plan.payload),
    dueAt: addMonths(now, months),
  };
}

export { establishmentKey };
