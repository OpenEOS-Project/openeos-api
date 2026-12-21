import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { PassThrough } from 'stream';

import { ErrorCodes } from '../../common/constants/error-codes';
import type { User } from '../../database/entities';
import { AdminAction } from '../../database/entities/admin-audit-log.entity';
import { readZip } from '../dsfinvk/dsfinvk-zip';
import { NachschauService } from './nachschau.service';

const ORG = '3c620c9f-ede6-4f33-b451-da32e9f61472';
const user = { id: 'u1', isSuperAdmin: false } as User;
const meta = { ipAddress: '127.0.0.1', userAgent: 'jest' };
const now = new Date('2026-12-19T10:00:00Z');

function setup(options: { closings?: boolean; certificate?: boolean } = {}) {
  const organization = {
    id: ORG,
    name: 'TSE-Test Verein',
    slug: 'tse-test',
    country: 'DE',
    operatingMode: 'full',
    operatingModeSince: new Date('2026-11-20T10:00:00Z'),
    tseActive: false,
    settings: {
      timezone: 'Europe/Berlin',
      contact: { email: 'kasse@example.org' },
      vatExempt: false,
    },
    createdAt: new Date('2026-11-01T10:00:00Z'),
  };
  const unit = {
    id: 'unit1',
    organizationId: ORG,
    state: 'deactivated',
    serialNumber: 'abcdef0123456789abcdef',
    certificationId: 'BSI-K-TR-0000-2024',
    certificate: null,
    certificateExpiresAt: null,
    activatedAt: new Date('2026-12-17T22:39:57Z'),
    deactivatedAt: new Date('2026-12-17T23:15:01Z'),
  };
  const exportRow = { id: 'e1', serialNumber: unit.serialNumber };
  const notification = {
    id: 'n1',
    receiptPath: 'org/receipt.pdf',
    providerReference: 'eh3512d6',
  };
  const audit = jest.fn().mockResolvedValue(undefined);
  const exportZip = jest.fn(
    (_o: string, _u: User, range: { from: string; to: string }) => {
      if (!options.closings) {
        return Promise.reject(
          new NotFoundException({ code: ErrorCodes.DSFINVK_NO_CLOSINGS }),
        );
      }
      return Promise.resolve({
        data: Buffer.from(`dsfinvk ${range.from}`),
        filename: `DSFinV-K_${range.from}.zip`,
        sha256: 'x',
        closings: 1,
      });
    },
  );
  const repo = (rows: unknown[]) => ({
    find: jest.fn().mockResolvedValue(rows),
  });
  const service = new NachschauService(
    repo([unit]) as never,
    repo([{ name: 'Kasse 1', type: 'pos', settings: {} }]) as never,
    repo([]) as never,
    repo([]) as never,
    repo([]) as never,
    repo([
      {
        user: {
          firstName: 'Anna',
          lastName: 'Admin',
          email: 'anna@example.org',
        },
      },
    ]) as never,
    {
      assertAdmin: jest.fn().mockResolvedValue(organization),
      audit,
    } as never,
    {
      downloadedInRange: jest.fn().mockResolvedValue([exportRow]),
      readVerified: jest.fn().mockResolvedValue({
        name: 'TSE_abc_export.tar',
        data: Buffer.from('tar'),
      }),
    } as never,
    {
      list: jest.fn().mockResolvedValue([
        {
          tseUnitId: 'unit1',
          startedAt: new Date('2026-12-17T22:45:00Z'),
          endedAt: new Date('2026-12-17T22:50:00Z'),
          reason: 'E_TIMEOUT',
          failedCount: 2,
        },
      ]),
    } as never,
    { exportZip } as never,
    {
      elster: jest.fn().mockResolvedValue({
        location: {
          name: 'TSE-Test Verein e.V.',
          street: 'Teststraße 1',
          zip: '80331',
          city: 'München',
        },
        taxNumber: '143/123/45678',
        vatId: null,
        wIdNr: null,
        mandate: { status: 'granted' },
        establishments: [
          {
            kind: 'organization',
            name: 'TSE-Test Verein e.V.',
            street: 'Teststraße 1',
            zip: '80331',
            city: 'München',
            events: [
              {
                id: 'ev',
                name: 'TSE-Test Fest',
                startDate: '2026-12-17T23:00:00.000Z',
                endDate: '2026-12-17T23:00:00.000Z',
              },
            ],
          },
        ],
      }),
    } as never,
    {
      enabled: true,
      listForOrganization: jest.fn().mockResolvedValue([notification]),
      view: jest.fn().mockReturnValue({
        id: 'n1',
        kind: 'registration',
        status: 'submitted',
        establishmentAddress: 'Teststraße 1, 80331 München',
        dueAt: '2027-01-17T22:59:59.000Z',
        submittedAt: '2026-12-17T23:10:00.000Z',
        providerReference: 'eh3512d6',
        testMode: true,
        receiptAvailable: true,
      }),
      receiptOf: jest.fn().mockResolvedValue({
        data: Buffer.from('%PDF-receipt'),
        filename: 'kassenmeldung-2026-12-18-eh3512d6.pdf',
      }),
    } as never,
    {
      history: jest.fn().mockResolvedValue([
        {
          createdAt: new Date('2026-11-20T10:00:00Z'),
          fromMode: 'cashless',
          toMode: 'full',
          bySupport: false,
        },
      ]),
      eventHistory: jest.fn().mockResolvedValue([
        {
          createdAt: new Date('2026-12-01T10:00:00Z'),
          eventId: 'ev-2',
          eventName: 'Kaffeestube',
          fromMode: null,
          toMode: 'orders_only',
        },
      ]),
      eventModes: jest.fn().mockResolvedValue([
        {
          id: 'ev-2',
          name: 'Kaffeestube',
          startDate: new Date('2026-12-20T08:00:00Z'),
          endDate: null,
          mode: 'orders_only',
          since: new Date('2026-12-01T10:00:00Z'),
          isDemo: false,
          deleted: false,
          ended: false,
        },
        {
          id: 'demo',
          name: 'Demo',
          startDate: null,
          endDate: null,
          mode: 'full',
          since: null,
          isDemo: true,
          deleted: false,
          ended: false,
        },
      ]),
      certificateAvailableFor: jest
        .fn()
        .mockResolvedValue(options.certificate ?? true),
      certificatePdf: jest.fn().mockResolvedValue({
        pdf: Buffer.from('%PDF-cert'),
        filename: 'c.pdf',
      }),
    } as never,
    { get: jest.fn().mockReturnValue(undefined) } as never,
    { isSelfHosted: false } as never,
  );
  return { service, audit, exportZip };
}

