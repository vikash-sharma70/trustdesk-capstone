import {
  ACCESSORY_CATEGORY,
  ELECTRONICS_CATEGORIES,
  GOLD_EXTENSION_MIN_ACCESSORY_VALUE_INR,
  GOLD_EXTENSION_MONTHS,
  NON_RETURNABLE_CATEGORIES,
  RETURN_WINDOW_DAYS,
  STANDARD_WARRANTY_MONTHS,
} from './policyConstants.js';
import { addDays, addMonths, diffDays, diffMonths, fromDbDate, toZonedDate } from './dates.js';

/**
 * Deterministic policy facts for a ticket, computed in code and handed to the model as
 * authoritative context. Every window is evaluated against the ticket's `created_at`
 * (converted to a calendar date in the business time zone), never the current date, so
 * results are reproducible and the seed pack never "expires".
 */

export interface FactsInput {
  ticketCreatedAt: Date;
  customer: { tier: string; verified: boolean };
  order: {
    orderId: string;
    status: string;
    paymentStatus: string;
    placedAt: Date;
    deliveredAt: Date | null;
    eligibleReturnUntil: Date | null;
    total: number;
    currency: string;
    trackingNumber: string | null;
    items: Array<{
      sku: string;
      name: string;
      category: string;
      quantity: number;
      finalSale: boolean;
    }>;
  } | null;
}

export interface ItemFacts {
  sku: string;
  name: string;
  category: string;
  final_sale: boolean;
  returnable: boolean;
  non_returnable_reason: string | null;
  warranty: {
    covered: boolean;
    months: number;
    gold_extension_applied: boolean;
    ends_on: string | null;
    active: boolean | null;
    reason: string;
  };
}

export interface PolicyFacts {
  reference_date: string;
  time_zone: string;
  customer: { tier: string; verified: boolean };
  order: null | {
    order_id: string;
    status: string;
    payment_status: string;
    placed_at: string;
    delivered: boolean;
    delivered_at: string | null;
    days_since_delivery: number | null;
    months_since_delivery: number | null;
    tracking_number: string | null;
    return_window: {
      eligible_until: string | null;
      is_open: boolean | null;
      days_remaining: number | null;
      basis: 'order.eligible_return_until' | 'delivered_at_plus_7_days' | 'not_delivered';
    };
    items: ItemFacts[];
    all_items_non_returnable: boolean;
    any_warranty_active: boolean;
    estimated_unit_value: number;
    currency: string;
  };
}

function itemFacts(
  item: NonNullable<FactsInput['order']>['items'][number],
  context: { tier: string; deliveredAt: string | null; referenceDate: string; unitValue: number },
): ItemFacts {
  const category = item.category.toLowerCase();
  const nonReturnableCategory = NON_RETURNABLE_CATEGORIES.has(category);
  const nonReturnableReason = item.finalSale
    ? 'marked final sale'
    : nonReturnableCategory
      ? `${category} items are non-returnable`
      : null;

  const isElectronics = ELECTRONICS_CATEGORIES.has(category);
  const isAccessory = category === ACCESSORY_CATEGORY;
  let warranty: ItemFacts['warranty'];

  if (item.finalSale || nonReturnableCategory || !(isElectronics || isAccessory)) {
    warranty = {
      covered: false,
      months: 0,
      gold_extension_applied: false,
      ends_on: null,
      active: null,
      reason: item.finalSale
        ? 'final-sale items are excluded from the warranty'
        : `${category} is not covered by the electronics warranty`,
    };
  } else {
    const goldEligible =
      context.tier === 'gold' &&
      !(isAccessory && context.unitValue < GOLD_EXTENSION_MIN_ACCESSORY_VALUE_INR);
    const months = STANDARD_WARRANTY_MONTHS + (goldEligible ? GOLD_EXTENSION_MONTHS : 0);
    const endsOn = context.deliveredAt ? addMonths(context.deliveredAt, months) : null;
    warranty = {
      covered: true,
      months,
      gold_extension_applied: goldEligible,
      ends_on: endsOn,
      active: endsOn ? context.referenceDate <= endsOn : null,
      reason: goldEligible
        ? `${STANDARD_WARRANTY_MONTHS}-month standard warranty plus ${GOLD_EXTENSION_MONTHS}-month gold extension`
        : `${STANDARD_WARRANTY_MONTHS}-month standard warranty`,
    };
  }

  return {
    sku: item.sku,
    name: item.name,
    category,
    final_sale: item.finalSale,
    returnable: nonReturnableReason === null,
    non_returnable_reason: nonReturnableReason,
    warranty,
  };
}

export function computePolicyFacts(input: FactsInput, timeZone: string): PolicyFacts {
  const referenceDate = toZonedDate(input.ticketCreatedAt, timeZone);
  const base = {
    reference_date: referenceDate,
    time_zone: timeZone,
    customer: { tier: input.customer.tier, verified: input.customer.verified },
  };
  const order = input.order;
  if (!order) return { ...base, order: null };

  const deliveredAt = order.deliveredAt ? fromDbDate(order.deliveredAt) : null;
  const eligibleUntil = order.eligibleReturnUntil
    ? fromDbDate(order.eligibleReturnUntil)
    : deliveredAt
      ? addDays(deliveredAt, RETURN_WINDOW_DAYS)
      : null;
  const basis = order.eligibleReturnUntil
    ? 'order.eligible_return_until'
    : deliveredAt
      ? 'delivered_at_plus_7_days'
      : 'not_delivered';

  const totalQuantity = order.items.reduce((sum, item) => sum + item.quantity, 0) || 1;
  const unitValue = Math.round((order.total / totalQuantity) * 100) / 100;
  const items = order.items.map((item) =>
    itemFacts(item, { tier: input.customer.tier, deliveredAt, referenceDate, unitValue }),
  );

  return {
    ...base,
    order: {
      order_id: order.orderId,
      status: order.status,
      payment_status: order.paymentStatus,
      placed_at: fromDbDate(order.placedAt),
      delivered: deliveredAt !== null,
      delivered_at: deliveredAt,
      days_since_delivery: deliveredAt ? diffDays(deliveredAt, referenceDate) : null,
      months_since_delivery: deliveredAt ? diffMonths(deliveredAt, referenceDate) : null,
      tracking_number: order.trackingNumber,
      return_window: {
        eligible_until: eligibleUntil,
        is_open: eligibleUntil ? referenceDate <= eligibleUntil : null,
        days_remaining: eligibleUntil ? Math.max(0, diffDays(referenceDate, eligibleUntil)) : null,
        basis,
      },
      items,
      all_items_non_returnable: items.length > 0 && items.every((item) => !item.returnable),
      any_warranty_active: items.some((item) => item.warranty.active === true),
      estimated_unit_value: unitValue,
      currency: order.currency,
    },
  };
}
