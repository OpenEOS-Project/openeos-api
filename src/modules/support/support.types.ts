import { SupportMessageDirection } from '../../database/entities/support-message.entity';

export interface SupportMessageDto {
  id: string;
  direction: SupportMessageDirection;
  body: string;
  senderName: string;
  createdAt: Date;
}

export interface SupportThreadSummaryDto {
  organizationId: string;
  organizationName: string;
  prioritySupport: boolean;
  lastMessageAt: Date;
  lastMessagePreview: string;
  unreadCount: number;
}

/** Ticket status as the app shows it (Zammad states reduced). */
export type SupportTicketStatusDto = 'new' | 'open' | 'pending' | 'closed';

/** `pending`: buffered, not yet in the ticket system; `mailed`: went out by mail. */
export type SupportDeliveryDto = 'pending' | 'delivered' | 'mailed';

export interface SupportTicketSummaryDto {
  id: string;
  number: string | null;
  title: string;
  /** `null` while the ticket is not in Zammad yet (or went out by mail). */
  status: SupportTicketStatusDto | null;
  delivery: SupportDeliveryDto;
  /** Not closed — shown highlighted and first. */
  active: boolean;
  createdAt: Date;
  lastActivityAt: Date;
  createdByName: string | null;
  /** Created by the requesting user. */
  own: boolean;
  /**
   * The newest public message is from the support team and the ticket is
   * still `new`/`open` — the app shows "answered" instead of the state.
   */
  answered: boolean;
  /** A support reply the requesting user has not opened yet. */
  unread: boolean;
}

export interface SupportTicketAttachmentDto {
  id: number;
  filename: string;
  size: number | null;
  contentType: string;
}

export interface SupportTicketMessageDto {
  id: string;
  author: 'customer' | 'support';
  authorName: string | null;
  /** Written by the requesting user. */
  own: boolean;
  createdAt: Date;
  /** Sanitized HTML (strict allowlist). Inline images: `img[data-attachment-id]`. */
  html: string;
  /** Zammad article type (`web`, `email`, `phone`, …). */
  channel: string;
  attachments: SupportTicketAttachmentDto[];
  delivery: SupportDeliveryDto;
}

export interface SupportTicketDetailDto extends SupportTicketSummaryDto {
  messages: SupportTicketMessageDto[];
  /** History could not be loaded right now (Zammad unreachable). */
  historyUnavailable: boolean;
}

export interface SupportTicketListDto {
  /** Support runs through the ticket system (otherwise: legacy chat). */
  ticketing: boolean;
  prioritySupport: boolean;
  /** Organization admins see every ticket of the organization. */
  scope: 'organization' | 'own';
  tickets: SupportTicketSummaryDto[];
  /** Earlier support chat (before the ticket system), read-only. */
  legacyChat: { messageCount: number; lastMessageAt: Date | null } | null;
}
