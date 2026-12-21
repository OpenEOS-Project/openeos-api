import type { BillingBreakdown } from '../../modules/events/monthly-price-cap';
import {
  Entity,
  Column,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Index,
} from 'typeorm';
import { SoftDeleteEntity } from './base.entity';
import { Organization, type OperatingMode } from './organization.entity';
import { Category } from './category.entity';
import { Product } from './product.entity';
import { Order } from './order.entity';
import { QrCode } from './qr-code.entity';
import { OnlineOrderSession } from './online-order-session.entity';
import { StockMovement } from './stock-movement.entity';
import { InventoryCount } from './inventory-count.entity';
import { ProductionStation } from './production-station.entity';

export enum EventStatus {
  ACTIVE = 'active',
  INACTIVE = 'inactive',
  TEST = 'test',
}

export type EventBillingStatus =
  | 'none'
  | 'pending'
  | 'paid'
  | 'invoice'
  | 'waived';

/**
 * Abrechnungszustaende, in denen eine Veranstaltung als freigeschaltet gilt
 * und aktiviert werden darf.
 *
 * Bewusst als eine Konstante statt als wiederholtes Array-Literal: die Liste
 * wurde an sieben Stellen in vier Dateien dupliziert, und eine Aenderung, die
 * nur einen Teil davon trifft, faellt erst im Betrieb auf.
 */
export const EVENT_UNLOCKED_BILLING_STATUSES: readonly EventBillingStatus[] = [
  'paid',
  'invoice',
  'waived',
];

/**
 * Zustaende, fuer die tatsaechlich Geld geflossen ist (bzw. eine Rechnung
 * gestellt wurde). Schmaler als die Liste oben: eine erlassene Veranstaltung
 * ist freigeschaltet, aber nicht bezahlt.
 */
export const EVENT_PAID_BILLING_STATUSES: readonly EventBillingStatus[] = [
  'paid',
  'invoice',
];

/**
 * Zahlungsstand der Stripe-Rechnung beim Kauf auf Rechnung — Stripes eigene
 * Zustaende. "Ueberfaellig" ist keiner davon: eine offene Rechnung nach dem
 * Faelligkeitsdatum, siehe isInvoiceOverdue().
 */
export type EventInvoiceStatus =
  | 'draft'
  | 'open'
  | 'paid'
  | 'void'
  | 'uncollectible';

export function isInvoiceOverdue(
  event: Pick<Event, 'invoiceStatus' | 'invoiceDueAt'>,
  now: Date = new Date(),
): boolean {
  return (
    event.invoiceStatus === 'open' &&
    !!event.invoiceDueAt &&
    new Date(event.invoiceDueAt).getTime() < now.getTime()
  );
}

export function isEventBillingUnlocked(status: EventBillingStatus): boolean {
  return EVENT_UNLOCKED_BILLING_STATUSES.includes(status);
}

export type ShopWeekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export interface ShopTimeWindow {
  start: string; // 'HH:mm'
  end: string; // 'HH:mm'
}

export type ShopOpeningHours = Partial<
  Record<ShopWeekday, ShopTimeWindow | null>
>;

/**
 * Ein Oeffnungstag des Shops. Nur Tage, an denen geoeffnet ist, stehen in
 * der Liste — ein geschlossener Tag fehlt einfach.
 */
export interface ShopDaySetting {
  /** Veranstaltungstag als 'YYYY-MM-DD'. */
  date: string;
  /** 'HH:mm' */
  start: string;
  /** 'HH:mm'. Nicht spaeter als `start` heisst: Ende am Folgetag. */
  end: string;
}

export type EventTableMode = 'none' | 'free' | 'predefined';

export const EVENT_TABLE_MODES: readonly EventTableMode[] = [
  'none',
  'free',
  'predefined',
];

export interface EventTablesSettings {
  mode: EventTableMode;
  areaIds?: string[] | null;
}

