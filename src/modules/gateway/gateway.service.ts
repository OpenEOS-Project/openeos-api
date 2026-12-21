import { Injectable, Logger } from '@nestjs/common';
import { AppGateway, type ConnectedPrinterAgent } from './app.gateway';
import {
  type OrderTransferredEvent,
  type WaiterUpdatedEvent,
  GatewayEvents,
  OrderCreatedEvent,
  OrderUpdatedEvent,
  OrderItemStatusChangedEvent,
  PaymentReceivedEvent,
  PrintJobCreatedEvent,
  PrintJobStatusChangedEvent,
  PrintHealthChangedEvent,
  PrinterJobEvent,
  PrinterStatusChangedEvent,
  BroadcastMessageEvent,
  ProductUpdatedEvent,
  ProductDeletedEvent,
  CategoryUpdatedEvent,
  CategoryDeletedEvent,
  MenuRefreshEvent,
  MenuImportUpdatedEvent,
  EventStatusChangedEvent,
  DeviceSettingsUpdatedEvent,
  DeviceConfigUpdatedEvent,
  DeviceStatusChangedEvent,
  PrinterConfigUpdateEvent,
  PrinterDiscoverEvent,
  OpenCashDrawerEvent,
  TablesUpdatedEvent,
} from './dto';

@Injectable()
export class GatewayService {
  private readonly logger = new Logger(GatewayService.name);

  constructor(private readonly appGateway: AppGateway) {}

  // Order Events

