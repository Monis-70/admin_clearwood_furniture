import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import type { AdminCategoryDto } from '@shared/types/catalogAdmin';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, callsTo, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { renderWithProviders, testQueryClient } from '@/tests/render';

import { taxonomyKeys } from '../taxonomy/api';

import { CategoryEditor } from './category-editor';

function category(overrides: Partial<AdminCategoryDto>): AdminCategoryDto {
  return {
    id: 'cat_x',
    name: 'Category',
    slug: 'category',
    parentId: null,
    path: 'category',
    depth: 0,
    position: 1,
    kind: 'STANDARD',
    isActive: true,
    showInMenu: true,
    menuColumn: null,
    isFeatured: false,
    leadFormKey: null,
    shortDescription: null,
    description: null,
    iconMediaId: null,
    bannerMediaId: null,
    mobileBannerMediaId: null,
    seoTitle: null,
    seoDescription: 'Sofas for every room.',
    seoKeywords: null,
    deleteStrategyNote: null,
    productCountCache: 4,
    childCount: 0,
    version: 3,
    createdAt: '2026-09-01T04:30:00.000Z',
    updatedAt: '2026-09-20T04:30:00.000Z',
    deletedAt: null,
    ...overrides,
  };
}

const sofas = category({ id: 'cat_1', name: 'Sofas', slug: 'sofas', path: 'sofas', childCount: 1 });
const recliners = category({
  id: 'cat_2',
  name: 'Recliners',
  slug: 'recliners',
  parentId: 'cat_1',
  path: 'sofas/recliners',
  depth: 1,
});
const tables = category({ id: 'cat_3', name: 'Tables', slug: 'tables', path: 'tables' });
// Shares a path prefix with "sofas" without being below it.
const sofaBeds = category({
  id: 'cat_4',
  name: 'Sofa beds',
  slug: 'sofas-beds',
  path: 'sofas-beds',
});

function serve(links: { attributeId: string; isRequired: boolean; name?: string }[]) {
  server.use(
    http.get(
      `${API}/admin/catalog/categories/:id`,
      guarded(() => ok(sofas)),
    ),
    http.get(
      `${API}/admin/catalog/categories/:id/attributes`,
      guarded(() =>
        ok(
          links.map(({ name = 'Wood type', ...link }, position) => ({
            ...link,
            isFilterable: false,
            isVariantDefining: false,
            position,
            // The API's link row nests its attribute (U6).
            attribute: {
              id: link.attributeId,
              code: name.toUpperCase(),
              name,
              inputType: 'SELECT',
            },
          })),
        ),
      ),
    ),
    http.get(
      `${API}/admin/catalog/attributes`,
      guarded(() =>
        ok([{ id: 'att_wood', code: 'WOOD', name: 'Wood type', isActive: true, values: [] }], 200, {
          page: 1,
          limit: 100,
          total: 1,
          totalPages: 1,
          hasNext: false,
        }),
      ),
    ),
    http.post(
      `${API}/admin/catalog/categories/:id/attributes`,
      guarded(() => ok(null), { csrf: true }),
    ),
  );
}

function renderEditor() {
  signInAs(account({ role: 'CATALOG_MANAGER' }));
  const queryClient = testQueryClient();
  for (const row of [sofas, recliners, tables, sofaBeds]) {
    queryClient.setQueryData(taxonomyKeys.resolvedAttributes(row.id), []);
  }
  renderWithProviders(
    <AuthGate>
      <CategoryEditor
        id="cat_1"
        tab="attributes"
        categories={[sofas, recliners, tables, sofaBeds]}
        onClose={() => undefined}
        onDialog={() => undefined}
      />
    </AuthGate>,
    { queryClient },
  );
  return queryClient;
}

describe('Category › Attributes panel', () => {
  it('says that products may only use linked (or inherited) attributes', async () => {
    serve([]);
    renderEditor();
    expect(
      await screen.findByText(
        'Products in this category can only use attributes linked here or on a parent category. Linking also lets you make them required or filterable.',
      ),
    ).toBeInTheDocument();
  });

  it('refreshes the allowed specifications of the category and every category below it', async () => {
    serve([]);
    const queryClient = renderEditor();
    const user = userEvent.setup();
    const stale = (id: string) =>
      queryClient.getQueryState(taxonomyKeys.resolvedAttributes(id))?.isInvalidated;

    await user.selectOptions(await screen.findByLabelText('Link an attribute'), 'att_wood');
    await user.click(screen.getByRole('button', { name: 'Link attribute' }));

    await waitFor(() =>
      expect(callsTo('/api/v1/admin/catalog/categories/cat_1/attributes', 'POST')).toHaveLength(1),
    );
    await waitFor(() => expect(stale('cat_1')).toBe(true));
    expect(stale('cat_2')).toBe(true);
    expect(stale('cat_3')).toBe(false);
    expect(stale('cat_4')).toBe(false);
  });

  it('names a linked attribute the attribute list does not hold from the link itself (U6)', async () => {
    serve([{ attributeId: 'att_finish', isRequired: false, name: 'Finish' }]);
    renderEditor();
    expect(await screen.findByText('Finish')).toBeInTheDocument();
    expect(screen.queryByText('att_finish')).toBeNull();
  });
});

describe('Category › Images', () => {
  it('previews the banner and offers its description (alt text)', async () => {
    server.use(
      http.get(
        `${API}/admin/catalog/categories/:id`,
        guarded(() => ok({ ...sofas, bannerMediaId: 'med_banner' })),
      ),
      http.get(
        `${API}/admin/media/:id`,
        guarded(() =>
          ok({
            id: 'med_banner',
            url: 'http://localhost/media/sofas.jpg',
            variants: [],
            originalName: 'sofas.jpg',
            title: null,
            altText: null,
            width: 2400,
            height: 800,
            mimeType: 'image/jpeg',
            usage: [],
          }),
        ),
      ),
    );
    signInAs(account({ role: 'CATALOG_MANAGER' }));
    renderWithProviders(
      <AuthGate>
        <CategoryEditor
          id="cat_1"
          categories={[sofas]}
          onClose={() => undefined}
          onDialog={() => undefined}
        />
      </AuthGate>,
    );

    const banner = await screen.findByRole('group', { name: 'Banner' });
    expect(await within(banner).findByText(/sofas\.jpg · 2400 × 800/)).toBeInTheDocument();
    expect(within(banner).getByLabelText('Image description (alt text)')).toHaveValue('');
    expect(within(banner).getByText(/This image has no description/)).toBeInTheDocument();
  });
});
