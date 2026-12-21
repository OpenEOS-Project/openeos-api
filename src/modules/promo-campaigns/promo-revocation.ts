import { EntityManager, IsNull, MoreThanOrEqual } from 'typeorm';
import { organizationToday } from '../../common/utils/organization-discount';
import { PromoRedemption } from '../../database/entities';

/**
 * Laufende Einloesung der Organisation als zurueckgenommen kennzeichnen.
 * Gehoert in dieselbe Transaktion wie das Entfernen des Nachlasses;
 * abgelaufene Einloesungen bleiben, wie sie sind.
 */
export async function markRedemptionRevoked(
  manager: EntityManager,
  organizationId: string,
): Promise<void> {
  await manager.update(
    PromoRedemption,
    {
      organizationId,
      revokedAt: IsNull(),
      validUntil: MoreThanOrEqual(organizationToday(null)),
    },
    { revokedAt: new Date() },
  );
}
