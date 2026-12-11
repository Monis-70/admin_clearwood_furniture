import { SESSION, endpoint, requires } from '../endpoint';

/** AG-1 (backend fc5f5e2): the customer directory, one customer, block and unblock. */
export const customersRoutes = {
  list: endpoint('GET', '/admin/customers', { access: requires('order.customer.read') }),
  get: endpoint('GET', '/admin/customers/{id}', { access: requires('order.customer.read') }),
  setStatus: endpoint('POST', '/admin/customers/{id}/status', {
    access: requires('order.customer.block'),
  }),
  // A-020 (ADM-45): one throttle per browser or network; clearing is SUPER_ADMIN-only, by role.
  signInThrottles: endpoint('GET', '/admin/customers/{id}/sign-in-throttles', {
    access: requires('order.customer.read'),
  }),
  clearSignInThrottles: endpoint('DELETE', '/admin/customers/{id}/sign-in-throttles', {
    access: SESSION,
  }),
} as const;
