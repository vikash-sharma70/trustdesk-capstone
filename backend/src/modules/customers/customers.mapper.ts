import type { Customer } from '@prisma/client';
import { toDateOnly } from '../../lib/serialize.js';

export interface CustomerDto {
  customer_id: string;
  name: string;
  email: string;
  tier: Customer['tier'];
  country: string;
  created_at: string;
  verified: boolean;
  tags: string[];
}

export interface CustomerSummaryDto {
  customer_id: string;
  name: string;
  tier: Customer['tier'];
  verified: boolean;
}

export function toCustomerDto(customer: Customer): CustomerDto {
  return {
    customer_id: customer.customerId,
    name: customer.name,
    email: customer.email,
    tier: customer.tier,
    country: customer.country,
    created_at: toDateOnly(customer.createdAt),
    verified: customer.verified,
    tags: customer.tags,
  };
}

export function toCustomerSummaryDto(
  customer: Pick<Customer, 'customerId' | 'name' | 'tier' | 'verified'>,
): CustomerSummaryDto {
  return {
    customer_id: customer.customerId,
    name: customer.name,
    tier: customer.tier,
    verified: customer.verified,
  };
}
