import { BadRequestException } from '@nestjs/common';

import { ErrorCodes, ErrorReasons } from '../../common/constants/error-codes';
import { roundToStep, type CurrencyDefinition } from '../../common/currency';
import { OrderStatus } from '../../database/entities/order.entity';
import { OrderItemStatus } from '../../database/entities/order-item.entity';
import { roundsToCashStep } from '../orders/order-totals';

/** Was die Aufteilung von einer Position braucht. */
export interface SplitOrderItem {
  id: string;
  productName: string;
  quantity: number;
  paidQuantity: number | null;
  unitPrice: number | string;
  optionsPrice: number | string | null;
  status: OrderItemStatus | `${OrderItemStatus}`;
}

export interface SplitOrder<I extends SplitOrderItem = SplitOrderItem> {
  status: OrderStatus | `${OrderStatus}`;
  total: number | string;
  paidAmount: number | string;
  /** Rundung der Bestellung (CHF 0.05, `applyOrderRounding`); fehlt = 0. */
  roundingAmount?: number | string | null;
  items: I[];
}

export interface SplitLine {
  orderItemId: string;
  quantity: number;
}

export interface SplitPlan<I extends SplitOrderItem = SplitOrderItem> {
  /** Zu buchender Betrag, aus den Positionen berechnet (Cent genau). */
  amount: number;
  /**
   * Rundung dieses Teils in Cent (nur Bargeld, CHF 0.05): `amount` minus
   * Summe der Positionen. Der Aufrufer bucht sie an der Bestellung
   * (`bookOrderRounding`), bevor er `paidAmount` erhoeht.
   */
  roundingCents: number;
  lines: { item: I; quantity: number; amount: number }[];
}

/** Abweichung zwischen gesendetem und berechnetem Betrag (Rundung). */
const AMOUNT_TOLERANCE = 0.01;

const cents = (value: number): number => Math.round(value * 100) / 100;

function invalid(
  why: string,
  message: string,
  params?: Record<string, unknown>,
): BadRequestException {
  return new BadRequestException({
    code: ErrorCodes.VALIDATION_ERROR,
    reason: why,
    message,
    ...(params ? { params } : {}),
  });
}

/** Warenwert einer Position in Cent (Stueckpreis inkl. Optionen × Menge). */
function itemCents(item: SplitOrderItem, quantity: number): number {
  const unit = Number(item.unitPrice) + Number(item.optionsPrice || 0);
  return Math.round(unit * 100) * quantity;
}

/**
 * Teilzahlung nach Positionen pruefen und berechnen — gemeinsam fuer die
 * Kasse (`POST /device-api/payments/split`) und die Verwaltung
 * (`POST /organizations/:id/payments/split`).
 *
 * - Jede Position gehoert zur Bestellung und ist nicht storniert; mehrfach
 *   genannte Positionen werden zusammengezaehlt.
 * - Je Position hoechstens die noch unbezahlte Menge, ganze Stueck > 0.
 * - Der gesendete Betrag entspricht der Summe der Positionen (oder dem
 *   bar gerundeten Teil); gebucht wird der berechnete Betrag.
 * - Die Summe der Positionen uebersteigt nie den offenen Betrag.
 *
 * Rundung (Design §3): nur Bargeld rundet, und zwar jeden Teil fuer sich
 * (`splitPartAmount`): bar = Summe der Positionen auf den Schritt der
 * Waehrung gerundet (CHF 0.05), die Differenz wird Rundung der Bestellung
 * (`roundingCents`). Karte und andere Zahlarten zahlen genau die Summe der
 * Positionen. So passen Teile verschiedener Zahlarten immer zusammen:
 * bezahlt = Positionen + gebuchte Rundung. EUR: jeder Teil ist genau die
 * Summe seiner Positionen, wie bisher.
 */
