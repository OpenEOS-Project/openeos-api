import * as path from 'path';
import { DataSource } from 'typeorm';

import { INVALID_WHERE_VALUES_BEHAVIOR } from '../../config/where-values';
import {
  AdminAction,
  AdminAuditLog,
} from '../../database/entities/admin-audit-log.entity';

/**
 * Migration AddNachschauMappeAudit gegen ein echtes Postgres: die neuen
 * Protokolleintraege lassen sich speichern. Nur mit Wegwerf-Datenbank,
 * z. B.
 *
 *   TEST_NACHSCHAU_DATABASE_URL=postgres://openeos:openeos@127.0.0.1:55460/openeos_nachschau_scratch pnpm test nachschau.db
 *
 * Name muss auf `_test` oder `_scratch` enden.
 */
const TEST_DB = process.env.TEST_NACHSCHAU_DATABASE_URL;
const describeWithDb = TEST_DB ? describe : describe.skip;

describeWithDb('Nachschau-Mappe audit actions against Postgres', () => {
  let ds: DataSource;

  beforeAll(async () => {
    const name = new URL(TEST_DB!).pathname.replace(/^\//, '');
    if (!/_(test|scratch)$/.test(name))
      throw new Error(`Database "${name}" does not end in _test/_scratch`);
    ds = new DataSource({
      invalidWhereValuesBehavior: INVALID_WHERE_VALUES_BEHAVIOR,
      type: 'postgres',
      url: TEST_DB,
      entities: [path.join(__dirname, '../../database/entities/*.entity.ts')],
      migrations: [path.join(__dirname, '../../database/migrations/*.ts')],
      migrationsRun: true,
      logging: false,
    });
    await ds.initialize();
  }, 120_000);

  afterAll(async () => {
    await ds?.destroy();
  });

  it.each([
    AdminAction.NACHSCHAU_MAPPE_EXPORTED,
    AdminAction.VERFAHRENSDOKUMENTATION_EXPORTED,
  ])('stores %s', async (action) => {
    const repository = ds.getRepository(AdminAuditLog);
    const saved = await repository.save(
      repository.create({
        adminUserId: null,
        organizationId: null,
        action,
        resourceType: 'tse',
        resourceId: null,
        details: { from: '2026-01-01', to: '2026-12-19' },
        reason: null,
        ipAddress: '127.0.0.1',
        userAgent: 'jest',
      }),
    );
    const row = await repository.findOneByOrFail({ id: saved.id });
    expect(row.action).toBe(action);
    await repository.delete({ id: saved.id });
  });
});