export interface EventSettings {
  orderNumberPrefix?: string;
  /**
   * Sofort kassieren oder auf Deckel buchen. Liegt je Veranstaltung, weil
   * sich die Betriebsart von Fest zu Fest unterscheidet — dasselbe Team
   * macht im Sommer Deckel und beim Weihnachtsmarkt Barverkauf.
   */
  orderingMode?: 'immediate' | 'tab';
  /**
   * Tischbetrieb an der Kasse. Fehlt der Block, gilt `free` (freie
   * Tischnummer, wie bisher). `areaIds` schraenkt bei `predefined` die
   * Bereiche ein; null/fehlend = alle Bereiche der Organisation.
   */
  tables?: EventTablesSettings;
  enableOnlineOrdering?: boolean;
  enableTableService?: boolean;
  enableTakeaway?: boolean;
  maxOrdersPerHour?: number;
  /**
   * Verkaufsfenster (event-phase.util.ts). `presale`: der Shop nimmt schon
   * im Zustand „Geplant“ echte Bestellungen an (Vorverkauf, Standard aus).
   * Der Vorlauf ist fest (12 Stunden); `earlyStartHours` gab es bis
   * 2026-12-19 je Veranstaltung — Altwerte zaehlen nicht und fallen beim
   * naechsten Speichern heraus.
   */
  sales?: {
    /** @deprecated wird ignoriert, siehe oben. */
    earlyStartHours?: number | null;
    presale?: boolean;
  };
  shop?: {
    enabled?: boolean;
    /**
     * Woher die Oeffnungszeiten kommen.
     *
     * 'event' (Standard fuer neue Shops): die Tagesfenster aus `days`. Fehlen
     * die, werden sie ersatzweise aus Beginn und Ende der Veranstaltung
     * abgeleitet — das betrifft nur Shops aus der ersten Fassung.
     *
     * 'weekly': die feste Wochentags-Tabelle aus `openingHours`. Bestandsshops
     * bleiben darauf, solange sie nicht umgestellt werden.
     */
    hoursMode?: 'event' | 'weekly';
    /** Oeffnungszeiten je Veranstaltungstag. Geschlossene Tage fehlen. */
    days?: ShopDaySetting[];
    openingHours?: ShopOpeningHours;
    /** Flat service fee added to every online order (in the event's currency). */
    serviceFee?: number;
  };
  [key: string]: unknown;
}

/** Festort einer Veranstaltung (siehe `Event.venue`). */
export interface EventVenue {
  name: string;
  street: string;
  zip: string;
  city: string;
}

@Entity('events')
@Index(['organizationId', 'createdAt'])
@Index(['status'])
export class Event extends SoftDeleteEntity {
  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column({ name: 'copied_from_event_id', type: 'uuid', nullable: true })
  copiedFromEventId: string | null;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  /**
   * Abweichender Festort (Betriebsstaette fuer die Mitteilung nach § 146a
   * Abs. 4 AO), wenn die Veranstaltung nicht an der Anschrift der
   * Organisation stattfindet. NULL = Anschrift der Organisation.
   */
  @Column({ type: 'jsonb', nullable: true })
  venue: EventVenue | null;

  @Column({
    name: 'start_date',
    type: 'timestamp with time zone',
    nullable: true,
  })
  startDate: Date | null;

  @Column({
    name: 'end_date',
    type: 'timestamp with time zone',
    nullable: true,
  })
  endDate: Date | null;

  @Column({
    type: 'enum',
    enum: EventStatus,
    enumName: 'event_status',
    default: EventStatus.INACTIVE,
  })
  status: EventStatus;

  @Column({ type: 'jsonb', default: {} })
  settings: EventSettings;

