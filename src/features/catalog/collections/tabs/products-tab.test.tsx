import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import type { AdminCollectionProductDto } from '@shared/types/catalogAdmin';

import { AuthGate } from '@/lib/auth/guards';
import { productDetail } from '@/tests/fixtures/catalog';
import {
  API,
  account,
  backend,
  callsTo,
  errorBody,
  guarded,
  ok,
  signInAs,
} from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import type { CollectionDetail } from '../api';

import { ProductsTab } from './products-tab';

const MEMBERS = '/api/v1/admin/catalog/collections/col_1/products';
const NAMES: Record<string, string> = {
  prd_teak: 'Teak Bench',
  prd_asha: 'Asha Chair',
  prd_mira: 'Mira Lamp',
  prd_diya: 'Diya Lamp',
};

const collection = (type: CollectionDetail['type']): CollectionDetail => ({
  id: 'col_1',
  slug: 'living-room',
  name: 'Living room',
  type,
  description: null,
  isActive: true,
  position: 0,
  startsAt: null,
  endsAt: null,
  lastEvaluatedAt: null,
  evaluatedCount: 3,
  updatedAt: '2026-12-01T10:00:00.000Z',
  rulesJson: null,
  imageMediaId: null,
  bannerMediaId: null,
  mobileBannerMediaId: null,
  seoTitle: null,
  seoDescription: null,
  version: 1,
  deletedAt: null,
});

const member = (productId: string, name: string, position: number): AdminCollectionProductDto => ({
  productId,
  sku: productId.slice(4).toUpperCase(),
  name,
  slug: productId.slice(4),
  status: 'ACTIVE',
  visibility: 'VISIBLE',
  publication: 'LIVE',
  position,
});

const meta = (page: number, limit: number, total: number) => ({
  page,
  limit,
  total,
  totalPages: Math.ceil(total / limit),
  hasNext: page * limit < total,
  hasPrev: page > 1,
});

/**
 * The backend's rules: the PUT keeps a product's position and appends new ones; reorder sets
 * positions. The returned state is the stored membership, for changes made elsewhere.
 */
function serveManual(start: string[]) {
  const state = { stored: start.map((productId, position) => ({ productId, position })) };
  server.use(
    http.get(
      `${API}/admin/catalog/collections/:id/products`,
      guarded((_, request) => {
        const url = new URL(request.url);
        const page = Number(url.searchParams.get('page'));
        const limit = Number(url.searchParams.get('limit'));
        const sorted = [...state.stored].sort(
          (a, b) => a.position - b.position || a.productId.localeCompare(b.productId),
        );
        return ok(
          sorted
            .slice((page - 1) * limit, page * limit)
            .map((row) => member(row.productId, NAMES[row.productId]!, row.position)),
          200,
          meta(page, limit, sorted.length),
        );
      }),
    ),
    http.put(
      `${API}/admin/catalog/collections/:id/products`,
      guarded(
        async (_, request) => {
          const { productIds } = (await request.json()) as { productIds: string[] };
          const kept = state.stored.filter((row) => productIds.includes(row.productId));
          let next = kept.reduce((last, row) => Math.max(last, row.position), -1) + 1;
          const joining = productIds.filter((id) => !kept.some((row) => row.productId === id));
          state.stored = [
            ...kept,
            ...joining.map((productId) => ({ productId, position: next++ })),
          ];
          return ok({ count: productIds.length });
        },
        { csrf: true },
      ),
    ),
    http.post(
      `${API}/admin/catalog/collections/:id/products/reorder`,
      guarded(
        async (_, request) => {
          const { items } = (await request.json()) as {
            items: { id: string; position: number }[];
          };
          state.stored = state.stored.map((row) => ({
            ...row,
            position: items.find((item) => item.id === row.productId)?.position ?? row.position,
          }));
          return ok({ count: items.length });
        },
        { csrf: true },
      ),
    ),
    http.get(
      `${API}/admin/catalog/products`,
      guarded(() =>
        ok([productDetail({ id: 'prd_diya', name: 'Diya Lamp', sku: 'DIYA' })], 200, meta(1, 8, 1)),
      ),
    ),
  );
  return state;
}

function renderTab(type: CollectionDetail['type']) {
  signInAs(account({ role: 'CATALOG_MANAGER' }));
  return renderWithProviders(
    <AuthGate>
      <ProductsTab collection={collection(type)} />
    </AuthGate>,
  );
}

const productsList = () => screen.getByRole('list', { name: 'Products in this collection' });
const shown = () =>
  within(productsList())
    .getAllByRole('link')
    .map((link) => link.textContent);

