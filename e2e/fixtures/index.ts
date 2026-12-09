import type { FakeApi } from '../fake-api';

import { registerCatalog } from './catalog';
import { registerContent } from './content';
import { registerJobs } from './jobs';
import { registerOrders } from './orders';
import { registerPeople } from './people';
import { registerPricing } from './pricing';
import { registerSystem } from './system';

/**
 * Serves every screen's reads (and the writes the workflow specs use) from a fresh, mutable world
 * per test. Each file owns the registry modules it is named after:
 *   catalog   catalog, products, variants, inventory, categories, attributes, brands, collections,
 *             importExport
 *   pricing   pricing, priceAdjustments, taxClasses
 *   content   content
 *   system    users, roles, audit, system, media, search, maintenance, auth (sessions)
 *   people    customers, carts, enquiries
 *   orders    orders, shipments, payments
 *   jobs      jobs (over the catalog world's imports and collections and the system's rebuilds)
 */
export function registerWorld(api: FakeApi): void {
  const { rebuilds, searchCounts } = registerSystem(api);
  const { imports, collections } = registerCatalog(api);
  registerPricing(api);
  registerContent(api);
  registerPeople(api);
  registerOrders(api);
  registerJobs(api, { imports, collections, rebuilds, searchCounts });
}
