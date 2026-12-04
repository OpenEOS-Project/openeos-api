import { mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { tseSettingsFromEnv } from '../tse.config';
import { FakeTseProvider } from './fake-tse-provider';
import { HttpTseProvider } from './http-tse-provider';
import { createTseProvider } from './tse-provider.factory';
import { TseProviderError } from './tse-provider.errors';
import { UnconfiguredTseProvider } from './unconfigured-tse-provider';

const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof TseProviderError ? e.errorCode : String(e)),
  );

describe('FakeTseProvider', () => {
  it('behaves like a cloud TSE through the whole lifecycle', async () => {
    const fake = new FakeTseProvider({ pendingPolls: 1 });
    const created = await fake.createTse(
      { metadata: '{}' },
      { idempotencyKey: 'unit-1' },
    );
    // Gleicher Schluessel → gleiche Anlage (keine zweite TSE).
    expect(
      (await fake.createTse({ metadata: '{}' }, { idempotencyKey: 'unit-1' }))
        .value.creationId,
    ).toBe(created.value.creationId);

    expect(
      (await fake.creationStatus(created.value.creationId)).value.status,
    ).toBe('pending');
    const done = (await fake.creationStatus(created.value.creationId)).value;
    expect(done.status).toBe('success');
    expect(done.serialNumber).toMatch(/^[0-9a-f]{64}$/);
    // Der Zugang kommt genau einmal.
    expect(await codeOf(fake.creationStatus(created.value.creationId))).toBe(
      'E_JOB_NOT_FOUND',
    );

    const tse = {
      serialNumber: done.serialNumber!,
      accessToken: done.accessToken!,
    };
    expect(await codeOf(fake.info({ ...tse, accessToken: 'wrong' }))).toBe(
      'E_AUTH_FAILED',
    );
    const info = (await fake.info(tse)).value;
    expect(info).toMatchObject({
      certificationId: expect.stringContaining('BSI') as unknown,
      logTimeFormat: 'unixTime',
    });

    const req = {
      clientId: 'OEOS-1',
      processType: 'Kassenbeleg-V1',
      processData: 'x',
    };
    expect(await codeOf(fake.startTransaction(tse, req))).toBe(
      'E_CLIENT_NOT_REGISTERED',
    );
    await fake.registerClient(tse, 'OEOS-1');
    expect(await codeOf(fake.registerClient(tse, 'OEOS-1'))).toBe(
      'E_CLIENT_ALREADY_REGISTERED',
    );

    const start = (await fake.startTransaction(tse, req)).value;
    expect((await fake.listStartedTransactions(tse)).value).toEqual([
      start.transactionNumber,
    ]);
    const finish = (
      await fake.finishTransaction(tse, start.transactionNumber, req)
    ).value;
    expect(finish.signatureCounter).toBe(start.signatureCounter + 1);
    expect((await fake.listStartedTransactions(tse)).value).toEqual([]);
    expect(
      (await fake.getLastTransactionResponse(tse, 'OEOS-1')).value,
    ).toEqual(finish);

    const exportId = (await fake.startExport(tse)).value.id;
    expect(await codeOf(fake.startExport(tse))).toBe('E_EXPORT_RESULT_PENDING');
    const status = (await fake.exportStatus(tse, exportId)).value;
    expect(status).toMatchObject({ status: 'success', downloadable: true });
    const target = join(mkdtempSync(join(tmpdir(), 'fake-tse-')), 'e.tar');
    const file = await fake.downloadExport(tse, exportId, target);
    expect(file.sizeBytes).toBeGreaterThan(1024);
    expect(readFileSync(target).subarray(257, 262).toString()).toBe('ustar');
    await fake.deleteExport(tse, exportId);
    expect(await codeOf(fake.deleteExport(tse, exportId))).toBe(
      'E_JOB_NOT_FOUND',
    );

    await fake.disable(tse);
    expect(await codeOf(fake.startTransaction(tse, req))).toBe(
      'E_TSE_DISABLED',
    );
    expect(await codeOf(fake.disable(tse))).toBe('E_TSE_DISABLED');
    expect(
      (await fake.info(tse, { deactivated: true })).value.initializationState,
    ).toBe('disabled');
    expect((await fake.usageReport()).value.deactivatedTses).toHaveLength(1);
  });

  it('can simulate outages for the next call of an operation', async () => {
    const fake = new FakeTseProvider();
    fake.fail(
      'startTransaction',
      FakeTseProvider.error('unavailable', 'E_MAINTENANCE_IN_PROGRESS'),
    );
    const tse = { serialNumber: 'x', accessToken: 'y' };
    const req = { clientId: 'c', processType: 'p', processData: '' };
    expect(await codeOf(fake.startTransaction(tse, req))).toBe(
      'E_MAINTENANCE_IN_PROGRESS',
    );
    expect(await codeOf(fake.startTransaction(tse, req))).toBe('E_AUTH_FAILED');
  });
});

describe('TSE provider selection (TSE_PLUGIN_URL / TSE_PROVIDER)', () => {
  const settings = (env: Record<string, string>) => tseSettingsFromEnv(env);

  it('uses the HTTP plugin with URL and secret', () => {
    const s = settings({
      TSE_PLUGIN_URL: 'http://tse:8080',
      TSE_PLUGIN_SECRET: 'x',
    });
    expect(s.provider).toBe('plugin');
    expect(s.problems).toEqual([]);
    const provider = createTseProvider(s);
    expect(provider).toBeInstanceOf(HttpTseProvider);
    (provider as HttpTseProvider).destroy();
  });

  it('URL without secret stays off and says why', () => {
    const s = settings({ TSE_PLUGIN_URL: 'http://tse:8080' });
    expect(createTseProvider(s)).toBeInstanceOf(UnconfiguredTseProvider);
    expect(s.problems.join(' ')).toContain('TSE_PLUGIN_SECRET');
  });

  it('fake only outside production', () => {
    expect(
      createTseProvider(settings({ TSE_PROVIDER: 'fake' })),
    ).toBeInstanceOf(FakeTseProvider);
    const prod = settings({ TSE_PROVIDER: 'fake', NODE_ENV: 'production' });
    expect(createTseProvider(prod)).toBeInstanceOf(UnconfiguredTseProvider);
    expect(prod.problems.join(' ')).toContain(
      'ignored with NODE_ENV=production',
    );
  });

  it('an old built-in provider setting starts, keeps the TSE off and explains the migration', () => {
    const s = settings({
      TSE_PROVIDER: 'swissbit',
      SWISSBIT_CREDIT_CLIENT_ID: 'id',
      SWISSBIT_CREDIT_CLIENT_SECRET: 'secret',
    });
    expect(s.provider).toBe('none');
    expect(createTseProvider(s)).toBeInstanceOf(UnconfiguredTseProvider);
    const text = s.problems.join('\n');
    expect(text).toContain(
      'TSE_PROVIDER=swissbit is no longer built into the API',
    );
    expect(text).toContain('TSE_PLUGIN_URL and TSE_PLUGIN_SECRET');
    expect(text).toContain(
      'SWISSBIT_CREDIT_CLIENT_ID, SWISSBIT_CREDIT_CLIENT_SECRET are ignored',
    );
    // Secrets erscheinen nie in den Hinweisen.
    expect(text).not.toContain('secret\n');
    expect(text).not.toMatch(/=secret|=id\b/);
  });

  it('nothing configured: no TSE, no complaints', () => {
    const s = settings({});
    expect(s.provider).toBe('none');
    expect(s.problems).toEqual([]);
  });
});
