import type { CustomerStatusChangeInput } from '@shared/schemas/auth';
import type { AdminCustomerDto, AdminCustomerSummaryDto } from '@shared/types/auth';

import { apiPage, apiRequest, type Page } from '@/lib/api/client';
import { customersRoutes } from '@/lib/api/routes/customers';

export interface CustomerListQuery {
  page: number;
  limit: number;
  sort?: string;
  order: 'asc' | 'desc';
  q?: string;
  status?: string;
}

export const customerKeys = {
  all: ['customers'] as const,
  list: (query: CustomerListQuery) => [...customerKeys.all, 'list', query] as const,
  detail: (id: string) => [...customerKeys.all, 'detail', id] as const,
};

export const customersApi = {
  list(query: CustomerListQuery, signal?: AbortSignal): Promise<Page<AdminCustomerSummaryDto>> {
    return apiPage<AdminCustomerSummaryDto>(customersRoutes.list, { query: { ...query }, signal });
  },
  async get(id: string, signal?: AbortSignal) {
    return (await apiRequest(customersRoutes.get, { params: { id }, signal }))
      .data as AdminCustomerDto;
  },
  async setStatus(id: string, body: CustomerStatusChangeInput) {
    return (await apiRequest(customersRoutes.setStatus, { params: { id }, body }))
      .data as AdminCustomerDto;
  },
};
