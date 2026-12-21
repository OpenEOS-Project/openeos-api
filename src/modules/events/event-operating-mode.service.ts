import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import {
  OPERATING_MODES,
  getOperatingMode,
  modeUnavailableReason,
  operatingModeView,
  type OperatingMode,
  type OperatingModeView,
} from '../../common/utils/operating-mode.util';
import {
  eventOperatingMode,
  withEventMode,
} from '../../common/utils/event-operating-mode';
import { Event, Organization, User } from '../../database/entities';
import {
  AdminAction,
  AdminAuditLog,
} from '../../database/entities/admin-audit-log.entity';
import { OrganizationRole } from '../../database/entities/user-organization.entity';
import { GatewayService } from '../gateway/gateway.service';
import type { ClientInfo } from '../organizations/country/country.writes';
import {
  OperatingModeService,
  type EventModeHistoryEntry,
  type OperatingModeOption,
} from '../organizations/operating-mode/operating-mode.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { TseAutoActivationService } from '../tse/tse-auto-activation.service';
import {
  countryRequiredError,
  recordEventModeChange,
} from './event-operating-mode.policy';
import { EventPhaseService } from './event-phase.service';

/** Warum die Betriebsart nicht mehr wechselt. */
export type EventModeLock = 'real_orders' | 'ended';

export interface EventOperatingModeState extends OperatingModeView {
  /** Vorgabe der Organisation fuer neue Veranstaltungen. */
  organizationOperatingMode: OperatingMode;
  options: OperatingModeOption[];
  /** `null` = wechselbar. */
  lockedReason: EventModeLock | null;
  history: EventModeHistoryEntry[];
}

/**
 * Betriebsart einer Veranstaltung lesen und wechseln. Regeln und Rechte wie
 * bei der Vorgabe der Organisation (OperatingModeService): nur Admins, jeder
 * Wechsel steht im Verlauf und im Admin-Protokoll. Dazu kommt die Sperre:
 * nach der ersten echten Buchung und nach dem Ende bleibt die Betriebsart,
 * wie sie ist — sonst passten Belege, Berichte und Bescheinigung nicht mehr
 * zu dem, was tatsaechlich gebucht wurde.
 */
@Injectable()
export class EventOperatingModeService {
  private readonly logger = new Logger(EventOperatingModeService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly organizationsService: OrganizationsService,
    private readonly operatingModeService: OperatingModeService,
    private readonly eventPhase: EventPhaseService,
    private readonly gatewayService: GatewayService,
    private readonly tseAuto: TseAutoActivationService,
  ) {}

  async get(
    organizationId: string,
    eventId: string,
    user: User,
  ): Promise<EventOperatingModeState> {
    const organization = await this.organizationsService.findOne(
      organizationId,
      user,
    );
    const { manager } = this.dataSource;
    const event = await this.loadEvent(manager, organization.id, eventId);
    const view = operatingModeView(withEventMode(organization, event));
    const unavailableReason = modeUnavailableReason(organization);
    return {
      ...view,
      organizationOperatingMode: getOperatingMode(organization),
      options: OPERATING_MODES.map((mode) => ({
        mode,
        available: !unavailableReason,
        unavailableReason,
      })),
      lockedReason: await this.lockReason(manager, event, organization),
      history: await this.operatingModeService.eventHistory(
        organization.id,
        event.id,
      ),
    };
  }

