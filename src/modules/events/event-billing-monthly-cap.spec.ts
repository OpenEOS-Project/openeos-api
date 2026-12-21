import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { EventBillingService, type EventPrice } from './event-billing.service';
import { BillingAuditService } from './billing-audit.service';
import { StripeInvoiceService } from './stripe-invoice.service';
import { MonthlyPriceCapService } from './monthly-price-cap.service';
import { Event } from '../../database/entities/event.entity';
import { Organization } from '../../database/entities/organization.entity';
import { User } from '../../database/entities';
import { OrganizationsService } from '../organizations/organizations.service';
import { StripeService } from '../stripe/stripe.service';
import { EventUnlockCancellationService } from './event-unlock-cancellation.service';
import { EmailService } from '../email/email.service';
import { PlatformSettingsService } from '../platform-settings/platform-settings.service';
import type { TseAutoActivationService } from '../tse/tse-auto-activation.service';
import type { BookingConfirmationService } from '../legal/booking-confirmation.service';

/** Argument eines Aufrufs eines Mocks (erster Aufruf). */
function argOf<T>(mock: jest.Mock, index = 0): T {
  return (mock.mock.calls as unknown[][])[0][index] as T;
}

interface CheckoutArgs {
  amountInCents: number;
  productDescription: string;
  metadata: Record<string, string>;
  idempotencyKey: string;
  extraLines?: { amountInCents: number }[];
}

/** Reines Datum wie aus dem Formular: Mitternacht in Berlin. */
function day(key: string): Date {
  const offset =
    Number(key.slice(5, 7)) >= 4 && Number(key.slice(5, 7)) <= 10
      ? '+02:00'
      : '+01:00';
  return new Date(`${key}T00:00${offset}`);
}

/**
 * Monatsdeckel im Kaufweg: Vorschau, Abrechnungsansicht, Zahlungsseite,
 * Freischaltung ohne Zahlung, Verbuchen einer Zahlung und Rechnung.
 */
