import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { OrderItemStatus } from '../../database/entities/order-item.entity';
import { PaymentMethod } from '../../database/entities/payment.entity';
import {
  CASHLESS_PAYMENT_METHODS,
  OPERATING_MODES,
  assertCashAllowed,
  assertOrderOnlyCompletable,
  assertPaymentsAllowed,
  arePricesVisible,
  getOperatingMode,
  handOverOnCompletion,
  initialOperatingMode,
  isCashAllowed,
  isCashWithoutTseAllowedByOperator,
  isCashWithoutTseByOperator,
  isCashlessPaymentMethod,
  isTokensAllowed,
  isCertificateAvailable,
  isOnlinePrepaymentMethod,
  itemsStillInProduction,
  keepCountryMirror,
  modeUnavailableReason,
  operatingModeView,
  shouldAutoCompleteOrderOnly,
  stripModeSettings,
  type OperatingMode,
} from './operating-mode.util';
import { hasActiveTse, tseStatus } from './tse.util';

const item = (
  status: OrderItemStatus,
  productionStationId: string | null = null,
) => ({ status, productionStationId, productName: 'Pommes' });

function codeOf(fn: () => void): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    expect(e).toBeInstanceOf(ForbiddenException);
    return ((e as ForbiddenException).getResponse() as { code: string }).code;
  }
}

afterEach(() => {
  tseStatus.isActive = () => false;
});

/*
 * Matrix der Betriebsarten (betriebsarten-spec.md): Land × Betriebsart ×
 * Bestand × TSE. Erwartet: Bargeld, Zahlungen, Preise, Fehlercode einer
 * Barzahlung und waehlbare Betriebsarten.
 */
const COUNTRIES = ['DE', 'AT', 'CH', 'FR'] as const;
type Case = {
  country: (typeof COUNTRIES)[number];
  mode: OperatingMode;
  legacy: boolean;
  tse: boolean;
};
const cases: Case[] = [];
for (const country of COUNTRIES)
  for (const mode of OPERATING_MODES)
    for (const legacy of [false, true])
      for (const tse of [false, true])
        cases.push({ country, mode, legacy, tse });

function expected(c: Case) {
  const cash = c.mode === 'full' && (c.country !== 'DE' || c.legacy || c.tse);
  const cashError =
    c.mode === 'orders_only'
      ? 'ORDER_ONLY_MODE'
      : c.mode === 'cashless'
        ? 'CASH_PAYMENTS_DISABLED'
        : cash
          ? null
          : 'TSE_REQUIRED_FOR_CASH';
  return {
    cash,
    cashError,
    payments: c.mode !== 'orders_only',
    prices: c.mode !== 'orders_only',
    // Seit 2026-11-19: `full` auch in Deutschland ohne TSE waehlbar.
    fullSelectable: true,
    // Bescheinigung in DE, solange kein Bargeld moeglich ist (auch `full`
    // ohne TSE, nicht Bestand).
    certificate: c.country === 'DE' && !cash,
  };
}

