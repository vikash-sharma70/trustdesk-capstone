import type { PrismaClient } from '@prisma/client';
import { NotFoundError } from '../../lib/errors.js';
import { toCustomerSummaryDto, type CustomerSummaryDto } from '../customers/customers.mapper.js';
import { toOrderDto, type OrderDto } from './orders.mapper.js';

export interface OrderDetailDto extends OrderDto {
  customer: CustomerSummaryDto;
}

export class OrdersService {
  constructor(private readonly db: PrismaClient) {}

  async getOrder(orderId: string): Promise<OrderDetailDto> {
    const order = await this.db.order.findUnique({
      where: { orderId },
      include: { items: true, customer: true },
    });
    if (!order) throw new NotFoundError('Order', orderId);
    return { ...toOrderDto(order), customer: toCustomerSummaryDto(order.customer) };
  }
}
