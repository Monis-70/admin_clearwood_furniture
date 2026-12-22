import type { ErrorRule } from '@/lib/api/error-messages';

/**
 * The product refusals of backend Part F (a90e04e, 89eae7b, 1eb15be; B0, ADM-04). A product in the
 * trash is restored before it is published or unpublished; a product keeps one variant on sale
 * as its default. The products API module registers them.
 */
export const PRODUCT_ERRORS: Readonly<Record<string, ErrorRule>> = {
  PRODUCT_DELETED: {
    title: 'Product in the trash',
    useServerMessage: true,
    fromDetails: (error) =>
      /unpublish/i.test(error.message)
        ? 'Restore this product before unpublishing it.'
        : /publish/i.test(error.message)
          ? 'Restore this product before publishing it.'
          : null,
    tone: 'warning',
  },
  DEFAULT_VARIANT_INACTIVE: {
    title: 'Variant switched off',
    useServerMessage: true,
    action: 'fix-input',
    tone: 'warning',
  },
  DEFAULT_VARIANT_REQUIRED: {
    title: 'The only variant for sale',
    useServerMessage: true,
    tone: 'warning',
  },
};
