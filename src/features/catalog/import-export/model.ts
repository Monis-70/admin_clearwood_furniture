import type { ImportEntity, Permission } from '@shared/enums';

import type { StatusRegistry } from '@/components/patterns/status-badge';

export const ENTITY_LABELS: Record<ImportEntity, string> = {
  PRODUCT: 'Products',
  VARIANT: 'Variants',
  CATEGORY: 'Categories',
  ATTRIBUTE_VALUE: 'Attribute values',
  PRICE_ADJUSTMENT: 'Price rules',
  INVENTORY: 'Stock levels',
};

/**
 * What the API's import route checks for each entity (import.service IMPORT_PERMISSIONS). Used
 * only to hide choices the admin cannot use; the server still decides.
 */
export const IMPORT_PERMISSIONS: Record<ImportEntity, Permission[]> = {
  PRODUCT: ['catalog.product.import'],
  VARIANT: ['catalog.product.import', 'catalog.variant.update'],
  CATEGORY: ['catalog.product.import', 'catalog.category.update'],
  ATTRIBUTE_VALUE: ['catalog.product.import', 'catalog.attribute.update'],
  PRICE_ADJUSTMENT: ['pricing.adjustment.create', 'pricing.adjustment.update'],
  INVENTORY: ['catalog.inventory.update'],
};

export const IMPORT_STATUS: StatusRegistry<string> = {
  PENDING: { label: 'Waiting', tone: 'neutral' },
  VALIDATING: { label: 'Checking', tone: 'info' },
  VALIDATED: { label: 'Checked: ready to apply', tone: 'success' },
  FAILED_VALIDATION: { label: 'Has errors', tone: 'danger' },
  IMPORTING: { label: 'Applying', tone: 'info' },
  COMPLETED: { label: 'Applied', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};
