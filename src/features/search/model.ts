import type { SearchEntityType } from '@shared/enums';

/** What a rebuild of the search index can cover, in the operator's words. */
export const SEARCH_ENTITY_LABELS: Readonly<Record<SearchEntityType, string>> = {
  PRODUCT: 'Products',
  CATEGORY: 'Categories',
  COLLECTION: 'Collections',
  BRAND: 'Brands',
  PAGE: 'Pages',
  HELP_ARTICLE: 'Help articles',
};
