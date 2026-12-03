import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';

import {
  ContactRequest,
  SupportTicket,
  type ContactRequestKind,
} from '../../database/entities';
import {
  ZAMMAD_CONFIG,
  zammadAgentTicketUrl,
  type ZammadConfig,
} from '../zammad/zammad.config';

/** Ticket in the ticket system for an enquiry (if Zammad is configured). */
export interface ContactRequestTicketInfo {
  number: string | null;
  deliveryStatus: SupportTicket['deliveryStatus'];
  zammadUrl: string | null;
}
import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';

@Injectable()
export class ContactAdminService {
  constructor(
    @InjectRepository(ContactRequest)
    private readonly contactRequestRepository: Repository<ContactRequest>,
    @InjectRepository(SupportTicket)
    private readonly ticketRepository: Repository<SupportTicket>,
    @Inject(ZAMMAD_CONFIG) private readonly zammadConfig: ZammadConfig,
  ) {}

  async list(filter: {
    type?: ContactRequestKind;
    handled?: boolean;
  }): Promise<
    (ContactRequest & { ticket: ContactRequestTicketInfo | null })[]
  > {
    const where: Record<string, unknown> = {};
    if (filter.type) where.type = filter.type;
    if (filter.handled !== undefined) {
      where.handledAt = filter.handled ? Not(IsNull()) : IsNull();
    }

    const rows = await this.contactRequestRepository.find({
      where,
      order: { createdAt: 'DESC' },
      // Genug fuer die Durchsicht; wer weiter zurueck muss, filtert.
      take: 200,
    });

    const tickets = rows.length
      ? await this.ticketRepository.find({
          where: { contactRequestId: In(rows.map((r) => r.id)) },
        })
      : [];
    const byRequest = new Map(tickets.map((t) => [t.contactRequestId, t]));
    return rows.map((row) => {
      const ticket = byRequest.get(row.id);
      return Object.assign(row, {
        ticket: ticket
          ? {
              number: ticket.zammadNumber,
              deliveryStatus: ticket.deliveryStatus,
              zammadUrl: zammadAgentTicketUrl(
                this.zammadConfig,
                ticket.zammadTicketId,
              ),
            }
          : null,
      });
    });
  }

  /** Haken setzen oder wieder entfernen — versehentliches Abhaken passiert. */
  async toggleHandled(id: string): Promise<ContactRequest> {
    const eintrag = await this.contactRequestRepository.findOne({
      where: { id },
    });
    if (!eintrag) {
      throw new NotFoundException({
        code: ErrorCodes.NOT_FOUND,
        reason: ErrorReasons.CONTACT_MESSAGE_NOT_FOUND,
        message: 'Zuschrift nicht gefunden',
      });
    }

    eintrag.handledAt = eintrag.handledAt ? null : new Date();
    return this.contactRequestRepository.save(eintrag);
  }
}
