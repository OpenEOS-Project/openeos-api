import { NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { DeploymentModeGuard } from '../../common/guards/deployment-mode.guard';
import { duplicateReason, similarNames } from './duplicate-organizations';
import { CreatePromoCampaignDto } from './dto';
import { generatePromoCode, normalizePromoCode } from './promo-code';
import {
  PromoCampaignsAdminController,
  PromoController,
  PromoRedemptionController,
} from './promo-campaigns.controller';

describe('promo codes', () => {
  it('generates distinct codes in the stored form', () => {
    const codes = Array.from({ length: 200 }, generatePromoCode);
    expect(new Set(codes).size).toBe(200);
    codes.forEach((code) => expect(normalizePromoCode(code)).toBe(code));
  });

  it('ignores case and spaces and rejects everything else', () => {
    expect(normalizePromoCode('  Partner-2026 ')).toBe('partner-2026');
    for (const bad of ['', 'kurz', "a' OR 1=1--", 'x'.repeat(41), 12, null, {}])
      expect(normalizePromoCode(bad)).toBeNull();
  });

  it('rejects impossible dates and percentages', async () => {
    const errors = await validate(
      plainToInstance(CreatePromoCampaignDto, {
        name: 'Test',
        partnerName: 'Partner',
        percent: 101,
        durationMonths: 12,
        redeemableUntil: '2027-02-31',
      }),
    );
    expect(errors.map((e) => e.property).sort()).toEqual([
      'percent',
      'redeemableUntil',
    ]);
  });
});

describe('hint on the same club', () => {
  const org = (
    id: string,
    name: string,
    extra: Partial<Parameters<typeof duplicateReason>[0]> = {},
  ) => ({ id, name, ...extra });

  it('compares tax numbers across formats', () => {
    const regional = org('a', 'A', {
      taxNumber: '93/815/08152',
      taxState: 'BW',
    });
    const federal = org('b', 'B', { taxNumber: '2893081508152' });
    const otherState = org('c', 'C', {
      taxNumber: '93 815 08152',
      taxState: 'NI',
    });
    const noState = org('d', 'D', { taxNumber: '9381508152' });
    expect(duplicateReason(regional, federal)).toBe('tax_number');
    expect(duplicateReason(regional, otherState)).toBeNull();
    expect(duplicateReason(regional, noState)).toBe('tax_number');
    expect(duplicateReason(org('e', 'E'), org('f', 'F'))).toBeNull();
  });

  it.each([
    ['Musikverein Neustadt e.V.', 'Musikverein Neustadt', true],
    ['Schützenverein Grün-Weiß', 'Schuetzenverein Gruen Weiss e. V.', true],
    ['TSV Musterdorf Abteilung Fußball', 'TSV Musterdorf', true],
    ['Musikverein Neustadt', 'Musikverien Neustadt', false],
    ['Musikverein Neustadt', 'Musikverin Neustadt', true],
    ['TSV Musterdorf', 'FC Musterdorf', false],
    ['Musterdorf', 'TSV Musterdorf', false],
    ['e.V.', 'e.V.', false],
  ])('%s / %s: %p', (a, b, expected) => {
    expect(similarNames(a, b)).toBe(expected);
    expect(similarNames(b, a)).toBe(expected);
  });

  it('needs the same place next to a similar name', () => {
    const a = org('a', 'Musikverein Harmonie', { zips: ['70173'] });
    const same = org('b', 'MV', {
      legalName: 'Musikverein Harmonie e.V.',
      zips: [null, '70173'],
    });
    const elsewhere = org('c', 'Musikverein Harmonie', { zips: ['10115'] });
    expect(duplicateReason(a, same)).toBe('name_and_place');
    expect(duplicateReason(a, elsewhere)).toBeNull();
    expect(duplicateReason(a, { ...same, id: 'a' })).toBeNull();
  });
});

describe('self-hosted', () => {
  it.each([
    [PromoController],
    [PromoRedemptionController],
    [PromoCampaignsAdminController],
  ])('answers 404 for %p', (controller) => {
    const context = {
      getHandler: () => () => undefined,
      getClass: () => controller,
    } as never;
    const guard = (isSelfHosted: boolean) =>
      new DeploymentModeGuard(new Reflector(), { isSelfHosted } as never);
    expect(() => guard(true).canActivate(context)).toThrow(NotFoundException);
    expect(guard(false).canActivate(context)).toBe(true);
  });
});