  @Column({
    name: 'invoiced_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  invoicedAt: Date | null;

  @Column({ name: 'invoiced_by', type: 'uuid', nullable: true })
  invoicedBy: string | null;

  @Column({ name: 'invoice_note', type: 'text', nullable: true })
  invoiceNote: string | null;

  // Event billing (pay-per-event activation)
  @Column({
    name: 'billing_status',
    type: 'varchar',
    length: 20,
    default: 'none',
  })
  billingStatus: EventBillingStatus;

  @Column({ name: 'paid_at', type: 'timestamp with time zone', nullable: true })
  paidAt: Date | null;

  @Column({
    name: 'stripe_checkout_session_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  stripeCheckoutSessionId: string | null;

  @Column({
    name: 'price_charged',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  priceCharged: number | null;

  /**
   * Abgerechnete Veranstaltungstage, festgehalten beim Freischalten (Kauf
   * auf Rechnung oder Stripe-Zahlung). Eine spaeter geaenderte Zaehlregel —
   * etwa der Wechsel von Kalender- auf Geschaeftstage — darf eine bezahlte
   * Veranstaltung nicht nachtraeglich kuerzer oder laenger machen.
   */
  @Column({ name: 'billed_days', type: 'int', nullable: true })
  billedDays: number | null;

  /**
   * Monatsdeckel: wie sich der Preis beim Freischalten auf die
   * Kalendermonate verteilt hat (siehe monthly-price-cap.ts). `null` bei
   * Altfaellen, erlassenen und nicht freigeschalteten Veranstaltungen.
   */
  @Column({ name: 'billing_breakdown', type: 'jsonb', nullable: true })
  billingBreakdown: BillingBreakdown | null;

  /**
   * Gehoert die Cloud-TSE zu dieser Freischaltung? `true` bei „Alle
   * Funktionen“ in Deutschland mit „Ja“ im Bezahldialog, `false` mit
   * „Nein“, `null` wenn die Frage nicht anfaellt.
   * Waehrend einer offenen Zahlungsseite die dort gegebene Antwort.
   */
  @Column({ name: 'tse_included', type: 'boolean', nullable: true })
  tseIncluded: boolean | null;

  /**
   * TSE-Zuschlag dieser Freischaltung (`TSE_EVENT_SURCHARGE_EUR`, je
   * Veranstaltung). Steckt in `priceCharged`; `null` ohne Zuschlag.
   */
  @Column({
    name: 'tse_surcharge',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  tseSurcharge: number | null;

  /**
   * Kauf auf Rechnung ueber Stripe Invoicing: die Rechnung zur
   * Freischaltung. Stripe stellt sie aus, verschickt sie und meldet den
   * Zahlungseingang per Webhook; hier liegt nur der Spiegel fuer Listen und
   * Dialoge. Leer bei Altfaellen (Rechnung von Hand) und bei Stripe-Checkout.
   */
  @Column({
    name: 'stripe_invoice_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  stripeInvoiceId: string | null;

  @Column({
    name: 'stripe_invoice_number',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  stripeInvoiceNumber: string | null;

  @Column({
    name: 'invoice_status',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  invoiceStatus: EventInvoiceStatus | null;

  @Column({
    name: 'invoice_due_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  invoiceDueAt: Date | null;

  @Column({
    name: 'invoice_paid_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  invoicePaidAt: Date | null;

  /** Stripes Rechnungsseite — dort laesst sich auch online bezahlen. */
  @Column({ name: 'invoice_hosted_url', type: 'text', nullable: true })
  invoiceHostedUrl: string | null;

  @Column({ name: 'invoice_pdf_url', type: 'text', nullable: true })
  invoicePdfUrl: string | null;

  /**
   * Beginn der Veranstaltung beim Freischalten. Die kostenlose Stornofrist
   * rechnet vom frueheren aus diesem und dem heutigen Beginn — wer nach dem
   * Bezahlen nach hinten verschiebt, verlaengert damit nicht die Frist.
   */
  @Column({
    name: 'unlocked_start_date',
    type: 'timestamp with time zone',
    nullable: true,
  })
  unlockedStartDate: Date | null;

  /**
   * Zeitpunkt, zu dem das Verkaufsfenster begonnen hat und die
   * Testbestellungen aus dem Zustand „Geplant“ entfernt wurden
   * (EventPhaseTransitionService). `null`: noch nicht geschehen — oder nach
   * einer Verschiebung zurueck in „Geplant“ wieder offen.
   */
  @Column({
    name: 'sales_started_at',
    type: 'timestamp with time zone',
    nullable: true,
  })
  salesStartedAt: Date | null;

  /**
   * Betriebsart dieser Veranstaltung (common/utils/event-operating-mode.ts).
   * NULL = Vorgabe der Organisation: nur Zeilen, die eine aeltere
   * API-Version waehrend eines Rollouts angelegt hat. Wechsel nur ueber
   * EventOperatingModeService (Admins, protokolliert, nicht mehr nach
   * echten Buchungen).
   */
  @Column({
    name: 'operating_mode',
    type: 'varchar',
    length: 20,
    nullable: true,
    // Nur EventOperatingModeService wechselt (SQL, mit Verlauf): ein
    // `save()` mit veraltetem Stand darf die Betriebsart nie zurueckdrehen.
    update: false,
  })
  operatingMode: OperatingMode | null;

  @Column({
    name: 'operating_mode_since',
    type: 'timestamp with time zone',
    nullable: true,
    update: false,
  })
  operatingModeSince: Date | null;

  /**
   * Demo-Veranstaltung mit Beispieldaten (DemoEventService): steht immer im
   * Testmodus, kostet nichts und laesst sich weder freischalten noch
   * aktivieren. Loest keine TSE, keine Mitteilung nach § 146a Abs. 4 AO und
   * keine Erinnerungsmails aus und zaehlt in keiner Plattform-Statistik.
   * Hoechstens eine je Organisation; wird nach DEMO_EVENT_RETENTION_DAYS
   * samt Testbestellungen geloescht.
   */
  @Column({ name: 'is_demo', type: 'boolean', default: false })
  isDemo: boolean;

  /**
   * Dauerbetrieb (nur eigene Installation): Vereinsheim, Kiosk, Kantine —
   * verkauft wird jeden Tag, ein Ende steht nicht fest. Solange `endDate`
   * leer ist, laeuft die Veranstaltung offen weiter (keine Phase „Beendet“,
   * keine Erinnerungs- oder Abschlussmails, die TSE bleibt zum Monatsende).
   * „Dauerbetrieb beenden“ setzt `endDate`; das Kennzeichen bleibt.
   * Geschaeftstage wechseln wie ueberall um `BUSINESS_DAY_START_HOUR`.
   */
  @Column({ name: 'is_permanent', type: 'boolean', default: false })
  isPermanent: boolean;

  // Relations
  @ManyToOne(() => Organization, (org) => org.events, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization: Organization;

  @ManyToOne(() => Event, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'copied_from_event_id' })
  copiedFromEvent: Event | null;

  @OneToMany(() => Category, (category) => category.event)
  categories: Category[];

  @OneToMany(() => Product, (product) => product.event)
  products: Product[];

  @OneToMany(() => Order, (order) => order.event)
  orders: Order[];

  @OneToMany(() => QrCode, (qrCode) => qrCode.event)
  qrCodes: QrCode[];

  @OneToMany(() => OnlineOrderSession, (session) => session.event)
  onlineOrderSessions: OnlineOrderSession[];

  @OneToMany(() => StockMovement, (movement) => movement.event)
  stockMovements: StockMovement[];

  @OneToMany(() => InventoryCount, (count) => count.event)
  inventoryCounts: InventoryCount[];

  @OneToMany(() => ProductionStation, (station) => station.event)
  productionStations: ProductionStation[];

  // Helper methods
  get durationInDays(): number | null {
    if (!this.startDate || !this.endDate) return null;
    const diffTime = Math.abs(
      this.endDate.getTime() - this.startDate.getTime(),
    );
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  }

  isActive(): boolean {
    return this.status === EventStatus.ACTIVE;
  }
}
