import { BadRequestException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { Organization } from '../../database/entities/organization.entity';
import type { PfandType } from '../../database/entities/pfand-type.entity';
import {
  OrganizationRole,
  type UserOrganization,
} from '../../database/entities/user-organization.entity';
import type { User } from '../../database/entities/user.entity';
import type { TaxRatesService } from '../tax-rates/tax-rates.service';
import { PfandTypesService } from './pfand-types.service';

/*
 * Satz einer Pfandart nach den Regeln des Landes (Design §4a):
 * - Schweiz: Pfand ist kein Entgelt (Art. 18 Abs. 2 lit. h MWSTG) — die
 *   Pfandart hat keinen Satz; jeder angegebene Wert ist ein Fehler.
 * - Deutschland: nur die Saetze, die die Organisation heute waehlen darf;
 *   ohne Angabe der Normalsatz des Landes.
 */
describe('PfandTypesService: VAT rate by country', () => {
  const user = { id: 'user-1' } as User;

  function setup(org: Partial<Organization>) {
    const saved: Partial<PfandType>[] = [];
    const existing: Partial<PfandType> = {
      id: 'pt-1',
      organizationId: 'org-1',
      name: 'Becher',
      amount: 2,
      vatRate: 19,
    };
    const pfandTypeRepository = {
      create: jest.fn((v: Partial<PfandType>) => ({ ...v })),
      save: jest.fn((v: Partial<PfandType>) => {
        saved.push({ ...v });
        return Promise.resolve(v);
      }),
      findOne: jest.fn(() => Promise.resolve({ ...existing })),
      manager: {
        findOne: jest.fn((entity: unknown) =>
          Promise.resolve(
            entity === Organization ? { id: 'org-1', ...org } : null,
          ),
        ),
      },
    } as unknown as Repository<PfandType>;
    const membershipRepository = {
      findOne: jest.fn(() =>
        Promise.resolve({ role: OrganizationRole.ADMIN, permissions: {} }),
      ),
    } as unknown as Repository<UserOrganization>;
    const rates: Record<string, { rate: number; labelKey: string }[]> = {
      DE: [
        { rate: 19, labelKey: 'standard' },
        { rate: 7, labelKey: 'reduced' },
        { rate: 0, labelKey: 'zeroNotTaxable' },
      ],
      CH: [
        { rate: 8.1, labelKey: 'standard' },
        { rate: 2.6, labelKey: 'reduced' },
        { rate: 0, labelKey: 'exempt' },
      ],
    };
    const taxRates = {
      allowedFor: jest.fn((o: Partial<Organization>) =>
        Promise.resolve(
          o.settings?.vatExempt === false
            ? (rates[o.country ?? ''] ?? [{ rate: 0, labelKey: 'zero' }])
            : [{ rate: 0, labelKey: 'zero' }],
        ),
      ),
      standardRateFor: jest.fn((o: Partial<Organization>) =>
        Promise.resolve(
          o.settings?.vatExempt === false
            ? (rates[o.country ?? '']?.find((r) => r.labelKey === 'standard')
                ?.rate ?? 0)
            : 0,
        ),
      ),
    } as unknown as TaxRatesService;
    const service = new PfandTypesService(
      pfandTypeRepository,
      membershipRepository,
      taxRates,
    );
    return { service, saved };
  }

  const swiss = { country: 'CH', settings: { vatExempt: false } } as never;
  const german = { country: 'DE', settings: { vatExempt: false } } as never;

  it('CH: no rate stored when omitted or null (Pfand outside VAT)', async () => {
    const { service, saved } = setup(swiss);
    await service.create('org-1', { name: 'Becher', amount: 2 }, user);
    await service.create(
      'org-1',
      { name: 'Flasche', amount: 0.5, vatRate: null },
      user,
    );
    expect(saved.map((s) => s.vatRate)).toEqual([0, 0]);
  });

  it('CH: any rate is rejected with 400', async () => {
    const { service, saved } = setup(swiss);
    for (const vatRate of [8.1, 0, 19]) {
      await expect(
        service.create('org-1', { name: 'Becher', amount: 2, vatRate }, user),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(
      service.update('org-1', 'pt-1', { vatRate: 8.1 }, user),
    ).rejects.toMatchObject({
      response: { reason: 'TAX_RATE_NOT_ALLOWED' },
    });
    expect(saved).toEqual([]);
  });

  it('CH: updating a type clears an old rate', async () => {
    const { service, saved } = setup(swiss);
    await service.update('org-1', 'pt-1', { name: 'Becher 0,3' }, user);
    expect(saved[0]).toMatchObject({ name: 'Becher 0,3', vatRate: 0 });
  });

  it('DE: defaults to the standard rate and accepts only allowed rates', async () => {
    const { service, saved } = setup(german);
    await service.create('org-1', { name: 'Becher', amount: 2 }, user);
    await service.create(
      'org-1',
      { name: 'Teller', amount: 3, vatRate: 7 },
      user,
    );
    expect(saved.map((s) => s.vatRate)).toEqual([19, 7]);
    await expect(
      service.create('org-1', { name: 'Glas', amount: 2, vatRate: 8.1 }, user),
    ).rejects.toMatchObject({
      response: { reason: 'TAX_RATE_NOT_ALLOWED', params: { rate: 8.1 } },
    });
    await expect(
      service.update('org-1', 'pt-1', { vatRate: 16 }, user),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('DE: an update without rate keeps the stored rate', async () => {
    const { service, saved } = setup(german);
    await service.update('org-1', 'pt-1', { amount: 2.5 }, user);
    expect(saved[0]).toMatchObject({ amount: 2.5, vatRate: 19 });
  });

  it('DE small business: only 0 is allowed, default 0', async () => {
    const { service, saved } = setup({
      country: 'DE',
      settings: { vatExempt: true },
    } as never);
    await service.create('org-1', { name: 'Becher', amount: 2 }, user);
    expect(saved[0].vatRate).toBe(0);
    await expect(
      service.create('org-1', { name: 'Glas', amount: 2, vatRate: 19 }, user),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
