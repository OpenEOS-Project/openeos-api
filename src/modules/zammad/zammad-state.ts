/**
 * Zammad's ticket states, reduced to what the app shows. Unknown custom
 * states count as open — better a ticket shows as open than vanishes.
 */
export type SupportTicketStatus = 'new' | 'open' | 'pending' | 'closed';

export function mapZammadState(
  state: string | null | undefined,
): SupportTicketStatus {
  const value = (state ?? '').trim().toLowerCase();
  if (value === 'new') return 'new';
  if (value === 'closed' || value === 'merged' || value === 'removed') {
    return 'closed';
  }
  if (value.startsWith('pending')) return 'pending';
  return 'open';
}

/** "Open" in the sense of the list: anything not closed. */
export function isActiveStatus(status: SupportTicketStatus): boolean {
  return status !== 'closed';
}