describe('operating mode matrix (country × mode × legacy × TSE)', () => {
  it.each(cases)('%o', (c) => {
    tseStatus.isActive = () => c.tse;
    const org = {
      id: 'org-1',
      country: c.country,
      operatingMode: c.mode,
      operatingModeLegacy: c.legacy,
    };
    const want = expected(c);

    expect(hasActiveTse(org)).toBe(c.tse);
    expect(isCashAllowed(org)).toBe(want.cash);
    expect(arePricesVisible(org)).toBe(want.prices);
    expect(codeOf(() => assertCashAllowed(org, PaymentMethod.CASH))).toBe(
      want.cashError,
    );
    // Reiner Bargeldvorgang (Kassenlade, Pfand-Auszahlung) wie Barzahlung.
    expect(codeOf(() => assertCashAllowed(org))).toBe(want.cashError);
    // Karte: nur in orders_only gesperrt (dort per assertPaymentsAllowed).
    expect(codeOf(() => assertCashAllowed(org, PaymentMethod.CARD))).toBeNull();
    expect(codeOf(() => assertPaymentsAllowed(org))).toBe(
      want.payments ? null : 'ORDER_ONLY_MODE',
    );
    expect(modeUnavailableReason(org, 'orders_only')).toBeNull();
    expect(modeUnavailableReason(org, 'cashless')).toBeNull();
    expect(modeUnavailableReason(org, 'full')).toBe(
      want.fullSelectable ? null : 'country_required',
    );
    // Testzahlungen sind kein Geld: ausser in „Nur Bons“ nie von der
    // Bargeld-Sperre betroffen (die Bestellung prueft assertTestPaymentAllowed).
    for (const method of [PaymentMethod.TEST_CASH, PaymentMethod.TEST_CARD]) {
      expect(codeOf(() => assertCashAllowed(org, method))).toBe(
        c.mode === 'orders_only' ? 'ORDER_ONLY_MODE' : null,
      );
    }
    expect(isCertificateAvailable(org)).toBe(want.certificate);
    expect(operatingModeView(org)).toMatchObject({
      country: c.country,
      operatingMode: c.mode,
      operatingModeLegacy: c.legacy,
      tseActive: c.tse,
      cashAllowed: want.cash,
      pricesVisible: want.prices,
    });
  });
});

