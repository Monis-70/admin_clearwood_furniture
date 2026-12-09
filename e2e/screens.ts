/**
 * Every screen of the admin (55 routes, and the order page's Payments tab), as the capture, the
 * screen sweep and the visual baselines open them on the fake API. Detail screens open a rich
 * fixture entity; `sparseRoute` opens one with little data, for the detail screen's empty state.
 */
export interface ScreenDef {
  route: string;
  label: string;
  /** The navigation group it belongs to (the gallery groups by it). */
  group: string;
  sparseRoute?: string;
  /** Shown signed out (the sign-in page). */
  signedOut?: boolean;
  /** Shown to an account that must replace its temporary password. */
  forcedPasswordChange?: boolean;
}

export const SCREENS: readonly ScreenDef[] = [
  { route: '/', label: 'Dashboard', group: 'Overview' },
  { route: '/catalog/products', label: 'Products', group: 'Catalog' },
  { route: '/catalog/products/new', label: 'New product', group: 'Catalog' },
  {
    route: '/catalog/products/edit?id=prd_1',
    label: 'Product editor',
    group: 'Catalog',
    sparseRoute: '/catalog/products/edit?id=prd_34',
  },
  { route: '/catalog/categories', label: 'Categories', group: 'Catalog' },
  { route: '/catalog/attributes', label: 'Attributes', group: 'Catalog' },
  { route: '/catalog/brands', label: 'Brands', group: 'Catalog' },
  { route: '/catalog/inventory', label: 'Inventory', group: 'Catalog' },
  { route: '/catalog/collections', label: 'Collections', group: 'Catalog' },
  { route: '/catalog/collections/new', label: 'New collection', group: 'Catalog' },
  {
    route: '/catalog/collections/edit?id=col_1',
    label: 'Collection editor',
    group: 'Catalog',
    sparseRoute: '/catalog/collections/edit?id=col_7',
  },
  { route: '/catalog/merchandising', label: 'Merchandising', group: 'Catalog' },
  { route: '/catalog/import-export', label: 'Import & export', group: 'Catalog' },
  { route: '/catalog/settings', label: 'Catalog settings', group: 'Catalog' },
  { route: '/media', label: 'Media library', group: 'Media' },
  { route: '/pricing/price-rules', label: 'Price rules', group: 'Pricing' },
  { route: '/pricing/price-lists', label: 'Price lists & tiers', group: 'Pricing' },
  { route: '/pricing/discount-rules', label: 'Automatic discounts', group: 'Pricing' },
  { route: '/pricing/coupons', label: 'Coupons', group: 'Pricing' },
  { route: '/pricing/customer-groups', label: 'Customer groups', group: 'Pricing' },
  { route: '/pricing/tax', label: 'Tax & GST', group: 'Pricing' },
  { route: '/pricing/delivery', label: 'Delivery charges', group: 'Pricing' },
  { route: '/pricing/simulator', label: 'Price simulator', group: 'Pricing' },
  { route: '/search/insights', label: 'Search insights', group: 'Search' },
  { route: '/search/synonyms', label: 'Synonyms', group: 'Search' },
  { route: '/search/index', label: 'Index maintenance', group: 'Search' },
  { route: '/content/pages', label: 'Pages', group: 'Content' },
  {
    route: '/content/pages/edit?id=pg_1',
    label: 'Page editor',
    group: 'Content',
    sparseRoute: '/content/pages/edit?id=pg_blank',
  },
  { route: '/content/banners', label: 'Banners', group: 'Content' },
  { route: '/content/announcements', label: 'Announcements', group: 'Content' },
  { route: '/content/faqs', label: 'FAQs', group: 'Content' },
  { route: '/content/help-centre', label: 'Help centre', group: 'Content' },
  { route: '/content/testimonials', label: 'Testimonials', group: 'Content' },
  { route: '/content/stores', label: 'Stores', group: 'Content' },
  { route: '/content/navigation', label: 'Navigation menus', group: 'Content' },
  { route: '/content/site-settings', label: 'Site & SEO settings', group: 'Content' },
  { route: '/customers', label: 'Customers', group: 'Customers' },
  {
    route: '/customers/view?id=cus_1',
    label: 'Customer',
    group: 'Customers',
    sparseRoute: '/customers/view?id=cus_31',
  },
  { route: '/carts', label: 'Carts & wishlists', group: 'Customers' },
  { route: '/enquiries', label: 'All enquiries', group: 'Enquiries' },
  { route: '/enquiries/contract-work', label: 'Contract work', group: 'Enquiries' },
  { route: '/orders', label: 'Orders', group: 'Orders' },
  {
    route: '/orders/view?id=ord_1',
    label: 'Order',
    group: 'Orders',
    sparseRoute: '/orders/view?id=ord_new',
  },
  {
    route: '/orders/view?id=ord_5&tab=payments',
    label: 'Order payments',
    group: 'Orders',
    sparseRoute: '/orders/view?id=ord_new&tab=payments',
  },
  { route: '/orders/attention', label: 'Needs attention', group: 'Orders' },
  { route: '/orders/shipments', label: 'Shipments', group: 'Orders' },
  { route: '/orders/notifications', label: 'Notification log', group: 'Orders' },
  { route: '/orders/reports', label: 'Reports', group: 'Orders' },
  { route: '/orders/payment-settings', label: 'Payment settings', group: 'Orders' },
  { route: '/system/users', label: 'Admin users', group: 'Settings' },
  { route: '/system/roles', label: 'Roles & permissions', group: 'Settings' },
  { route: '/system/audit-log', label: 'Audit log', group: 'Settings' },
  { route: '/system/jobs', label: 'Background jobs', group: 'Settings' },
  { route: '/system/status', label: 'Status & integrations', group: 'Settings' },
  { route: '/account', label: 'My account', group: 'Account' },
  { route: '/login', label: 'Sign in', group: 'Account', signedOut: true },
  {
    route: '/change-password',
    label: 'Change temporary password',
    group: 'Account',
    forcedPasswordChange: true,
  },
];

/** A file-name-safe slug for a route. */
export function screenSlug(route: string): string {
  return route.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'dashboard';
}
