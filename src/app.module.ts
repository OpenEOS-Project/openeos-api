import { Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { CacheModule } from '@nestjs/cache-manager';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_GUARD, APP_FILTER } from '@nestjs/core';
import { createKeyv } from '@keyv/redis';
import { SentryModule, SentryGlobalFilter } from '@sentry/nestjs/setup';

import {
  configuration,
  databaseConfig,
  redisConfig,
  jwtConfig,
  validationSchema,
} from './config';
import type { PoolOptions } from './config/database.config';
import {
  JwtAuthGuard,
  OrganizationScopeGuard,
  DeploymentModeGuard,
  ApiTokenThrottlerGuard,
} from './common/guards';
import { CommonModule } from './common/common.module';
import { RedisModule } from './common/redis/redis.module';
import { REDIS_CLIENT, redisUrl } from './common/redis/redis.constants';
import type { RedisClient } from './common/redis/redis.constants';
import { RedisThrottlerStorage } from './common/redis/redis-throttler.storage';
import { RateLimitModule } from './common/rate-limit/rate-limit.module';
import { AuthModule } from './modules/auth';
import { ApiTokensModule } from './modules/api-tokens/api-tokens.module';
import { MonitoringModule } from './modules/monitoring/monitoring.module';
import { UsersModule } from './modules/users';
import { OrganizationsModule } from './modules/organizations';
import { EventsModule } from './modules/events';
import { CategoriesModule } from './modules/categories';
import { ProductsModule } from './modules/products';
import { OrdersModule } from './modules/orders';
import { PaymentsModule } from './modules/payments';
import { DevicesModule } from './modules/devices';
import { PrintersModule } from './modules/printers';
import { PrintTemplatesModule } from './modules/print-templates';
import { PrintJobsModule } from './modules/print-jobs';
import { GatewayModule } from './modules/gateway';
import { QrCodesModule } from './modules/qr-codes';
import { OnlineOrdersModule } from './modules/online-orders';
import { InvoicesModule } from './modules/invoices';
import { AdminModule } from './modules/admin';
import { ReportsModule } from './modules/reports';
import { UploadsModule } from './modules/uploads';
import { InventoryModule } from './modules/inventory';
import { HealthModule } from './modules/health';
import { SetupModule } from './modules/setup';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { EmailModule } from './modules/email';
import { ShiftsModule } from './modules/shifts';
import { SumUpModule } from './modules/sumup';
import { ProductionStationsModule } from './modules/production-stations/production-stations.module';
import { DiscountVouchersModule } from './modules/discount-vouchers';
import { PfandTypesModule } from './modules/pfand-types';
import { TokensModule } from './modules/tokens/tokens.module';
import { TablesModule } from './modules/tables';
import { PlatformSettingsModule } from './modules/platform-settings';
import { ZammadModule } from './modules/zammad';
import { SupportModule } from './modules/support';
import { ContactModule } from './modules/contact';
import { NewsletterModule } from './modules/newsletter';
import { PromoCampaignsModule } from './modules/promo-campaigns/promo-campaigns.module';
import { ContentReportsModule } from './modules/content-reports';
import { LegalModule } from './modules/legal';
import { ChangelogModule } from './modules/changelog';
import { DeployGuardModule } from './modules/deploy-guard/deploy-guard.module';
import { AiModule } from './modules/ai';
import { AssistantModule } from './modules/assistant';
import { McpModule } from './modules/mcp';
import { TseModule } from './modules/tse';
import { TaxOfficeNotificationsModule } from './modules/tax-office-notifications';
import { NachschauModule } from './modules/nachschau';
import { DsfinvkModule } from './modules/dsfinvk';
import { RetentionModule } from './modules/retention';
import { ArchiveModule } from './modules/archive';
import { WebhooksModule } from './modules/webhooks';
import { ReceiptsModule } from './modules/receipts';
import { EventPhaseModule } from './modules/events/event-phase.module';
import { EventNotificationsModule } from './modules/event-notifications';
import {
  OrganizationClosureGuard,
  OrganizationClosureModule,
} from './common/organization-closure';
import { WaiterCoreModule, WaitersModule } from './modules/waiters';