describe('operating mode helper', () => {
  it('unknown or missing values count as full (legacy organizations)', () => {
    expect(getOperatingMode(undefined)).toBe('full');
    expect(getOperatingMode({})).toBe('full');
    expect(getOperatingMode({ operatingMode: 'order_only' })).toBe('full');
    expect(getOperatingMode({ operatingMode: 'ORDERS_ONLY' })).toBe('full');
    expect(getOperatingMode({ operatingMode: 'orders_only' })).toBe(
      'orders_only',
    );
  });

  it('DE full without TSE: selectable, but cash stays blocked live', () => {
    const org = { id: 'org-1', country: 'DE', operatingMode: 'cashless' };
    expect(modeUnavailableReason(org, 'full')).toBeNull();
    const full = { ...org, operatingMode: 'full', operatingModeLegacy: false };
    // Gewaehlt, aber ohne aktive TSE: kein Bargeld, Karte geht.
    expect(isCashAllowed(full)).toBe(false);
    expect(codeOf(() => assertCashAllowed(full, PaymentMethod.CASH))).toBe(
      'TSE_REQUIRED_FOR_CASH',
    );
    expect(codeOf(() => assertCashAllowed(full))).toBe('TSE_REQUIRED_FOR_CASH');
    expect(
      codeOf(() => assertCashAllowed(full, PaymentMethod.CARD)),
    ).toBeNull();
    // Bescheinigung: kein Bargeld moeglich.
    expect(isCertificateAvailable(full)).toBe(true);
    expect(operatingModeView(full)).toMatchObject({
      operatingMode: 'full',
      cashAllowed: false,
      tokensAllowed: false,
    });
    // Mit TSE: Bargeld, keine Bescheinigung.
    tseStatus.isActive = () => true;
    expect(isCashAllowed(full)).toBe(true);
    expect(isCertificateAvailable(full)).toBe(false);
  });

  it('without a country no mode can be chosen, cash follows the mode', () => {
    const org = { operatingMode: 'full', operatingModeLegacy: true };
    expect(modeUnavailableReason(org, 'cashless')).toBe('country_required');
    expect(modeUnavailableReason(org, 'full')).toBe('country_required');
    expect(isCashAllowed(org)).toBe(true);
    expect(isCashAllowed({ operatingMode: 'cashless' })).toBe(false);
  });

  it('the TSE stub is false by default and needs an organization', () => {
    expect(hasActiveTse({ id: 'org-1', country: 'DE' })).toBe(false);
    tseStatus.isActive = () => true;
    expect(hasActiveTse(null)).toBe(false);
    expect(hasActiveTse({ id: 'org-1' })).toBe(true);
  });

  it('new organizations: full without legacy everywhere, also self-hosted', () => {
    expect(initialOperatingMode('DE', false)).toMatchObject({
      operatingMode: 'full',
      operatingModeLegacy: false,
    });
    expect(initialOperatingMode('de', false).operatingMode).toBe('full');
    for (const country of ['AT', 'CH', 'FR', null]) {
      expect(initialOperatingMode(country, false)).toMatchObject({
        operatingMode: 'full',
        operatingModeLegacy: false,
      });
    }
    // Eigene Installation: wie gehostet, kein Bestand mehr (2026-12-01).
    for (const country of ['DE', 'AT', 'CH', null]) {
      expect(initialOperatingMode(country, true)).toMatchObject({
        operatingMode: 'full',
        operatingModeLegacy: false,
      });
    }
  });

  it('new self-hosted organizations: no cash in DE without TSE, cash elsewhere', () => {
    const de = { country: 'DE', ...initialOperatingMode('DE', true) };
    expect(isCashAllowed(de)).toBe(false);
    expect(() => assertCashAllowed(de, PaymentMethod.CASH)).toThrow(
      ForbiddenException,
    );
    // Karte, Online und Testzahlungen wie gehostet.
    expect(() => assertCashAllowed(de, PaymentMethod.CARD)).not.toThrow();
    expect(() =>
      assertCashAllowed(de, PaymentMethod.SUMUP_ONLINE),
    ).not.toThrow();
    expect(() => assertCashAllowed(de, 'test_cash')).not.toThrow();
    const at = { country: 'AT', ...initialOperatingMode('AT', true) };
    expect(isCashAllowed(at)).toBe(true);
  });

  describe('ALLOW_CASH_WITHOUT_TSE', () => {
    const saved = {
      mode: process.env.DEPLOYMENT_MODE,
      flag: process.env.ALLOW_CASH_WITHOUT_TSE,
    };
    const set = (mode: string | undefined, flag: string | undefined) => {
      if (mode === undefined) delete process.env.DEPLOYMENT_MODE;
      else process.env.DEPLOYMENT_MODE = mode;
      if (flag === undefined) delete process.env.ALLOW_CASH_WITHOUT_TSE;
      else process.env.ALLOW_CASH_WITHOUT_TSE = flag;
    };
    afterEach(() => set(saved.mode, saved.flag));

    const de = {
      country: 'DE',
      operatingMode: 'full',
      operatingModeLegacy: false,
    };

    it('only takes effect on self-hosted installations with the flag', () => {
      expect(
        isCashWithoutTseAllowedByOperator({
          DEPLOYMENT_MODE: 'selfhosted',
          ALLOW_CASH_WITHOUT_TSE: 'true',
        }),
      ).toBe(true);
      expect(
        isCashWithoutTseAllowedByOperator({
          DEPLOYMENT_MODE: 'selfhosted',
          ALLOW_CASH_WITHOUT_TSE: ' TRUE ',
        }),
      ).toBe(true);
      for (const env of [
        { DEPLOYMENT_MODE: 'selfhosted' },
        { DEPLOYMENT_MODE: 'selfhosted', ALLOW_CASH_WITHOUT_TSE: 'false' },
        { DEPLOYMENT_MODE: 'selfhosted', ALLOW_CASH_WITHOUT_TSE: '1' },
        { DEPLOYMENT_MODE: 'saas', ALLOW_CASH_WITHOUT_TSE: 'true' },
        { ALLOW_CASH_WITHOUT_TSE: 'true' },
      ]) {
        expect(isCashWithoutTseAllowedByOperator(env)).toBe(false);
      }
    });

    it('self-hosted with flag: cash in DE without TSE, with warning flag', () => {
      set('selfhosted', 'true');
      expect(isCashAllowed(de)).toBe(true);
      expect(() => assertCashAllowed(de, PaymentMethod.CASH)).not.toThrow();
      expect(() => assertCashAllowed(de)).not.toThrow();
      expect(isCashWithoutTseByOperator(de)).toBe(true);
      expect(operatingModeView(de)).toMatchObject({
        cashAllowed: true,
        cashWithoutTseByOperator: true,
        // Wertmarken bleiben in Deutschland an die TSE gebunden.
        tokensAllowed: false,
      });
      expect(isTokensAllowed(de)).toBe(false);
      // Keine Herstellerbescheinigung, Bargeld ist ja moeglich.
      expect(isCertificateAvailable(de)).toBe(false);
    });

    it('self-hosted with flag: other modes and countries unchanged', () => {
      set('selfhosted', 'true');
      const cashless = { ...de, operatingMode: 'cashless' };
      expect(isCashAllowed(cashless)).toBe(false);
      expect(() => assertCashAllowed(cashless, PaymentMethod.CASH)).toThrow(
        ForbiddenException,
      );
      expect(isCashAllowed({ ...de, operatingMode: 'orders_only' })).toBe(
        false,
      );
      // Keine Warnung, wo Bargeld ohnehin erlaubt ist.
      expect(isCashWithoutTseByOperator({ ...de, country: 'AT' })).toBe(false);
      expect(
        isCashWithoutTseByOperator({ ...de, operatingModeLegacy: true }),
      ).toBe(false);
      tseStatus.isActive = () => true;
      expect(isCashWithoutTseByOperator(de)).toBe(false);
      tseStatus.isActive = () => false;
      expect(isCashWithoutTseByOperator(cashless)).toBe(false);
    });

    it('self-hosted without flag: cash in DE blocked', () => {
      set('selfhosted', undefined);
      expect(isCashAllowed(de)).toBe(false);
      expect(() => assertCashAllowed(de, PaymentMethod.CASH)).toThrow(
        ForbiddenException,
      );
      expect(operatingModeView(de).cashWithoutTseByOperator).toBe(false);
    });

    it('hosted (saas): flag ignored', () => {
      set('saas', 'true');
      expect(isCashAllowed(de)).toBe(false);
      expect(() => assertCashAllowed(de, PaymentMethod.CASH)).toThrow(
        ForbiddenException,
      );
      expect(isCashWithoutTseByOperator(de)).toBe(false);
      set(undefined, 'true');
      expect(isCashAllowed(de)).toBe(false);
    });
  });

  it('cash errors say what to do', () => {
    let error: unknown;
    try {
      assertCashAllowed(
        { country: 'DE', operatingMode: 'full', operatingModeLegacy: false },
        PaymentMethod.CASH,
      );
    } catch (e) {
      error = e;
    }
    expect((error as ForbiddenException).getStatus()).toBe(403);
    const response = (error as ForbiddenException).getResponse() as {
      code: string;
      message: string;
    };
    expect(response.code).toBe('TSE_REQUIRED_FOR_CASH');
    expect(response.message).toContain('zertifizierten TSE');
  });

  it('PayPal, SumUp Online, Google Pay and Apple Pay count as online prepayment', () => {
    for (const m of [
      PaymentMethod.PAYPAL,
      PaymentMethod.SUMUP_ONLINE,
      PaymentMethod.GOOGLE_PAY,
      PaymentMethod.APPLE_PAY,
    ]) {
      expect(isOnlinePrepaymentMethod(m)).toBe(true);
    }
    for (const m of [
      PaymentMethod.CASH,
      PaymentMethod.CARD,
      PaymentMethod.SUMUP_TERMINAL,
      'voucher',
      null,
    ]) {
      expect(isOnlinePrepaymentMethod(m)).toBe(false);
    }
  });

  it('strips the interim mode fields from incoming settings', () => {
    const settings = {
      vatExempt: true,
      operatingMode: 'order_only',
      operatingModeSince: 'x',
      payments: { cashless: true, changedAt: 'y' },
    };
    expect(stripModeSettings(settings)).toEqual({ vatExempt: true });
    expect(
      stripModeSettings({ payments: { cashless: false, other: 1 } }),
    ).toEqual({ payments: { other: 1 } });
    expect(stripModeSettings(undefined)).toBeUndefined();
  });

  it('keeps settings.address.country a copy of the column', () => {
    const incoming = { address: { city: 'Wien', country: 'DE' } };
    keepCountryMirror(incoming, 'AT');
    expect(incoming.address.country).toBe('AT');
    keepCountryMirror(incoming, null);
    expect(incoming.address).toEqual({ city: 'Wien' });
  });
});