async function zipOf(
  write: (out: PassThrough) => Promise<unknown>,
): Promise<Buffer> {
  const out = new PassThrough();
  const chunks: Buffer[] = [];
  out.on('data', (c: Buffer) => chunks.push(c));
  await write(out);
  out.end();
  return Buffer.concat(chunks);
}

describe('NachschauService', () => {
  it('builds the overview for the TSE page', async () => {
    const { service } = setup();
    const overview = await service.overview(ORG, user, now);
    expect(overview.hasTse).toBe(true);
    expect(overview.register.clientId).toBe('OEOS-3C620C9FEDE6');
    expect(overview.register.operator).toBe(
      'LUXCODE by Lukas Lukic-Spitznagel',
    );
    expect(overview.tse.current?.serialNumber).toBe('abcdef0123456789abcdef');
    expect(overview.tse.current?.model).toBe('Cloud-TSE');
    expect(overview.establishments[0]).toMatchObject({
      kind: 'organization',
      address: 'Teststraße 1, 80331 München',
      from: '2026-12-17T23:00:00.000Z',
    });
    expect(overview.taxOffice.notifications[0]).toMatchObject({
      transferTicket: 'eh3512d6',
      receiptAvailable: true,
    });
    expect(overview.outages).toMatchObject({ total: 1, durationMinutes: 5 });
    expect(overview.contact).toEqual({
      email: 'kasse@example.org',
      phone: null,
      admins: [{ name: 'Anna Admin', email: 'anna@example.org' }],
    });
    // TSE lief nur im Dezember 2026: ab ihrem ersten Tag.
    expect(overview.defaultPeriod).toEqual({
      from: '2026-12-17',
      to: '2026-12-19',
    });
  });

  it('streams the Mappe with all parts, checksums and an audit entry', async () => {
    const { service, audit, exportZip } = setup({ closings: true });
    const result = await service.mappe(
      ORG,
      user,
      { from: '2025-12-01', to: '2026-12-19' },
      meta,
      now,
    );
    expect(result.filename).toBe(
      'Nachschau-Mappe_tse-test_2025-12-01_2026-12-19.zip',
    );
    const zip = await zipOf((out) => result.write(out));
    const names = readZip(zip).map((e) => e.name);
    expect(names).toEqual([
      '01_Verfahrensdokumentation_tse-test.pdf',
      '02_Herstellerbescheinigung_tse-test.pdf',
      '03_DSFinV-K/DSFinV-K_2025-12-01.zip',
      '03_DSFinV-K/DSFinV-K_2026-01-01.zip',
      '04_TSE-Export/TSE_abc_export.tar',
      '05_Mitteilungen-Finanzamt/Uebertragungsprotokoll_2026-12-18-eh3512d6.pdf',
      '05_Mitteilungen-Finanzamt/Mitteilungen.csv',
      '06_Betriebsarten-Verlauf.csv',
      '06_Betriebsarten-Veranstaltungen.csv',
      '07_Ausfallprotokoll.csv',
      '00_README.txt',
      'SHA256SUMS.txt',
    ]);
    // Ein DSFinV-K-Export je Kalenderjahr.
    expect(exportZip.mock.calls.map((c) => c[2])).toEqual([
      { from: '2025-12-01', to: '2025-12-31' },
      { from: '2026-01-01', to: '2026-12-19' },
    ]);
    const files = Object.fromEntries(readZip(zip).map((e) => [e.name, e.data]));
    const readme = files['00_README.txt'].toString('utf8');
    expect(readme).toContain('OEOS-3C620C9FEDE6');
    expect(readme).toContain('Geschäftstage 2025-12-01 bis 2026-12-19');
    expect(readme).not.toContain('HINWEISE');
    expect(files['SHA256SUMS.txt'].toString()).toContain('  00_README.txt');
    expect(files['07_Ausfallprotokoll.csv'].toString()).toContain('E_TIMEOUT');
    expect(files['06_Betriebsarten-Verlauf.csv'].toString()).toContain(
      'Veranstaltung Kaffeestube',
    );
    const perEvent = files['06_Betriebsarten-Veranstaltungen.csv'].toString();
    expect(perEvent).toContain('Kaffeestube');
    expect(perEvent).not.toContain('Demo');
    expect(files['06_Betriebsarten-Verlauf.csv'].toString()).toContain(
      '„Alle Funktionen“',
    );
    expect(audit).toHaveBeenCalledWith(
      AdminAction.NACHSCHAU_MAPPE_EXPORTED,
      ORG,
      null,
      expect.objectContaining({
        userId: 'u1',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        details: expect.objectContaining({
          from: '2025-12-01',
          to: '2026-12-19',
          status: 'complete',
        }),
      }),
    );
  });

  it('notes missing parts in the README instead of failing', async () => {
    const { service } = setup({ closings: false, certificate: false });
    const result = await service.mappe(ORG, user, {}, meta, now);
    const zip = await zipOf((out) => result.write(out));
    const readme = readZip(zip)
      .find((e) => e.name === '00_README.txt')!
      .data.toString('utf8');
    expect(readme).toContain('HINWEISE');
    expect(readme).toContain('Herstellerbescheinigung nicht enthalten');
    expect(readme).toContain('gibt es keinen Kassenabschluss');
    expect(readZip(zip).some((e) => e.name.startsWith('03_'))).toBe(false);
  });

  it('logs an aborted download', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, audit } = setup({ closings: true });
    const result = await service.mappe(ORG, user, {}, meta, now);
    const out = new PassThrough();
    out.destroy();
    await expect(result.write(out)).rejects.toThrow();
    expect(audit).toHaveBeenCalledWith(
      AdminAction.NACHSCHAU_MAPPE_EXPORTED,
      ORG,
      null,
      expect.objectContaining({
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        details: expect.objectContaining({ status: 'aborted' }),
      }),
    );
  });

  it('rejects an invalid period', async () => {
    const { service } = setup();
    await expect(
      service.mappe(
        ORG,
        user,
        { from: '2026-12-19', to: '2026-01-01' },
        meta,
        now,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.mappe(
        ORG,
        user,
        { from: '2010-01-01', to: '2026-01-01' },
        meta,
        now,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('renders the Verfahrensdokumentation and logs it', async () => {
    const { service, audit } = setup();
    const file = await service.verfahrensdokumentation(ORG, user, meta, now);
    expect(file.filename).toBe(
      'Verfahrensdokumentation_tse-test_2026-12-19.pdf',
    );
    expect(file.data.subarray(0, 5).toString()).toBe('%PDF-');
    expect(audit).toHaveBeenCalledWith(
      AdminAction.VERFAHRENSDOKUMENTATION_EXPORTED,
      ORG,
      null,
      expect.objectContaining({ userId: 'u1' }),
    );
  });
});