@Module({
  imports: [
    ChangelogModule,

    ApiTokensModule,
    MonitoringModule,
    // Sentry Error Tracking (must be first)
    SentryModule.forRoot(),

    // Configuration
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration, databaseConfig, redisConfig, jwtConfig],
      validationSchema,
      validationOptions: {
        abortEarly: false,
      },
    }),

    // Querschnittsdienste (global): Betriebsart u. a.
    CommonModule,

    // Database
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get<string>('database.host'),
        port: configService.get<number>('database.port'),
        username: configService.get<string>('database.username'),
        password: configService.get<string>('database.password'),
        database: configService.get<string>('database.database'),
        entities: [__dirname + '/database/entities/*.entity{.ts,.js}'],
        migrations: [__dirname + '/database/migrations/*{.ts,.js}'],
        synchronize: configService.get<boolean>('database.synchronize'),
        logging: configService.get<boolean>('database.logging'),
        migrationsRun: configService.get<boolean>('database.migrationsRun'),
        // Pool size and timeouts from the database config (overridable via
        // ENV, see src/config/database.config.ts).
        extra: configService.get<PoolOptions>('database.extra'),
      }),
      inject: [ConfigService],
    }),

    // Redis: gemeinsame Verbindung fuer Readiness und Cron-Sperre (global)
    RedisModule,

    // Redis Cache — shared by all API instances. Revoked access tokens live
    // here (auth.service / jwt.strategy): with an in-process cache a logout
    // would only count on the instance that handled it.
    //
    // `stores` (cache-manager 7 / Keyv). The former `store: redisStore(...)`
    // was the cache-manager 5 option; @nestjs/cache-manager 3 ignored it and
    // silently fell back to memory.
    CacheModule.registerAsync({
      isGlobal: true,
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => {
        const store = createKeyv(
          redisUrl(
            configService.get<string>('redis.host') || 'localhost',
            configService.get<number>('redis.port') || 6379,
            process.env.REDIS_PASSWORD || undefined,
          ),
        );
        // Ohne Zuhoerer wuerde ein Verbindungsfehler als unbehandeltes
        // 'error'-Ereignis den Prozess beenden.
        const logger = new Logger('CacheRedis');
        store.on('error', (err: unknown) =>
          logger.warn(
            `Cache store: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
        return {
          stores: [store],
          ttl: 60 * 1000, // 1 minute default TTL
        };
      },
      inject: [ConfigService],
    }),

    // Rate Limiting. Zaehler in Redis, damit die Grenzen ueber alle
    // API-Instanzen gemeinsam gelten (RedisThrottlerStorage).
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService, redis: RedisClient) => ({
        throttlers: [
          {
            ttl: configService.get<number>('throttle.ttl') || 60000,
            limit: configService.get<number>('throttle.limit') || 300,
          },
        ],
        storage: new RedisThrottlerStorage(redis),
      }),
      inject: [ConfigService, REDIS_CLIENT],
    }),
    // Grenzen je Empfaenger fuer Vorgaenge, die E-Mails ausloesen
    RateLimitModule,

    // Scheduling (Cron Jobs)
    ScheduleModule.forRoot(),

    // Feature Modules
    EventPhaseModule,
    AuthModule,
    UsersModule,
    OrganizationsModule,
    EventsModule,
    CategoriesModule,
    ProductsModule,
    OrdersModule,
    PaymentsModule,
    DevicesModule,
    PrintersModule,
    PrintTemplatesModule,
    PrintJobsModule,
    GatewayModule,
    QrCodesModule,
    OnlineOrdersModule,
    InvoicesModule,
    AdminModule,
    ReportsModule,
    UploadsModule,
    InventoryModule,
    HealthModule,
    SetupModule,
    OnboardingModule,
    EmailModule,
    ShiftsModule,
    SumUpModule,
    ProductionStationsModule,
    DiscountVouchersModule,
    PfandTypesModule,
    TokensModule,
    TablesModule,
    PlatformSettingsModule,
    ZammadModule,
    SupportModule,
    ContactModule,
    NewsletterModule,
    PromoCampaignsModule,
    ContentReportsModule,
    LegalModule,
    DeployGuardModule,
    // Assistent: Modellanbieter + Kontingente (global) und die Funktionen
    AiModule,
    AssistantModule,
    // MCP-Server fuer KI-Agenten (/mcp, Auth per API-Token)
    McpModule,
    TseModule,
    TaxOfficeNotificationsModule,
    NachschauModule,
    // DSFinV-K (Kassenabschluss, Export) und Kassenbuch, openeos-api#102
    DsfinvkModule,
    RetentionModule,
    ArchiveModule,
    OrganizationClosureModule,
    // Bedienungen (Kassenprofile mit PIN), bedienungen-plan.md
    WaiterCoreModule,
    WaitersModule,
    // Ausgehende Webhooks (AGB Ziffer 10.2)
    WebhooksModule,
    ReceiptsModule,
    // Erinnerungen zu Veranstaltungen an die Admins
    EventNotificationsModule,
  ],
  controllers: [],
  providers: [
    // Global Sentry Exception Filter (must be first to catch all errors)
    {
      provide: APP_FILTER,
      useClass: SentryGlobalFilter,
    },
    // Global JWT Auth Guard
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    // Pfad-Organisation und Header/Query/Rumpf muessen uebereinstimmen
    {
      provide: APP_GUARD,
      useClass: OrganizationScopeGuard,
    },
    // Global Rate Limiting Guard
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    // Zusaetzliche Grenze je API-Token (120/min, 5000/Tag)
    {
      provide: APP_GUARD,
      useClass: ApiTokenThrottlerGuard,
    },
    // Blendet die Endpunkte des gehosteten Angebots aus, wenn diese
    // Installation eigenstaendig laeuft (DEPLOYMENT_MODE=selfhosted).
    {
      provide: APP_GUARD,
      useClass: DeploymentModeGuard,
    },
    // Geloeschte Organisationen bis zur endgueltigen Loeschung nur lesend
    // (AGB 10.4); nach der Anmeldung, damit der Benutzer feststeht.
    {
      provide: APP_GUARD,
      useClass: OrganizationClosureGuard,
    },
  ],
})
export class AppModule {}
