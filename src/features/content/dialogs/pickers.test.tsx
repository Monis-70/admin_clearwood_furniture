import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import { productDetail } from '@/tests/fixtures/catalog';
import { API, account, callsTo, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import type { FaqRow, MenuItemRow, StoreRow, TestimonialRow } from '../api';

import { FaqDialog } from './faq-dialogs';
import { MenuItemDialog } from './menu-item-dialog';
import { StoreDialog } from './store-dialog';
import { TestimonialDialog } from './testimonial-dialog';

const V1 = '/api/v1/admin';
const meta = (n: number) => ({
  page: 1,
  limit: 24,
  total: n,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
});

const PRODUCTS: Record<string, string> = { prd_sofa: 'Kabir Sofa', prd_lamp: 'Diya Lamp' };
const asset = (id: string, title: string, status = 'READY') => ({
  id,
  kind: 'IMAGE',
  status,
  url: `http://localhost/media/${id}.jpg`,
  variants: [],
  originalName: `${id}.jpg`,
  title,
  altText: null,
  width: 1200,
  height: 900,
  mimeType: 'image/jpeg',
  usage: [],
});
const ASSETS: Record<string, ReturnType<typeof asset>> = {
  med_front: asset('med_front', 'Shop front'),
  med_floor: asset('med_floor', 'Showroom floor'),
  med_wip: asset('med_wip', 'Workshop tour', 'PROCESSING'),
};

function serve() {
  server.use(
    http.get(
      `${API}/admin/catalog/products`,
      guarded((_a, request) => {
        const q = new URL(request.url).searchParams.get('q')?.toLowerCase() ?? '';
        const items = Object.entries(PRODUCTS)
          .filter(([, name]) => name.toLowerCase().includes(q))
          .map(([id, name]) => productDetail({ id, name, sku: id.toUpperCase() }));
        return ok(items, 200, meta(items.length));
      }),
    ),
    http.get(
      `${API}/admin/catalog/products/:id`,
      guarded((_a, request) => {
        const id = new URL(request.url).pathname.split('/').pop()!;
        return ok(productDetail({ id, name: PRODUCTS[id] ?? 'Unknown' }));
      }),
    ),
    http.get(
      `${API}/admin/media`,
      guarded(() => ok(Object.values(ASSETS), 200, meta(3))),
    ),
    http.get(
      `${API}/admin/media/:id`,
      guarded((_a, request) => ok(ASSETS[new URL(request.url).pathname.split('/').pop()!])),
    ),
    http.patch(
      `${API}/admin/cms/faqs/:id`,
      guarded(() => ok({ id: 'faq_1' }), { csrf: true }),
    ),
    http.patch(
      `${API}/admin/cms/stores/:id`,
      guarded(() => ok({ id: 'st_1' }), { csrf: true }),
    ),
    http.patch(
      `${API}/admin/cms/testimonials/:id`,
      guarded(() => ok({ id: 't_1' }), { csrf: true }),
    ),
  );
}

function render(ui: React.ReactElement) {
  serve();
  signInAs(account({ role: 'CONTENT_MANAGER' }));
  return renderWithProviders(<AuthGate>{ui}</AuthGate>);
}

const faq: FaqRow = {
  id: 'faq_1',
  faqCategoryId: null,
  question: 'Can I return a sofa?',
  answer: 'Within 7 days.',
  visibility: 'PRODUCT',
  position: 0,
  isActive: true,
  targetProductIdsJson: '["prd_sofa"]',
  targetCategoryIdsJson: '["cat_2"]',
  helpfulYes: 0,
  helpfulNo: 0,
  version: 2,
};

describe('FAQ dialog pickers', () => {
  it('shows chosen products and categories by name and saves them as id arrays', async () => {
    const user = userEvent.setup();
    const { baseElement } = render(
      <FaqDialog row={faq} categories={[]} onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Edit question' });

    const products = await within(dialog).findByRole('list', { name: 'Products' });
    expect(await within(products).findByText('Kabir Sofa')).toBeInTheDocument();
    expect(within(dialog).queryByText('prd_sofa')).toBeNull();
    // UX-52: a switched-off category says so; an FAQ may still target it (the API takes it).
    const recliners = await within(dialog).findByRole('checkbox', {
      name: 'Sofas › Recliners (switched off)',
    });
    expect(recliners).toBeChecked();
    expect(recliners).toBeEnabled();

    await user.type(within(dialog).getByLabelText('Add to products'), 'lamp');
    await user.click(await within(dialog).findByRole('button', { name: /^Diya Lamp/ }));
    expect(within(products).getByText('Diya Lamp')).toBeInTheDocument();
    await user.click(recliners);
    await user.click(within(dialog).getByRole('checkbox', { name: 'Sofas' }));
    await expectNoA11yViolations(baseElement);
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(callsTo(`${V1}/cms/faqs/faq_1`, 'PATCH')).toHaveLength(1));
    expect(callsTo(`${V1}/cms/faqs/faq_1`, 'PATCH')[0]!.body).toMatchObject({
      targetProductIds: ['prd_sofa', 'prd_lamp'],
      targetCategoryIds: ['cat_1'],
      version: 2,
    });
  });
});

const store: StoreRow = {
  id: 'st_1',
  name: 'Indiranagar',
  slug: 'indiranagar',
  addressLine1: '12 CMH Road',
  addressLine2: null,
  city: 'Bengaluru',
  state: 'Karnataka',
  stateCode: 'KA',
  pincode: '560038',
  phone: null,
  email: null,
  mapsUrl: null,
  latitude: null,
  longitude: null,
  openingHoursJson: null,
  mediaIdsJson: '["med_front"]',
  isActive: true,
  position: 0,
  isFlagship: false,
  version: 4,
};

describe('Store dialog photos', () => {
  it('adds photos from the library, reorders them and saves the ids in order', async () => {
    const user = userEvent.setup();
    render(<StoreDialog row={store} onClose={vi.fn()} onSaved={vi.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: 'Edit Indiranagar' });

    const photos = await within(dialog).findByRole('list', { name: 'Photos' });
    expect(await within(photos).findByText('Shop front')).toBeInTheDocument();
    expect(photos.querySelector('img')).toHaveAttribute(
      'src',
      'http://localhost/media/med_front.jpg',
    );

    await user.click(within(dialog).getByRole('button', { name: 'Choose from library' }));
    const picker = await screen.findByRole('dialog', { name: 'Add to photos' });
    const library = await within(picker).findByRole('list', { name: 'Images' });
    expect(within(library).getAllByRole('button')[0]).toBeDisabled();
    // UX-52: a file that is not ready is shown with its state, and cannot be chosen.
    expect(
      within(library).getByRole('button', { name: /^Processing · Workshop tour/ }),
    ).toBeDisabled();
    expect(within(picker).getByText(/^Only ready images can be chosen/)).toBeInTheDocument();
    await user.click(within(library).getByRole('button', { name: /Showroom floor/ }));
    await user.click(within(picker).getByRole('button', { name: 'Use 1 image' }));

    expect(await within(photos).findByText('Showroom floor')).toBeInTheDocument();
    await user.click(within(photos).getByRole('button', { name: 'Move Showroom floor up' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(callsTo(`${V1}/cms/stores/st_1`, 'PATCH')).toHaveLength(1));
    expect(callsTo(`${V1}/cms/stores/st_1`, 'PATCH')[0]!.body).toMatchObject({
      mediaIds: ['med_floor', 'med_front'],
    });
  });
});

const menuItem = (categoryId: string): MenuItemRow => ({
  id: 'mi_1',
  menuId: 'menu_header',
  parentId: null,
  label: 'Recliners',
  type: 'CATEGORY',
  position: 0,
  isActive: true,
  isHighlighted: false,
  badgeText: null,
  badgeColor: null,
  url: null,
  categoryId,
  collectionId: null,
  leadFormKey: null,
  iconMediaId: null,
  menuColumn: null,
  openInNewTab: false,
});

describe('Menu item dialog targets (UX-52)', () => {
  it('lists a switched-off category with its state but only the stored one can stay chosen', async () => {
    const { unmount } = render(
      <MenuItemDialog
        menuKey="header"
        row={null}
        parents={[]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    const dialog = await screen.findByRole('dialog', { name: 'New menu item' });
    const category = within(dialog).getByRole('combobox', { name: /^Category/ });
    expect(
      await within(category).findByRole('option', { name: 'Sofas › Recliners (switched off)' }),
    ).toBeDisabled();
    expect(within(category).getByRole('option', { name: 'Sofas' })).toBeEnabled();
    unmount();

    render(
      <MenuItemDialog
        menuKey="header"
        row={menuItem('cat_2')}
        parents={[]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    const edit = await screen.findByRole('dialog', { name: 'Edit "Recliners"' });
    const stored = within(edit).getByRole('combobox', { name: /^Category/ });
    const option = await within(stored).findByRole('option', {
      name: 'Sofas › Recliners (switched off)',
    });
    expect(option).toBeEnabled();
    expect(stored).toHaveValue('cat_2');
  });
});

const testimonial: TestimonialRow = {
  id: 't_1',
  authorName: 'Asha',
  authorLocation: null,
  authorRole: null,
  avatarMediaId: null,
  quote: 'Lovely sofa.',
  ratingBp: null,
  productId: 'prd_sofa',
  mediaIdsJson: '["med_floor"]',
  isFeatured: false,
  position: 0,
  isActive: true,
  capturedAt: null,
  version: 1,
};

describe('Testimonial dialog pickers', () => {
  it('shows the product by name, swaps it through search and keeps the extra images', async () => {
    const user = userEvent.setup();
    render(<TestimonialDialog row={testimonial} onClose={vi.fn()} onSaved={vi.fn()} />);
    const dialog = await screen.findByRole('dialog', { name: "Edit Asha's quote" });

    const product = within(dialog).getByRole('group', { name: 'Product' });
    expect(await within(product).findByText('Kabir Sofa')).toBeInTheDocument();
    expect(within(dialog).queryByText('prd_sofa')).toBeNull();
    const extra = within(dialog).getByRole('list', { name: 'Extra images' });
    expect(await within(extra).findByText('Showroom floor')).toBeInTheDocument();

    await user.click(within(product).getByRole('button', { name: 'Remove Kabir Sofa' }));
    await user.type(within(product).getByLabelText('Find a product'), 'lamp');
    await user.click(await within(product).findByRole('button', { name: /^Diya Lamp/ }));
    expect(within(product).getByText('Diya Lamp')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(callsTo(`${V1}/cms/testimonials/t_1`, 'PATCH')).toHaveLength(1));
    expect(callsTo(`${V1}/cms/testimonials/t_1`, 'PATCH')[0]!.body).toMatchObject({
      productId: 'prd_lamp',
      mediaIds: ['med_floor'],
    });
  });
});