describe('EventBillingService – Monatsdeckel', () => {
  const user = { id: 'user-1', email: 'u@example.com' } as User;

  function setup(
    options: {
      event?: Partial<Event>;
      /** Andere gueltige Freischaltungen der Organisation. */
      others?: Partial<Event>[];
      billedBefore?: boolean;
      monthlyCap?: number;
      tseSurcharge?: number;
      billingMode?: 'online' | 'invoice';
      invoiceAvailable?: boolean;
      organization?: Partial<Organization>;
    } = {},
  ) {
    const organization = {
      id: 'org-1',
      name: 'Musikverein',
      country: 'AT',
      eventPriceOverride: null,
      discountPercent: null,
      discountValidUntil: null,
      billingMode: options.billingMode ?? 'online',
      billingEmail: 'kasse@example.com',
      billingAddress: {
        name: 'Musikverein e.V.',
        street: 'Weg 1',
        zip: '12345',
        city: 'Ort',
        country: 'AT',
      },
      settings: {
        timezone: 'Europe/Berlin',
        legalName: 'Musikverein e.V.',
        taxNumber: '12/345/67890',
        contact: { address: 'Weg 1', zipCode: '12345', city: 'Ort' },
      },
      ...options.organization,
    } as unknown as Organization;

    const event = {
      id: 'event-1',
      organizationId: organization.id,
      name: 'Weihnachtsmarkt',
      startDate: day('2026-12-01'),
      endDate: day('2026-12-12'),
      operatingMode: null,
      operatingModeSince: null,
      billingStatus: 'none',
      priceCharged: null,
      billedDays: null,
      billingBreakdown: null,
      ...options.event,
    } as Event;

    const others = (options.others ?? []).map(
      (o, i) =>
        ({
          id: `other-${i}`,
          organizationId: organization.id,
          name: `Fest ${i + 1}`,
          billingStatus: 'paid',
          billingBreakdown: null,
          ...o,
        }) as Event,
    );

    const queryBuilder = {
      withDeleted: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      getCount: () => Promise.resolve(options.billedBefore === false ? 0 : 1),
      getMany: () => Promise.resolve(others),
    };
    const eventRepository = {
      findOne: jest.fn().mockResolvedValue(event),
      save: jest.fn((e: Event) => Promise.resolve(e)),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: () => queryBuilder,
    };
    const organizationRepository = {
      findOne: jest.fn().mockResolvedValue(organization),
      save: jest.fn((o: Organization) => Promise.resolve(o)),
    };
    const config: Record<string, unknown> = {
      'billing.eventPriceEur': 25,
      'billing.monthlyCapEur': options.monthlyCap ?? 149,
      'billing.firstEventDiscountPercent': 20,
      'billing.testEventMaxOrders': 25,
      APP_URL: 'https://app.test',
    };
    const configService = {
      get: (key: string, fallback?: unknown) => config[key] ?? fallback,
    } as unknown as ConfigService;
    const stripeService = {
      isConfigured: true,
      ensureCustomer: jest.fn().mockResolvedValue('cus_1'),
      createCheckoutSession: jest
        .fn()
        .mockResolvedValue({ id: 'cs_1', url: 'https://stripe.test/cs_1' }),
      getCheckoutSession: jest.fn(),
      createAndSendInvoice: jest.fn(),
    };
    const audit = {
      record: jest.fn(),
      hasEntryWithDetail: jest.fn().mockResolvedValue(false),
    };
    const emailService = {
      sendAdminBillingAlert: jest.fn(),
      sendEventInvoiceIssuedEmail: jest.fn(),
    };
    const invoiceService = {
      isAvailable: options.invoiceAvailable ?? false,
      daysUntilDue: () => 14,
      issue: jest.fn().mockResolvedValue({
        customerId: 'cus_1',
        snapshot: { stripeInvoiceId: 'in_1', stripeInvoiceNumber: 'R-1' },
      }),
    };
    const surcharge = options.tseSurcharge ?? 0;
    const tseAuto = {
      checkoutTerms: () => ({
        offer: surcharge > 0 ? 'optional' : null,
        surcharge,
        missing: [],
        comingSoon: false,
      }),
      inclusionFor: (_o: unknown, withTse: boolean | null | undefined) =>
        surcharge > 0 ? withTse === true : null,
      surchargeFor: (included: boolean | null) =>
        included === true ? surcharge : 0,
      onEventUnlocked: jest.fn(),
    };
    const bookingConfirmation = { send: jest.fn() };
    const capService = new MonthlyPriceCapService(
      eventRepository as unknown as Repository<Event>,
      configService,
    );

    const service = new EventBillingService(
      eventRepository as unknown as Repository<Event>,
      organizationRepository as unknown as Repository<Organization>,
      {
        checkPermission: jest.fn(),
        checkRole: jest.fn(),
      } as unknown as OrganizationsService,
      emailService as unknown as EmailService,
      {
        resolveNotificationTarget: jest.fn().mockResolvedValue(null),
        resolvePlatformAdminEmail: jest
          .fn()
          .mockResolvedValue('ops@example.com'),
      } as unknown as PlatformSettingsService,
      stripeService as unknown as StripeService,
      configService,
      {
        describe: jest.fn().mockResolvedValue({
          allowed: false,
          deadline: null,
          timezone: 'Europe/Berlin',
          blockedReason: 'not_paid',
        }),
        lastCancellation: jest.fn().mockResolvedValue(null),
        wasCheckoutCancelled: jest.fn().mockResolvedValue(false),
      } as unknown as EventUnlockCancellationService,
      audit as unknown as BillingAuditService,
      invoiceService as unknown as StripeInvoiceService,
      tseAuto as unknown as TseAutoActivationService,
      bookingConfirmation as unknown as BookingConfirmationService,
      undefined,
      undefined,
      capService,
    );

    return {
      service,
      event,
      eventRepository,
      stripeService,
      audit,
      emailService,
      invoiceService,
      bookingConfirmation,
    };
  }

  describe('Preis', () => {
    it.each([
      ['2026-12-01', '2026-12-03', 3, 75],
      ['2026-12-01', '2026-12-05', 5, 125],
      ['2026-12-01', '2026-12-12', 12, 149],
      ['2026-12-01', '2026-12-30', 30, 149],
      ['2027-05-01', '2027-09-30', 153, 5 * 149],
    ])('%s bis %s: %i Tage → %d €', async (start, end, days, total) => {
      const { service } = setup();
      const preview = await service.previewPrice('org-1', start, end, user);
      expect(preview.days).toBe(days);
      expect(preview.price).toBe(days * 25);
      expect(preview.cappedPrice).toBe(total);
      expect(preview.finalPrice).toBe(total);
      expect(preview.monthlyCap).toBe(149);
    });

    it.each([
      // Aktion (30 %), Starterbonus (20 %) und Deckel: nur der hoehere Nachlass.
      ['30.00', '2099-12-31', 104.3, 30, 'organization'],
      ['10.00', '2099-12-31', 119.2, 20, 'first-event'],
      ['30.00', '2020-12-31', 119.2, 20, 'first-event'],
    ])(
      'Nachlass %s %% bis %s auf den gedeckelten Betrag → %d €',
      async (discountPercent, until, total, percent, reason) => {
        const { service } = setup({
          billedBefore: false,
          organization: {
            discountPercent: discountPercent as unknown as number,
            discountValidUntil: until as unknown as Date,
          },
        });
        const preview = await service.previewPrice(
          'org-1',
          '2026-12-01',
          '2026-12-12',
          user,
        );
        expect(preview.cappedPrice).toBe(149);
        expect(preview.finalPrice).toBe(total);
        expect(preview.discountPercent).toBe(percent);
        expect(preview.discountReason).toBe(reason);
        expect(preview.discountValidUntil).toBe(
          reason === 'organization' ? until : null,
        );
      },
    );

    it('Abrechnungsansicht zeigt die Aufteilung je Monat', async () => {
      const { service } = setup({
        event: { startDate: day('2026-11-28'), endDate: day('2026-12-12') },
      });
      const info = await service.getBillingInfo('org-1', 'event-1', user);
      expect(info.months).toEqual([
        { month: '2026-11', days: 3, base: 75, charged: 75 },
        { month: '2026-12', days: 12, base: 300, charged: 149 },
      ]);
      expect(info.finalPrice).toBe(224);
    });

    it('rechnet ab, was andere Freischaltungen im Monat schon bezahlt haben', async () => {
      const { service } = setup({
        event: { startDate: day('2026-12-10'), endDate: day('2026-12-12') },
        others: [
          {
            startDate: day('2026-12-01'),
            endDate: day('2026-12-05'),
            billingBreakdown: {
              pricePerDay: 25,
              monthlyCap: 149,
              months: [{ month: '2026-12', days: 5, base: 125, charged: 125 }],
            },
          },
        ],
      });
      const info = await service.getBillingInfo('org-1', 'event-1', user);
      expect(info.finalPrice).toBe(24);
    });

    it('Altfaelle ohne Aufteilung zaehlen mit vollem Tagespreis', async () => {
      const { service } = setup({
        event: { startDate: day('2026-12-10'), endDate: day('2026-12-12') },
        others: [
          // vor dem Deckel bezahlt: 4 Tage = 100 €
          { startDate: day('2026-12-01'), endDate: day('2026-12-04') },
        ],
      });
      const info = await service.getBillingInfo('org-1', 'event-1', user);
      expect(info.finalPrice).toBe(49);
    });

    it('Erstnachlass gilt auf den gedeckelten Betrag', async () => {
      const { service } = setup({ billedBefore: false });
      const info = await service.getBillingInfo('org-1', 'event-1', user);
      expect(info.cappedPrice).toBe(149);
      expect(info.discountPercent).toBe(20);
      expect(info.finalPrice).toBe(119.2);
    });

    it('BILLING_MONTHLY_CAP_EUR=0 schaltet den Deckel ab', async () => {
      const { service } = setup({ monthlyCap: 0 });
      const info = await service.getBillingInfo('org-1', 'event-1', user);
      expect(info.monthlyCap).toBe(0);
      expect(info.finalPrice).toBe(300);
    });

    it('freigeschaltet: gilt die beim Kauf festgehaltene Aufteilung', async () => {
      const { service } = setup({
        event: {
          billingStatus: 'paid',
          priceCharged: 24,
          billedDays: 3,
          startDate: day('2026-12-10'),
          endDate: day('2026-12-12'),
          billingBreakdown: {
            pricePerDay: 25,
            monthlyCap: 149,
            months: [{ month: '2026-12', days: 3, base: 75, charged: 24 }],
          },
        },
      });
      const info = await service.getBillingInfo('org-1', 'event-1', user);
      expect(info.cappedPrice).toBe(24);
      expect(info.finalPrice).toBe(24);
      expect(info.months[0].charged).toBe(24);
    });
  });

  describe('Zahlungsseite', () => {
    it('Betrag, Beschreibung und Metadaten mit Monatsdeckel', async () => {
      const { service, stripeService, event } = setup();
      await service.createStripeCheckout('org-1', 'event-1', user);
      const args = argOf<CheckoutArgs>(stripeService.createCheckoutSession);
      expect(args.amountInCents).toBe(14900);
      expect(args.productDescription.replace(/\s/g, ' ')).toContain(
        'Dezember 2026: 12 Tage, Monatsdeckel 149,00 € statt 300,00 €',
      );
      expect(args.metadata.months).toBe('2026-12:12:300:149');
      expect(args.metadata.monthlyCap).toBe('149');
      expect(args.idempotencyKey).toContain(':m2026-12:12:300:149');
      expect(event.billingStatus).toBe('pending');
    });

    it('im Deckel enthalten: ohne Zahlung freigeschaltet', async () => {
      const { service, stripeService, event, bookingConfirmation } = setup({
        event: { startDate: day('2026-12-20'), endDate: day('2026-12-21') },
        others: [
          {
            billingBreakdown: {
              pricePerDay: 25,
              monthlyCap: 149,
              months: [{ month: '2026-12', days: 12, base: 300, charged: 149 }],
            },
          },
        ],
      });
      const result = await service.createStripeCheckout(
        'org-1',
        'event-1',
        user,
      );
      expect(result).toEqual({
        checkoutUrl: 'https://app.test/events?payment=success&eventId=event-1',
        unlockedWithoutPayment: true,
      });
      expect(stripeService.createCheckoutSession).not.toHaveBeenCalled();
      expect(event.billingStatus).toBe('paid');
      expect(event.priceCharged).toBe(0);
      expect(event.billedDays).toBe(2);
      expect(event.stripeCheckoutSessionId).toBeNull();
      expect(event.billingBreakdown?.months).toEqual([
        { month: '2026-12', days: 2, base: 50, charged: 0 },
      ]);
      expect(bookingConfirmation.send).toHaveBeenCalledWith(
        expect.objectContaining({ paymentMethod: 'none', amount: 0 }),
      );
    });

    it('TSE-Zuschlag bleibt je Veranstaltung, auch wenn der Deckel alles abdeckt', async () => {
      const { service, stripeService } = setup({
        tseSurcharge: 10,
        event: { startDate: day('2026-12-20'), endDate: day('2026-12-21') },
        others: [
          {
            billingBreakdown: {
              pricePerDay: 25,
              monthlyCap: 149,
              months: [{ month: '2026-12', days: 12, base: 300, charged: 149 }],
            },
          },
        ],
      });
      await service.createStripeCheckout('org-1', 'event-1', user, {
        withTse: true,
      });
      const args = argOf<CheckoutArgs>(stripeService.createCheckoutSession);
      expect(args.amountInCents).toBe(0);
      expect(args.extraLines).toEqual([
        expect.objectContaining({ amountInCents: 1000 }),
      ]);
    });

    it('auf Rechnung, im Deckel enthalten: keine Rechnung ueber 0 €', async () => {
      const { service, invoiceService, event } = setup({
        billingMode: 'invoice',
        invoiceAvailable: true,
        event: { startDate: day('2026-12-20'), endDate: day('2026-12-21') },
        others: [
          {
            billingStatus: 'invoice',
            billingBreakdown: {
              pricePerDay: 25,
              monthlyCap: 149,
              months: [{ month: '2026-12', days: 12, base: 300, charged: 149 }],
            },
          },
        ],
      });
      await service.orderInvoice(
        'org-1',
        'event-1',
        {
          billingName: 'Musikverein e.V.',
          billingEmail: 'kasse@example.com',
          billingAddress: { street: 'Weg 1', zip: '12345', city: 'Ort' },
        } as never,
        user,
      );
      expect(invoiceService.issue).not.toHaveBeenCalled();
      expect(event.billingStatus).toBe('paid');
      expect(event.priceCharged).toBe(0);
    });

    it('auf Rechnung: Aufteilung wird festgehalten und an die Rechnung gegeben', async () => {
      const { service, invoiceService, event } = setup({
        billingMode: 'invoice',
        invoiceAvailable: true,
      });
      await service.orderInvoice(
        'org-1',
        'event-1',
        {
          billingName: 'Musikverein e.V.',
          billingEmail: 'kasse@example.com',
          billingAddress: { street: 'Weg 1', zip: '12345', city: 'Ort' },
        } as never,
        user,
      );
      expect(event.priceCharged).toBe(149);
      expect(event.billingBreakdown).toEqual({
        pricePerDay: 25,
        monthlyCap: 149,
        months: [{ month: '2026-12', days: 12, base: 300, charged: 149 }],
      });
      const { price } = argOf<{ price: EventPrice }>(invoiceService.issue);
      expect(price.cappedPrice).toBe(149);
    });
  });

  describe('Zahlung verbuchen', () => {
    function session(amount: number, months: string) {
      return {
        id: 'cs_1',
        payment_status: 'paid',
        amount_total: amount * 100,
        currency: 'eur',
        metadata: {
          eventId: 'event-1',
          organizationId: 'org-1',
          days: '12',
          months,
          pricePerDay: '25',
          monthlyCap: '149',
        },
      };
    }

    it('haelt die Aufteilung der Zahlungsseite fest', async () => {
      const { service, stripeService, eventRepository, audit } = setup({
        event: { billingStatus: 'pending', stripeCheckoutSessionId: 'cs_1' },
      });
      stripeService.getCheckoutSession.mockResolvedValue(
        session(149, '2026-12:12:300:149'),
      );
      await service.settleStripePayment('cs_1');
      const patch = argOf<Partial<Event>>(eventRepository.update, 1);
      expect(patch.priceCharged).toBe(149);
      expect(patch.billingBreakdown).toEqual({
        pricePerDay: 25,
        monthlyCap: 149,
        months: [{ month: '2026-12', days: 12, base: 300, charged: 149 }],
      });
      expect(audit.record).not.toHaveBeenCalled();
    });

    it('zwei Zahlungsseiten im selben Monat: die zweite ist zu hoch → Betreiber erstattet', async () => {
      const { service, stripeService, eventRepository, audit, emailService } =
        setup({
          event: { billingStatus: 'pending', stripeCheckoutSessionId: 'cs_1' },
          others: [
            {
              // inzwischen bezahlt: 5 Tage im Dezember
              billingBreakdown: {
                pricePerDay: 25,
                monthlyCap: 149,
                months: [
                  { month: '2026-12', days: 5, base: 125, charged: 125 },
                ],
              },
            },
          ],
        });
      stripeService.getCheckoutSession.mockResolvedValue(
        session(149, '2026-12:12:300:149'),
      );
      await service.settleStripePayment('cs_1');
      const patch = argOf<Partial<Event>>(eventRepository.update, 1);
      // Angerechnet wird nur noch, was bis zum Deckel fehlte.
      expect(patch.billingBreakdown?.months[0].charged).toBe(24);
      const recorded = argOf<{ action: string; details: { overpaid: number } }>(
        audit.record,
      );
      expect(recorded.action).toBe('event_cap_overpayment');
      expect(recorded.details.overpaid).toBe(125);
      expect(emailService.sendAdminBillingAlert).toHaveBeenCalled();
    });

    it('Sitzungen von vor dem Deckel: keine Aufteilung (voller Tagespreis)', async () => {
      const { service, stripeService, eventRepository } = setup({
        event: { billingStatus: 'pending', stripeCheckoutSessionId: 'cs_1' },
      });
      const legacy = session(300, '');
      delete (legacy.metadata as Record<string, string>).months;
      stripeService.getCheckoutSession.mockResolvedValue(legacy);
      await service.settleStripePayment('cs_1');
      expect(
        argOf<Partial<Event>>(eventRepository.update, 1).billingBreakdown,
      ).toBeNull();
    });
  });
});
