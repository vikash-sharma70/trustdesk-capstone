import type { PrismaClient } from '@prisma/client';
import { NotFoundError } from '../../lib/errors.js';
import { toOrderSummaryDto, type OrderSummaryDto } from '../orders/orders.mapper.js';
import { toCustomerDto, type CustomerDto } from './customers.mapper.js';

export interface CustomerDetailDto extends CustomerDto {
  orders: OrderSummaryDto[];
}

export class CustomersService {
  constructor(private readonly db: PrismaClient) {}

  async getCustomer(customerId: string): Promise<CustomerDetailDto> {
    const customer = await this.db.customer.findUnique({
      where: { customerId },
      include: { orders: { orderBy: { placedAt: 'desc' } } },
    });
    if (!customer) throw new NotFoundError('Customer', customerId);
    return { ...toCustomerDto(customer), orders: customer.orders.map(toOrderSummaryDto) };
  }
}