describe('„Bargeldlos“: positive list of payment methods (AEAO zu § 146a Nr. 1.2)', () => {
  const cashless = {
    country: 'DE',
    operatingMode: 'cashless',
    operatingModeLegacy: false,
  };

  function reasonOf(fn: () => void): string | undefined {
    try {
      fn();
      return undefined;
    } catch (e) {
      return ((e as ForbiddenException).getResponse() as { reason?: string })
        .reason;
    }
  }

  it('lists card (terminal/SumUp) and online PSP payments only', () => {
    expect([...CASHLESS_PAYMENT_METHODS].sort()).toEqual(
      [
        'apple_pay',
        'card',
        'google_pay',
        'paypal',
        'sumup_online',
        'sumup_terminal',
      ].sort(),
    );
    // Jede heutige Zahlart ausser Bargeld steht auf der Liste — kommt eine
    // neue dazu (Wertmarke, Guthaben …), ist sie in „Bargeldlos“ gesperrt,
    // bis sie hier ausdruecklich aufgenommen wird.
    for (const m of Object.values(PaymentMethod)) {
      // Bargeld und Wertmarken („an Geldes statt“) stehen nie darauf,
      // Testzahlungen auch nicht (kein Geld; eigene Pruefung je Bestellung).
      expect(isCashlessPaymentMethod(m)).toBe(
        m !== PaymentMethod.CASH &&
          m !== PaymentMethod.TOKENS &&
          m !== PaymentMethod.TEST_CASH &&
          m !== PaymentMethod.TEST_CARD,
      );
    }
    expect(isCashlessPaymentMethod(null)).toBe(false);
    expect(isCashlessPaymentMethod(undefined)).toBe(false);
  });

  it.each(CASHLESS_PAYMENT_METHODS.map((m) => [m]))(
    'cashless accepts %s',
    (method) => {
      expect(codeOf(() => assertCashAllowed(cashless, method))).toBeNull();
    },
  );

  it.each([['voucher'], ['token'], ['credit'], ['customer_account']])(
    'cashless rejects a method that is not on the list (%s) with 403 and a reason',
    (method) => {
      expect(codeOf(() => assertCashAllowed(cashless, method))).toBe(
        'CASH_PAYMENTS_DISABLED',
      );
      expect(reasonOf(() => assertCashAllowed(cashless, method))).toBe(
        'PAYMENT_METHOD_NOT_ALLOWED_CASHLESS',
      );
      let error: unknown;
      try {
        assertCashAllowed(cashless, method);
      } catch (e) {
        error = e;
      }
      expect((error as ForbiddenException).getStatus()).toBe(403);
      const response = (error as ForbiddenException).getResponse() as {
        message: string;
        params: { method: string };
      };
      expect(response.message).toContain('Deine Organisation');
      expect(response.message).toContain('Wertmarken');
      expect(response.params).toEqual({ method });
    },
  );

  it('cash in cashless keeps the plain cash error (no reason)', () => {
    expect(reasonOf(() => assertCashAllowed(cashless, 'cash'))).toBeUndefined();
    expect(reasonOf(() => assertCashAllowed(cashless))).toBeUndefined();
  });

  it('orders_only still rejects every payment, full treats unknown methods like cash', () => {
    const ordersOnly = { ...cashless, operatingMode: 'orders_only' };
    expect(codeOf(() => assertCashAllowed(ordersOnly, 'voucher'))).toBe(
      'ORDER_ONLY_MODE',
    );
    // Karte und Online sperrt dort assertPaymentsAllowed (jede Zahlung).
    expect(codeOf(() => assertPaymentsAllowed(ordersOnly))).toBe(
      'ORDER_ONLY_MODE',
    );
    // Alle Funktionen in DE ohne TSE: was nicht auf der Liste steht, braucht
    // wie Bargeld eine TSE; mit TSE bzw. ausserhalb DE geht es.
    const full = { ...cashless, operatingMode: 'full' };
    expect(codeOf(() => assertCashAllowed(full, 'voucher'))).toBe(
      'TSE_REQUIRED_FOR_CASH',
    );
    expect(
      codeOf(() => assertCashAllowed({ ...full, country: 'AT' }, 'voucher')),
    ).toBeNull();
  });
});