  async set(
    organizationId: string,
    eventId: string,
    mode: OperatingMode,
    user: User,
    client: ClientInfo = {},
  ): Promise<EventOperatingModeState> {
    await this.organizationsService.checkRole(
      organizationId,
      user,
      OrganizationRole.ADMIN,
    );
    await this.dataSource.transaction(async (manager) => {
      /* Die Zeile der Veranstaltung sperren: Bestellungen nehmen sie beim
         Anlegen mit FOR SHARE (saveOrderWithNumbers). So kann zwischen
         Pruefung und Wechsel keine echte Bestellung entstehen. */
      await manager.query(`SELECT id FROM events WHERE id = $1 FOR UPDATE`, [
        eventId,
      ]);
      const event = await this.loadEvent(manager, organizationId, eventId);
      const organization = await this.eventPhase.loadOrganization(
        organizationId,
        manager,
      );
      if (modeUnavailableReason(organization, mode)) {
        throw countryRequiredError();
      }
      const from = eventOperatingMode(organization, event);
      if (from === mode) {
        throw new BadRequestException({
          code: ErrorCodes.VALIDATION_ERROR,
          reason: ErrorReasons.OPERATING_MODE_UNCHANGED,
          message: 'Die Veranstaltung ist bereits in dieser Betriebsart.',
          params: { mode },
        });
      }
      const locked = await this.lockReason(manager, event, organization);
      if (locked) throw lockedError(locked);

      const at = new Date();
      await manager.query(
        `UPDATE events
            SET operating_mode = $2,
                operating_mode_since = $3,
                updated_at = now()
          WHERE id = $1`,
        [event.id, mode, at],
      );
      await recordEventModeChange(manager, {
        event,
        from,
        to: mode,
        user,
        client,
        at,
      });
      await manager.insert(AdminAuditLog, {
        adminUserId: user.id,
        organizationId,
        action: AdminAction.SET_OPERATING_MODE,
        resourceType: 'event',
        resourceId: event.id,
        details: {
          eventName: event.name,
          before: { operatingMode: from },
          after: { operatingMode: mode },
          bySupport: false,
        },
        reason: null,
        ipAddress: (client.ipAddress || '0.0.0.0').slice(0, 45),
        userAgent: client.userAgent?.slice(0, 500) ?? null,
      });
      this.logger.log(
        `Operating mode of event ${event.id} switched ${from} -> ${mode} by user ${user.id}`,
      );
    });

    // Kassen laden Betriebsart und Karte sofort neu.
    this.gatewayService.notifyOrganizationSettingsUpdated(organizationId);
    this.gatewayService.notifyMenuRefresh(
      organizationId,
      eventId,
      'event-settings',
    );
    if (mode === 'full') {
      // Der Wechsel steht schon; die TSE darf ihn nicht scheitern lassen.
      try {
        await this.tseAuto.onModeSwitchedToFull(
          organizationId,
          eventId,
          user.id,
        );
      } catch (error) {
        this.logger.error(
          `TSE follow-up after mode switch of event ${eventId} failed: ${(error as Error).message}`,
        );
      }
    }
    return this.get(organizationId, eventId, user);
  }

  private async loadEvent(
    manager: EntityManager,
    organizationId: string,
    eventId: string,
  ): Promise<Event> {
    const event = await manager.findOne(Event, {
      where: { id: eventId, organizationId },
    });
    if (!event) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.EVENT_NOT_FOUND,
        message: 'Veranstaltung nicht gefunden',
      });
    }
    return event;
  }

  /** Echte Buchung (auch stornierte) vor Ende — der haertere Grund zuerst. */
  private async lockReason(
    manager: EntityManager,
    event: Event,
    organization: Partial<Organization> | null,
  ): Promise<EventModeLock | null> {
    const [row] = await manager.query<{ booked: boolean }[]>(
      `SELECT EXISTS (SELECT 1 FROM orders
                       WHERE event_id = $1 AND NOT is_test)
           OR EXISTS (SELECT 1 FROM pfand_returns
                       WHERE event_id = $1 AND NOT is_test)
           OR EXISTS (SELECT 1 FROM token_transactions
                       WHERE event_id = $1 AND NOT is_test) AS booked`,
      [event.id],
    );
    if (row?.booked) return 'real_orders';
    const info = this.eventPhase.resolveWith(event, organization);
    const ended =
      info.phase === 'ended' ||
      (!!info.realSalesUntil && new Date(info.realSalesUntil) <= new Date());
    return ended ? 'ended' : null;
  }
}

function lockedError(lock: EventModeLock): ConflictException {
  if (lock === 'real_orders') {
    return new ConflictException({
      code: ErrorCodes.CONFLICT,
      reason: ErrorReasons.EVENT_MODE_LOCKED_REAL_ORDERS,
      message:
        'In dieser Veranstaltung gibt es schon echte Bestellungen – die Betriebsart lässt sich nicht mehr ändern.',
    });
  }
  return new ConflictException({
    code: ErrorCodes.CONFLICT,
    reason: ErrorReasons.EVENT_MODE_LOCKED_ENDED,
    message:
      'Die Veranstaltung ist beendet – die Betriebsart lässt sich nicht mehr ändern.',
  });
}