  notifyOrderCreated(
    organizationId: string,
    eventId: string | null,
    order: OrderCreatedEvent['order'],
  ) {
    const payload: OrderCreatedEvent = { order };

    this.logger.debug(`Emitting orderCreated for order ${order.id}`);

    if (eventId) {
      this.appGateway.emitToEvent(
        organizationId,
        eventId,
        GatewayEvents.ORDER_CREATED,
        payload,
      );
    }
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.ORDER_CREATED,
      payload,
    );
  }

  notifyOrderUpdated(
    organizationId: string,
    eventId: string | null,
    orderId: string,
    changes: Record<string, unknown>,
  ) {
    const payload: OrderUpdatedEvent = { orderId, changes };

    this.logger.debug(`Emitting orderUpdated for order ${orderId}`);

    if (eventId) {
      this.appGateway.emitToEvent(
        organizationId,
        eventId,
        GatewayEvents.ORDER_UPDATED,
        payload,
      );
    }
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.ORDER_UPDATED,
      payload,
    );
  }

  notifyOrderItemStatusChanged(
    organizationId: string,
    eventId: string | null,
    data: Omit<OrderItemStatusChangedEvent, 'type'>,
  ) {
    const payload: OrderItemStatusChangedEvent = data;

    this.logger.debug(
      `Emitting orderItemStatusChanged for item ${data.itemId}`,
    );

    if (eventId) {
      this.appGateway.emitToEvent(
        organizationId,
        eventId,
        GatewayEvents.ORDER_ITEM_STATUS_CHANGED,
        payload,
      );
    }
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.ORDER_ITEM_STATUS_CHANGED,
      payload,
    );
  }

  // Payment Events

  notifyPaymentReceived(
    organizationId: string,
    eventId: string | null,
    data: Omit<PaymentReceivedEvent, 'type'>,
  ) {
    const payload: PaymentReceivedEvent = data;

    this.logger.debug(`Emitting paymentReceived for order ${data.orderId}`);

    if (eventId) {
      this.appGateway.emitToEvent(
        organizationId,
        eventId,
        GatewayEvents.PAYMENT_RECEIVED,
        payload,
      );
    }
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.PAYMENT_RECEIVED,
      payload,
    );
  }

  notifyPfandReturned(
    organizationId: string,
    eventId: string | null,
    data: { pfandReturnId: string; totalAmount: number },
  ) {
    this.logger.debug(`Emitting pfandReturned ${data.pfandReturnId}`);

    if (eventId) {
      this.appGateway.emitToEvent(
        organizationId,
        eventId,
        GatewayEvents.PFAND_RETURNED,
        data,
      );
    }
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.PFAND_RETURNED,
      data,
    );
  }

  // Print Job Events

  notifyPrintJobCreated(
    organizationId: string,
    data: Omit<PrintJobCreatedEvent, 'type'>,
  ) {
    const payload: PrintJobCreatedEvent = data;

    this.logger.debug(`Emitting printJobCreated for job ${data.jobId}`);

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.PRINT_JOB_CREATED,
      payload,
    );
  }

  notifyPrintJobStatusChanged(
    organizationId: string,
    data: Omit<PrintJobStatusChangedEvent, 'type'>,
  ) {
    const payload: PrintJobStatusChangedEvent = data;

    this.logger.debug(`Emitting printJobStatusChanged for job ${data.jobId}`);

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.PRINT_JOB_STATUS_CHANGED,
      payload,
    );
  }

  /** Druck-Zustand geaendert: Hinweis an Verwaltung und Kassen der Org. */
  notifyPrintHealthChanged(payload: PrintHealthChangedEvent) {
    this.logger.debug(
      `Emitting printHealthChanged for org ${payload.organizationId}: ${payload.waitingJobs} waiting, ${payload.failedJobs} failed`,
    );
    this.appGateway.emitToOrganization(
      payload.organizationId,
      GatewayEvents.PRINT_HEALTH_CHANGED,
      payload,
    );
  }

  /**
   * Push the org's full set of print templates to all printer agents in the
   * organization. Called whenever a template is created/updated/deleted so
   * agents pick up the change without restarting.
   *
   * `templates` is a map from template type (`receipt`, `kitchen_ticket`,
   * `order_ticket`) to the rendered Jinja2 source string.
   */
  pushTemplatesToAgents(
    organizationId: string,
    templates: Record<string, string>,
  ) {
    this.logger.debug(
      `Pushing ${Object.keys(templates).length} template(s) to agents in org ${organizationId}`,
    );
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.TEMPLATE_UPDATE,
      {
        templates,
      },
    );
  }

  /**
   * Deliver a print job to its agent. Resolves true when the agent
   * acknowledged receipt (job can be marked PRINTING), false otherwise —
   * unacked jobs stay QUEUED and are replayed when the agent connects.
   */
  async sendPrintJobToAgent(
    organizationId: string,
    agentDeviceId: string | null,
    data: PrinterJobEvent,
  ): Promise<boolean> {
    if (agentDeviceId) {
      // Targeted delivery to the printer's agent device
      this.logger.debug(
        `Sending print job ${data.jobId} to agent device ${agentDeviceId}`,
      );
      return this.appGateway.emitToDeviceWithAck(
        organizationId,
        agentDeviceId,
        GatewayEvents.PRINTER_JOB,
        data,
      );
    }

    // Fallback for printers without a device assignment: broadcast to the
    // organization (agents filter by printerId) — no ack semantics here.
    this.logger.debug(
      `Sending print job ${data.jobId} to agents via organization ${organizationId}`,
    );
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.PRINTER_JOB,
      data,
    );
    return false;
  }

  /**
   * Move a currently-connected device's socket to a different organization room
   * (or out of any room when the assignment is removed). Used when a super-admin
   * (re)assigns a printer-agent device while it's already online — without this
   * the agent would still be in its old org's room and miss new print jobs.
   */
  reassignDeviceRoom(deviceId: string, newOrganizationId: string | null): void {
    this.appGateway.reassignDeviceRoom(deviceId, newOrganizationId);
  }

  /** End the live connections of a device (blocked, deleted, new token). */
  disconnectDevice(deviceId: string): void {
    this.appGateway.disconnectDevice(deviceId);
  }

  // Broadcast Messages

  broadcastMessage(
    organizationId: string,
    data: Omit<BroadcastMessageEvent, 'id' | 'timestamp'>,
  ) {
    const payload: BroadcastMessageEvent = {
      ...data,
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
    };

    this.logger.debug(
      `Broadcasting message to organization ${organizationId}: ${data.message}`,
    );

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.BROADCAST_MESSAGE,
      payload,
    );

    return payload;
  }

  // Menu Events (used by admin dashboard / POS)

  notifyProductUpdated(
    organizationId: string,
    eventId: string,
    product: ProductUpdatedEvent['product'],
  ) {
    const payload: ProductUpdatedEvent = { product, eventId };

    this.logger.debug(`Emitting productUpdated for product ${product.id}`);

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.PRODUCT_UPDATED,
      payload,
    );
  }

  notifyProductDeleted(
    organizationId: string,
    eventId: string,
    productId: string,
  ) {
    const payload: ProductDeletedEvent = { productId, eventId };

    this.logger.debug(`Emitting productDeleted for product ${productId}`);

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.PRODUCT_DELETED,
      payload,
    );
  }

  notifyCategoryUpdated(
    organizationId: string,
    eventId: string,
    category: CategoryUpdatedEvent['category'],
  ) {
    const payload: CategoryUpdatedEvent = { category, eventId };

    this.logger.debug(`Emitting categoryUpdated for category ${category.id}`);

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.CATEGORY_UPDATED,
      payload,
    );
  }

  notifyCategoryDeleted(
    organizationId: string,
    eventId: string,
    categoryId: string,
  ) {
    const payload: CategoryDeletedEvent = { categoryId, eventId };

    this.logger.debug(`Emitting categoryDeleted for category ${categoryId}`);

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.CATEGORY_DELETED,
      payload,
    );
  }

  notifyMenuRefresh(organizationId: string, eventId: string, reason: string) {
    const payload: MenuRefreshEvent = { eventId, reason };

    this.logger.debug(`Emitting menuRefresh for event ${eventId}: ${reason}`);

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.MENU_REFRESH,
      payload,
    );
  }

  // Table Events

  notifyTablesUpdated(organizationId: string, areaIds?: string[]) {
    const payload: TablesUpdatedEvent = areaIds ? { areaIds } : {};

    this.logger.debug(
      `Emitting tablesUpdated for organization ${organizationId}`,
    );

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.TABLES_UPDATED,
      payload,
    );
  }

  notifyEventStatusChanged(
    organizationId: string,
    payload: EventStatusChangedEvent,
  ) {
    this.logger.debug(
      `Emitting eventStatusChanged for event ${payload.eventId}: ${payload.status}`,
    );

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.EVENT_STATUS_CHANGED,
      payload,
    );
    // Die Kassen folgen der Betriebsart der laufenden Veranstaltung: mit
    // jedem Statuswechsel laden sie Organisation und Betriebsart neu.
    this.notifyOrganizationSettingsUpdated(organizationId);
  }

  // Kitchen notifications (fallback for items without station)

  notifyKitchenOrderCancelled(
    organizationId: string,
    orderId: string,
    orderNumber: string,
  ) {
    this.logger.debug(`Emitting kitchenOrderCancelled for order ${orderId}`);
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.KITCHEN_ORDER_CANCELLED,
      { orderId, orderNumber },
    );
  }

  // Organization Events

  /**
   * Einstellungen der Organisation haben sich geaendert (z. B. bargeldloser
   * Modus, SumUp an/aus). Die Kassen laden daraufhin `GET
   * /device-api/organization` neu. Bewusst ohne Inhalt: die Einstellungen
   * enthalten Zugangsdaten, und jede Kasse holt sie ohnehin selbst.
   */
  /** Cloud-TSE: Zustand (aktiv/gestoert) fuer Kassen und Verwaltung. */
  notifyTseStatusChanged(
    organizationId: string,
    data: { state: string; outage: boolean; reason?: string | null },
  ) {
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.TSE_STATUS_CHANGED,
      { organizationId, ...data },
    );
  }

  notifyOrganizationSettingsUpdated(organizationId: string) {
    this.logger.debug(
      `Emitting organizationSettingsUpdated for organization ${organizationId}`,
    );

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.ORGANIZATION_SETTINGS_UPDATED,
      { organizationId },
    );
  }

  // Assistent: Speisekarten-Import

  notifyMenuImportUpdated(
    organizationId: string,
    data: MenuImportUpdatedEvent,
  ) {
    this.logger.debug(
      `Emitting menuImportUpdated for import ${data.id}: ${data.status}`,
    );
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.MENU_IMPORT_UPDATED,
      data,
    );
  }

  // Device Events

  notifyDeviceSettingsUpdated(
    organizationId: string,
    deviceId: string,
    settings: Record<string, unknown>,
  ) {
    const payload: DeviceSettingsUpdatedEvent = { deviceId, settings };

    this.logger.debug(`Emitting deviceSettingsUpdated for device ${deviceId}`);

    // Send only to the specific device
    this.appGateway.emitToDevice(
      organizationId,
      deviceId,
      GatewayEvents.DEVICE_SETTINGS_UPDATED,
      payload,
    );
  }

  notifyDeviceConfigUpdated(
    organizationId: string,
    deviceId: string,
    name?: string,
    type?: string,
  ) {
    const payload: DeviceConfigUpdatedEvent = { deviceId, name, type };

    this.logger.debug(`Emitting deviceConfigUpdated for device ${deviceId}`);

    // Send only to the specific device
    this.appGateway.emitToDevice(
      organizationId,
      deviceId,
      GatewayEvents.DEVICE_CONFIG_UPDATED,
      payload,
    );
  }

  notifyDeviceStatusChanged(
    organizationId: string,
    deviceId: string,
    status: 'pending' | 'verified' | 'blocked',
  ) {
    const payload: DeviceStatusChangedEvent = { deviceId, status };

    this.logger.debug(
      `Emitting deviceStatusChanged for device ${deviceId}: ${status}`,
    );

    this.appGateway.emitToDevice(
      organizationId,
      deviceId,
      GatewayEvents.DEVICE_STATUS_CHANGED,
      payload,
    );
  }

  /** Tisch uebergeben: an alle Geraete (die neue Bedienung sieht den Hinweis). */
  notifyOrderTransferred(organizationId: string, data: OrderTransferredEvent) {
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.ORDER_TRANSFERRED,
      data,
    );
  }

  /** Bedienung geaendert: an alle Geraete der Organisation. */
  notifyWaiterUpdated(organizationId: string, data: WaiterUpdatedEvent) {
    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.WAITER_UPDATED,
      data,
    );
  }

  // Printer Status (online/offline wechselt; nur bei Aenderung)

  notifyPrinterStatusChanged(
    organizationId: string,
    payload: PrinterStatusChangedEvent,
  ) {
    this.logger.debug(
      `Emitting printerStatusChanged for printer ${payload.printerId}: ${payload.isOnline}`,
    );

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.PRINTER_STATUS_CHANGED,
      payload,
    );
  }

  // Printer Agent Config Events

  notifyPrinterConfigUpdate(organizationId: string, deviceId: string) {
    const payload: PrinterConfigUpdateEvent = { deviceId };

    this.logger.debug(`Emitting printerConfigUpdate for device ${deviceId}`);

    this.appGateway.emitToDevice(
      organizationId,
      deviceId,
      GatewayEvents.PRINTER_CONFIG_UPDATE,
      payload,
    );
  }

  /** Server → Agent: Drucker neu suchen; der Agent meldet mit `full: true`. */
  sendPrinterDiscover(
    organizationId: string,
    deviceId: string,
    payload: PrinterDiscoverEvent,
  ) {
    this.logger.debug(
      `Emitting printerDiscover for device ${deviceId} (subnetScan=${payload.subnetScan})`,
    );

    this.appGateway.emitToDevice(
      organizationId,
      deviceId,
      GatewayEvents.PRINTER_DISCOVER,
      payload,
    );
  }

  // Cash Drawer Events

  sendOpenCashDrawer(organizationId: string, printerId: string) {
    const payload: OpenCashDrawerEvent = { printerId };

    this.logger.debug(`Emitting openCashDrawer for printer ${printerId}`);

    this.appGateway.emitToOrganization(
      organizationId,
      GatewayEvents.OPEN_CASH_DRAWER,
      payload,
    );
  }

  // Device Online Status (async — resolved across all replicas via the
  // socket.io Redis adapter)

  getOnlineDeviceIds(organizationId: string): Promise<string[]> {
    return this.appGateway.getOnlineDeviceIds(organizationId);
  }

  getAllOnlineDeviceIds(): Promise<string[]> {
    return this.appGateway.getAllOnlineDeviceIds();
  }

  isDeviceOnline(deviceId: string): Promise<boolean> {
    return this.appGateway.isDeviceOnline(deviceId);
  }

  /** Connected printer agents with their announced job capabilities. */
  getConnectedPrinterAgents(): Promise<ConnectedPrinterAgent[]> {
    return this.appGateway.getConnectedPrinterAgents();
  }
}
