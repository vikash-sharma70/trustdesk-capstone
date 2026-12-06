import type { Order, OrderItem } from '@prisma/client';
import { toDateOnly, toMoney } from '../../lib/serialize.js';

export type OrderWithItems = Order & { items: OrderItem[] };

export interface OrderItemDto {
  sku: string;
  name: string;
  quantity: number;
  category: string;
  final_sale: boolean;
}

export interface OrderDto {
  order_id: string;
  customer_id: string;
  status: Order['status'];
  placed_at: string;
  delivered_at: string | null;
  eligible_return_until: string | null;
  total: number;
  currency: string;
  payment_status: Order['paymentStatus'];
  tracking_number: string | null;
  items: OrderItemDto[];
}

export interface OrderSummaryDto {
  order_id: string;
  status: Order['status'];
  placed_at: string;
  total: number;
  currency: string;
}

export function toOrderItemDto(item: OrderItem): OrderItemDto {
  return {
    sku: item.sku,
    name: item.name,
    quantity: item.quantity,
    category: item.category,
    final_sale: item.finalSale,
  };
}

export function toOrderDto(order: OrderWithItems): OrderDto {
  return {
    order_id: order.orderId,
    customer_id: order.customerId,
    status: order.status,
    placed_at: toDateOnly(order.placedAt),
    delivered_at: toDateOnly(order.deliveredAt),
    eligible_return_until: toDateOnly(order.eligibleReturnUntil),
    total: toMoney(order.total),
    currency: order.currency,
    payment_status: order.paymentStatus,
    tracking_number: order.trackingNumber,
    items: [...order.items].sort((a, b) => a.position - b.position).map(toOrderItemDto),
  };
}

export function toOrderSummaryDto(order: Order): OrderSummaryDto {
  return {
    order_id: order.orderId,
    status: order.status,
    placed_at: toDateOnly(order.placedAt),
    total: toMoney(order.total),
    currency: order.currency,
  };
}
