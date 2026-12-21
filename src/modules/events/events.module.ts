import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventsController } from './events.controller';
import { EventsShopPublicController } from './events-shop-public.controller';
import { EventsShopCheckoutController } from './events-shop-checkout.controller';
import { EventBillingController } from './event-billing.controller';
import { StripeWebhookController } from './stripe-webhook.controller';
import { EventsService } from './events.service';
import { MonthlyPriceCapService } from './monthly-price-cap.service';
import { EventBillingService } from './event-billing.service';
import { EventUnlockCancellationService } from './event-unlock-cancellation.service';
import { TestOrderCleanupService } from './test-order-cleanup.service';
import { EventPhaseTransitionService } from './event-phase-transition.service';
import { BillingAuditService } from './billing-audit.service';
import { EventCheckoutLifecycleService } from './event-checkout-lifecycle.service';
import { StripeDisputeService } from './stripe-dispute.service';
import { StripeInvoiceService } from './stripe-invoice.service';
import { GatewayModule } from '../gateway/gateway.module';
import { SumUpModule } from '../sumup/sumup.module';
import { StripeModule } from '../stripe/stripe.module';
import { PrintJobsModule } from '../print-jobs/print-jobs.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { TseModule } from '../tse/tse.module';
import { TSE_FREE_CANCELLATION_POLICY } from '../tse/tse-free-cancellation';
import { LegalModule } from '../legal/legal.module';
import {
  Event,
  Organization,
  UserOrganization,
  Category,
  Product,
  Order,
  OrderItem,
  Payment,
  ShopCheckout,
  TableArea,
  EventBillingCancellation,
  AdminAuditLog,
  ShopWithdrawal,
} from '../../database/entities';

import { EventsShopWithdrawalController } from './events-shop-withdrawal.controller';
import { ShopWithdrawalService } from './shop-withdrawal.service';
import { EventCopyService } from './event-copy.service';
import { EventOperatingModeService } from './event-operating-mode.service';
import { DemoEventService } from './demo/demo-event.service';
import { DemoEventController } from './demo/demo-event.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Event,
      Organization,
      UserOrganization,
      Category,
      Product,
      Order,
      OrderItem,
      Payment,
      ShopCheckout,
      TableArea,
      EventBillingCancellation,
      AdminAuditLog,
      ShopWithdrawal,
    ]),
    forwardRef(() => GatewayModule),
    SumUpModule,
    StripeModule,
    PrintJobsModule,
    OrganizationsModule,
    // Cloud-TSE „All inclusive“: nach dem Freischalten automatisch einschalten.
    TseModule,
    // Buchungsbestaetigung mit AGB/AVV-Fassungen und ELSTER-Angaben.
    LegalModule,
  ],
  controllers: [
    EventsController,
    EventsShopPublicController,
    EventsShopCheckoutController,
    EventsShopWithdrawalController,
    EventBillingController,
    StripeWebhookController,
    DemoEventController,
  ],
  providers: [
    EventsService,
    EventBillingService,
    MonthlyPriceCapService,
    EventUnlockCancellationService,
    // Storno-Regel fuer die Cloud-TSE (TseUnitService holt sie zur Laufzeit).
    {
      provide: TSE_FREE_CANCELLATION_POLICY,
      useExisting: EventUnlockCancellationService,
    },
    TestOrderCleanupService,
    EventPhaseTransitionService,
    BillingAuditService,
    EventCheckoutLifecycleService,
    StripeDisputeService,
    StripeInvoiceService,
    ShopWithdrawalService,
    EventCopyService,
    EventOperatingModeService,
    DemoEventService,
  ],
  exports: [
    EventsService,
    EventBillingService,
    EventUnlockCancellationService,
    BillingAuditService,
    StripeInvoiceService,
    MonthlyPriceCapService,
  ],
})
export class EventsModule {}