export function planSplitPayment<I extends SplitOrderItem>(
  order: SplitOrder<I>,
  lines: SplitLine[],
  amount: number,
  currency: CurrencyDefinition,
  paymentMethod?: string | null,
): SplitPlan<I> {
  if (order.status === OrderStatus.CANCELLED) {
    throw invalid(
      ErrorReasons.ORDER_CANCELLED_CANNOT_COMPLETE,
      'Stornierte Bestellungen können nicht bezahlt werden',
    );
  }
  if (!Array.isArray(lines) || lines.length === 0) {
    throw invalid(
      ErrorReasons.PAYMENT_AMOUNT_MISMATCH,
      'Wähle mindestens eine Position aus',
    );
  }

  const requested = new Map<string, number>();
  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1) {
      throw invalid(
        ErrorReasons.INSUFFICIENT_UNPAID_QUANTITY,
        'Die Menge muss eine ganze Zahl größer als 0 sein',
      );
    }
    requested.set(
      line.orderItemId,
      (requested.get(line.orderItemId) ?? 0) + line.quantity,
    );
  }

  const planned: SplitPlan<I>['lines'] = [];
  let itemCentsSum = 0;
  for (const [orderItemId, quantity] of requested) {
    const item = order.items.find((i) => i.id === orderItemId);
    if (!item) {
      throw invalid(
        ErrorReasons.ORDER_ITEM_NOT_FOUND,
        `Bestellposition ${orderItemId} nicht gefunden`,
      );
    }
    const unpaid =
      item.status === OrderItemStatus.CANCELLED
        ? 0
        : item.quantity - (item.paidQuantity ?? 0);
    if (quantity > unpaid) {
      throw invalid(
        ErrorReasons.INSUFFICIENT_UNPAID_QUANTITY,
        `Nicht genügend unbezahlte Menge für ${item.productName} (${Math.max(unpaid, 0)} verfügbar)`,
        { product: item.productName },
      );
    }
    const unitPrice = Number(item.unitPrice) + Number(item.optionsPrice || 0);
    planned.push({ item, quantity, amount: cents(unitPrice * quantity) });
    itemCentsSum += itemCents(item, quantity);
  }

  const itemSum = itemCentsSum / 100;
  const expected = splitPartAmount(itemSum, currency, paymentMethod);
  // Die Kasse schickt die Summe der Positionen oder schon den bar
  // gerundeten Teil.
  if (
    !Number.isFinite(amount) ||
    (Math.abs(amount - itemSum) > AMOUNT_TOLERANCE &&
      Math.abs(amount - expected) > AMOUNT_TOLERANCE)
  ) {
    throw invalid(
      ErrorReasons.PAYMENT_AMOUNT_MISMATCH,
      `Berechneter Betrag (${expected.toFixed(2)}) stimmt nicht mit dem Zahlungsbetrag (${amount}) überein`,
      { expected: expected.toFixed(2), received: amount },
    );
  }

  if (itemSum < 0.01 || expected < 0.01) {
    throw invalid(
      ErrorReasons.PAYMENT_AMOUNT_MISMATCH,
      'Die gewählten Positionen ergeben keinen zu zahlenden Betrag',
      { expected: expected.toFixed(2), received: amount },
    );
  }

  const remaining = cents(Number(order.total) - Number(order.paidAmount));
  if (itemSum > remaining + 0.005) {
    throw invalid(
      ErrorReasons.PAYMENT_EXCEEDS_REMAINING,
      `Die Positionen (${itemSum.toFixed(2)}) übersteigen den offenen Betrag (${remaining.toFixed(2)}). Kassiere den Rest ohne Aufteilung.`,
      { amount: itemSum, remaining },
    );
  }

  return {
    amount: expected,
    roundingCents: Math.round(expected * 100) - itemCentsSum,
    lines: planned,
  };
}

/**
 * Betrag eines Teils nach Positionen (siehe `planSplitPayment`): Bargeld
 * rundet die Summe der Positionen auf den Schritt der Waehrung, jede
 * andere Zahlart zahlt sie exakt. Rein; die Vektoren `splitParts` in
 * `common/currency/rounding-vectors.json` beschreiben die Regel fuer die
 * Kassen.
 */
export function splitPartAmount(
  itemSum: number,
  currency: CurrencyDefinition,
  paymentMethod?: string | null,
): number {
  if (!roundsToCashStep(paymentMethod)) {
    return Math.round(itemSum * 100) / 100;
  }
  return roundToStep(itemSum, currency.roundingStep);
}
