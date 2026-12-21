import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import {
  getOperatingMode,
  modeUnavailableReason,
  type OperatingMode,
  type OperatingModeOrg,
} from '../../common/utils/operating-mode.util';
import {
  eventOperatingMode,
  type OperatingModeEvent,
} from '../../common/utils/event-operating-mode';
import type { Event } from '../../database/entities/event.entity';
import type { User } from '../../database/entities/user.entity';
import { EventOperatingModeChange } from '../../database/entities/event-operating-mode-change.entity';
import {
  actorName,
  type ClientInfo,
} from '../organizations/country/country.writes';

export function countryRequiredError(): BadRequestException {
  return new BadRequestException({
    code: ErrorCodes.VALIDATION_ERROR,
    reason: ErrorReasons.COUNTRY_REQUIRED,
    message:
      'Lege zuerst das Land deiner Organisation fest – davon hängt ab, welche Betriebsarten möglich sind.',
  });
}

export interface NewEventMode {
  operatingMode: OperatingMode | null;
  operatingModeSince: Date | null;
  /** Weicht von der Vorgabe ab — gehoert in den Verlauf. */
  deviates: boolean;
}

/**
 * Betriebsart einer neuen Veranstaltung: gewaehlt, sonst die der Vorlage,
 * sonst die Vorgabe der Organisation. Etwas anderes als Vorlage oder Vorgabe
 * waehlen nur Admins — wie beim spaeteren Wechsel.
 */
export function newEventMode(params: {
  organization: OperatingModeOrg | null;
  source?: OperatingModeEvent | null;
  requested?: OperatingMode;
  isAdmin: boolean;
  now?: Date;
}): NewEventMode {
  const { organization, source, requested, isAdmin } = params;
  // NULL = Vorgabe (event-operating-mode.ts); nur ohne geladene Organisation.
  if (!organization) {
    return { operatingMode: null, operatingModeSince: null, deviates: false };
  }
  const fallback = getOperatingMode(organization);
  const inherited = source
    ? eventOperatingMode(organization, source)
    : fallback;
  const operatingMode = requested ?? inherited;
  if (operatingMode !== inherited && operatingMode !== fallback) {
    if (!isAdmin) {
      throw new ForbiddenException({
        code: ErrorCodes.FORBIDDEN,
        reason: ErrorReasons.EVENT_MODE_ADMIN_ONLY,
        message:
          'Eine andere Betriebsart als die Vorgabe wählen nur Admins der Organisation.',
      });
    }
    if (modeUnavailableReason(organization, operatingMode)) {
      throw countryRequiredError();
    }
  }
  return {
    operatingMode,
    operatingModeSince: params.now ?? new Date(),
    deviates: operatingMode !== fallback,
  };
}

/** Verlaufseintrag (nur anhaengen). `from` null = beim Anlegen gewaehlt. */
export async function recordEventModeChange(
  manager: EntityManager,
  entry: {
    event: Pick<Event, 'id' | 'organizationId' | 'name'>;
    from: OperatingMode | null;
    to: OperatingMode;
    user: User;
    client?: ClientInfo;
    at?: Date;
  },
): Promise<void> {
  await manager.insert(EventOperatingModeChange, {
    organizationId: entry.event.organizationId,
    eventId: entry.event.id,
    eventName: entry.event.name.slice(0, 255),
    fromMode: entry.from,
    toMode: entry.to,
    changedByUserId: entry.user.id,
    changedByName: actorName(entry.user),
    ipAddress: entry.client?.ipAddress?.slice(0, 45) ?? null,
    userAgent: entry.client?.userAgent?.slice(0, 500) ?? null,
    createdAt: entry.at ?? new Date(),
  });
}