/** jsdom has no DataTransfer: one shared fake carries the drag from start to drop. */
function dataTransfer() {
  const data = new Map<string, string>();
  return {
    get types() {
      return [...data.keys()];
    },
    setData: (type: string, value: string) => void data.set(type, value),
    getData: (type: string) => data.get(type) ?? '',
    setDragImage: () => undefined,
    effectAllowed: 'none',
    dropEffect: 'none',
  };
}

describe('ProductsTab', () => {
  it('lists a manual collection in its stored order and saves a drag as positions', async () => {
    serveManual(['prd_teak', 'prd_asha', 'prd_mira']);
    const { container } = renderTab('MANUAL');
    const user = userEvent.setup();
    await screen.findByRole('list', { name: 'Products in this collection' });
    expect(shown()).toEqual(['Teak Bench', 'Asha Chair', 'Mira Lamp']);
    expect(screen.getByText(/nothing changes on the storefront before that/)).toBeInTheDocument();
    expect(callsTo('/api/v1/admin/catalog/products')).toHaveLength(0);

    const drag = dataTransfer();
    const firstRow = within(productsList()).getAllByRole('listitem')[0]!;
    fireEvent.dragStart(screen.getByTestId('drag-handle-3'), { dataTransfer: drag });
    fireEvent.dragOver(firstRow, { dataTransfer: drag });
    fireEvent.drop(firstRow, { dataTransfer: drag });
    expect(shown()).toEqual(['Mira Lamp', 'Teak Bench', 'Asha Chair']);
    expect(screen.getByText('1 unsaved change')).toBeInTheDocument();
    await expectNoA11yViolations(container);

    const reads = callsTo(MEMBERS, 'GET').length;
    await user.click(screen.getByRole('button', { name: 'Save products' }));
    await waitFor(() => expect(screen.queryByText('1 unsaved change')).not.toBeInTheDocument());
    expect(callsTo(MEMBERS, 'PUT')).toHaveLength(0);
    expect(callsTo(`${MEMBERS}/reorder`, 'POST')[0]!.body).toEqual({
      items: [
        { id: 'prd_mira', position: 0 },
        { id: 'prd_teak', position: 1 },
        { id: 'prd_asha', position: 2 },
      ],
    });
    expect(callsTo(MEMBERS, 'GET').length).toBeGreaterThan(reads);
    expect(shown()).toEqual(['Mira Lamp', 'Teak Bench', 'Asha Chair']);
  });

  it('keeps adding, removing and reordering as one draft until Save, then saves who is in before where', async () => {
    serveManual(['prd_teak', 'prd_asha', 'prd_mira']);
    const { container } = renderTab('MANUAL');
    const user = userEvent.setup();
    await screen.findByRole('list', { name: 'Products in this collection' });
    await user.click(screen.getByRole('button', { name: 'Move Mira Lamp up' }));
    expect(shown()).toEqual(['Teak Bench', 'Mira Lamp', 'Asha Chair']);

    await user.type(screen.getByLabelText('Add a product'), 'diya');
    await user.click(await screen.findByRole('button', { name: /Add\s*Diya Lamp$/ }));
    expect(shown()).toEqual(['Teak Bench', 'Mira Lamp', 'Asha Chair', 'Diya Lamp']);
    const rows = () => within(productsList()).getAllByRole('listitem');
    expect(rows()[3]).toHaveTextContent('Added');

    await user.click(screen.getByRole('button', { name: 'Remove Teak Bench from the collection' }));
    // A removed product keeps its place, dimmed, until Save; Undo puts it back.
    expect(shown()).toEqual(['Teak Bench', 'Mira Lamp', 'Asha Chair', 'Diya Lamp']);
    expect(rows()[0]).toHaveTextContent('Leaves on save');
    expect(screen.getByText('3 unsaved changes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo removing Teak Bench' }));
    expect(rows()[0]).not.toHaveTextContent('Leaves on save');
    expect(screen.getByText('2 unsaved changes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove Teak Bench from the collection' }));
    expect(callsTo(MEMBERS, 'PUT')).toHaveLength(0);
    expect(callsTo(`${MEMBERS}/reorder`, 'POST')).toHaveLength(0);
    await expectNoA11yViolations(container);

    await user.click(screen.getByRole('button', { name: 'Save products' }));
    await waitFor(() => expect(shown()).toEqual(['Mira Lamp', 'Asha Chair', 'Diya Lamp']));
    expect(callsTo(MEMBERS, 'PUT')[0]!.body).toEqual({
      productIds: ['prd_asha', 'prd_mira', 'prd_diya'],
    });
    expect(callsTo(`${MEMBERS}/reorder`, 'POST')[0]!.body).toEqual({
      items: [
        { id: 'prd_mira', position: 0 },
        { id: 'prd_diya', position: 2 },
      ],
    });
    const writes = backend.calls
      .filter((c) => c.path.startsWith(MEMBERS) && c.method !== 'GET')
      .map((c) => c.method);
    expect(writes).toEqual(['PUT', 'POST']);
    expect(screen.queryByText(/unsaved change/)).not.toBeInTheDocument();
  });

  it('builds the save on a fresh read, so a product added elsewhere meanwhile stays in', async () => {
    const state = serveManual(['prd_teak', 'prd_asha', 'prd_mira']);
    renderTab('MANUAL');
    const user = userEvent.setup();
    await screen.findByRole('list', { name: 'Products in this collection' });
    await user.click(screen.getByRole('button', { name: 'Remove Teak Bench from the collection' }));
    // Added from the products list ("Add to a collection") while this tab stays open.
    state.stored.push({ productId: 'prd_diya', position: 3 });

    await user.click(screen.getByRole('button', { name: 'Save products' }));
    await waitFor(() => expect(callsTo(MEMBERS, 'PUT')).toHaveLength(1));
    expect(callsTo(MEMBERS, 'PUT')[0]!.body).toEqual({
      productIds: ['prd_asha', 'prd_mira', 'prd_diya'],
    });
    await waitFor(() => expect(shown()).toEqual(['Asha Chair', 'Mira Lamp', 'Diya Lamp']));
  });

  it('keeps what a refused step left unsaved, in the API words', async () => {
    serveManual(['prd_teak', 'prd_asha', 'prd_mira']);
    server.use(
      http.post(
        `${API}/admin/catalog/collections/:id/products/reorder`,
        guarded(
          () =>
            errorBody(
              409,
              'COLLECTION_BUSY',
              'Another change to this collection is being saved. Try again in a moment.',
            ),
          { csrf: true },
        ),
      ),
    );
    renderTab('MANUAL');
    const user = userEvent.setup();
    await screen.findByRole('list', { name: 'Products in this collection' });
    await user.click(screen.getByRole('button', { name: 'Move Mira Lamp up' }));
    await user.click(screen.getByRole('button', { name: 'Move Mira Lamp up' }));
    await user.click(screen.getByRole('button', { name: 'Remove Asha Chair from the collection' }));
    expect(screen.getByText('2 unsaved changes')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save products' }));
    expect(
      await screen.findByText(
        'Another change to this collection is being saved. Try again in a moment.',
      ),
    ).toBeInTheDocument();
    // The removal is stored; only the order is still unsaved.
    await waitFor(() => expect(screen.getByText('1 unsaved change')).toBeInTheDocument());
    expect(shown()).toEqual(['Mira Lamp', 'Teak Bench']);
    expect(callsTo(MEMBERS, 'PUT')[0]!.body).toEqual({ productIds: ['prd_teak', 'prd_mira'] });
  });
  it('reads an automatic collection a page at a time and offers no changes', async () => {
    const searches: string[] = [];
    server.use(
      http.get(
        `${API}/admin/catalog/collections/:id/products`,
        guarded((_, request) => {
          const url = new URL(request.url);
          searches.push(url.search);
          const page = Number(url.searchParams.get('page'));
          const limit = Number(url.searchParams.get('limit'));
          const start = (page - 1) * limit;
          const count = Math.max(0, Math.min(limit, 60 - start));
          return ok(
            Array.from({ length: count }, (_, i) =>
              member(`prd_${start + i + 1}`, `Product ${start + i + 1}`, start + i),
            ),
            200,
            meta(page, limit, 60),
          );
        }),
      ),
    );
    const { container } = renderTab('AUTOMATIC');
    const user = userEvent.setup();
    expect(await screen.findByText('Product 1')).toBeInTheDocument();
    expect(searches).toHaveLength(1);
    expect(searches[0]).toMatch(/page=1/);
    expect(screen.queryByLabelText('Add a product')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Move|Remove) / })).not.toBeInTheDocument();
    expect(screen.queryByTestId('drag-handle-1')).not.toBeInTheDocument();
    await expectNoA11yViolations(container);

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Product 26')).toBeInTheDocument();
    expect(searches.at(-1)).toMatch(/page=2/);
  });

  it('turns changes off when a manual collection is larger than one saved list', async () => {
    server.use(
      http.get(
        `${API}/admin/catalog/collections/:id/products`,
        guarded((_, request) => {
          const page = Number(new URL(request.url).searchParams.get('page'));
          return ok([member(`prd_${page}`, `Product ${page}`, page)], 200, meta(page, 100, 1_200));
        }),
      ),
    );
    renderTab('MANUAL');
    expect(await screen.findByText('Too many products to change here')).toBeInTheDocument();
    expect(callsTo(MEMBERS, 'GET')).toHaveLength(10);
    expect(screen.queryByLabelText('Add a product')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Move|Remove) / })).not.toBeInTheDocument();
  });
});