describe('closing orders without payment', () => {
  it('counter orders complete once nothing is left at a station', () => {
    expect(
      shouldAutoCompleteOrderOnly('counter_pickup', [
        item(OrderItemStatus.PENDING),
      ]),
    ).toBe(true);
    expect(
      shouldAutoCompleteOrderOnly('takeaway', [
        item(OrderItemStatus.PENDING),
        item(OrderItemStatus.DELIVERED, 's1'),
        item(OrderItemStatus.CANCELLED, 's1'),
      ]),
    ).toBe(true);
    expect(
      shouldAutoCompleteOrderOnly('counter_pickup', [
        item(OrderItemStatus.READY, 's1'),
      ]),
    ).toBe(false);
    expect(
      shouldAutoCompleteOrderOnly('counter_pickup', [
        item(OrderItemStatus.CANCELLED),
      ]),
    ).toBe(false);
  });

  it('table orders never complete by themselves', () => {
    expect(
      shouldAutoCompleteOrderOnly('table_service', [
        item(OrderItemStatus.DELIVERED, 's1'),
      ]),
    ).toBe(false);
  });

  it('cannot be closed while a station is still working', () => {
    const items = [
      item(OrderItemStatus.READY, 's1'),
      item(OrderItemStatus.PREPARING, 's1'),
      item(OrderItemStatus.PENDING),
    ];
    expect(itemsStillInProduction(items)).toHaveLength(1);
    let error: unknown;
    try {
      assertOrderOnlyCompletable(items);
    } catch (e) {
      error = e;
    }
    expect((error as BadRequestException).getResponse()).toMatchObject({
      reason: 'ORDER_ITEMS_IN_PRODUCTION',
    });
    expect(() =>
      assertOrderOnlyCompletable([item(OrderItemStatus.READY, 's1')]),
    ).not.toThrow();
  });

  it('on completion everything not at a station any more counts as handed over', () => {
    const now = new Date('2026-11-01T12:00:00Z');
    const items = [
      { ...item(OrderItemStatus.PENDING), deliveredAt: null }, // Getraenk ohne Station
      { ...item(OrderItemStatus.READY), deliveredAt: null },
      { ...item(OrderItemStatus.READY, 's1'), deliveredAt: null },
      { ...item(OrderItemStatus.PREPARING, 's1'), deliveredAt: null },
      { ...item(OrderItemStatus.DELIVERED, 's1'), deliveredAt: null },
      { ...item(OrderItemStatus.CANCELLED), deliveredAt: null },
    ];
    const changed = handOverOnCompletion(items, now);
    expect(changed).toHaveLength(3);
    expect(items.map((i) => i.status)).toEqual([
      OrderItemStatus.DELIVERED,
      OrderItemStatus.DELIVERED,
      OrderItemStatus.DELIVERED,
      OrderItemStatus.PREPARING,
      OrderItemStatus.DELIVERED,
      OrderItemStatus.CANCELLED,
    ]);
    expect(changed.every((i) => i.deliveredAt === now)).toBe(true);
    expect(items[4].deliveredAt).toBeNull();
  });
});
