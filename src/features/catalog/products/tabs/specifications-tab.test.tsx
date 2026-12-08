import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import type { ResolvedCategoryAttributeDto } from '@shared/types/catalog';
import type { AdminProductDetailDto } from '@shared/types/catalogAdmin';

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

import { SpecificationsTab } from './specifications-tab';

const values = (attributeId: string, ids: string[]) =>
  ids.map((id, position) => ({
    id,
    attributeId,
    code: id.toUpperCase(),
    label: id.replace(/^val_/, ''),
    description: null,
    position,
    colorHex: null,
    swatchMediaId: null,
    numericValue: null,
    isActive: true,
    version: 1,
  }));

/** The admin attribute list (every attribute, inactive values included). */
function attribute(id: string, name: string, valueIds: string[]) {
  return {
    id,
    code: name.toUpperCase().replace(/\W+/g, '_'),
    name,
    groupId: null,
    inputType: 'SELECT',
    dataType: 'STRING',
    unit: null,
    isVariantDefining: false,
    isFilterable: true,
    isSearchable: false,
    isRequired: false,
    isComparable: false,
    showInSwatch: false,
    position: 1,
    helpText: null,
    isActive: true,
    version: 1,
    values: values(id, valueIds),
  };
}

function resolved(
  id: string,
  name: string,
  valueIds: string[],
  overrides: Partial<ResolvedCategoryAttributeDto> = {},
): ResolvedCategoryAttributeDto {
  return {
    id,
    code: name.toUpperCase().replace(/\W+/g, '_'),
    name,
    groupCode: null,
    groupName: null,
    inputType: 'SELECT',
    dataType: 'STRING',
    unit: null,
    isVariantDefining: false,
    isFilterable: true,
    isSearchable: false,
    isRequired: false,
    isComparable: false,
    showInSwatch: false,
    position: 1,
    helpText: null,
    values: values(id, valueIds).map(({ id: valueId, code, label, position }) => ({
      id: valueId,
      code,
      label,
      position,
      colorHex: null,
      swatchMediaId: null,
      numericValue: null,
    })),
    inheritedFrom: 'recliners',
    isRequiredForCategory: false,
    isVariantDefiningForCategory: false,
    isFilterableForCategory: true,
    ...overrides,
  };
}

/** Recliners (cat_2) sits under Sofas (cat_1) in the shared fake category tree. */
const RECLINER_SET = [
  resolved('att_wood', 'Wood type', ['val_teak', 'val_sheesham'], {
    groupName: 'Material',
    inheritedFrom: 'sofas',
    isRequiredForCategory: true,
  }),
  resolved('att_recline', 'Recline type', ['val_manual', 'val_power'], {
    groupName: 'Comfort',
    isVariantDefiningForCategory: true,
  }),
];

function serve(set: ResolvedCategoryAttributeDto[], options: { refuse?: string[] } = {}) {
  server.use(
    http.get(
      `${API}/admin/catalog/attributes`,
      guarded(() =>
        ok(
          [
            attribute('att_wood', 'Wood type', ['val_teak', 'val_sheesham']),
            attribute('att_mattress', 'Mattress size', ['val_king']),
            attribute('att_recline', 'Recline type', ['val_manual', 'val_power']),
          ],
          200,
          { page: 1, limit: 100, total: 3, totalPages: 1, hasNext: false },
        ),
      ),
    ),
    http.get(
      `${API}/admin/catalog/categories/:id/attributes/resolved`,
      guarded(() => ok(set)),
    ),
    http.put(
      `${API}/admin/catalog/products/:id/attribute-values`,
      guarded(
        () =>
          options.refuse
            ? errorBody(
                422,
                'INVALID_CATEGORY_ATTRIBUTES',
                'Link "Wood type" to "Recliners" (or a parent category) before using them here',
                { attributeIds: options.refuse, categoryId: 'cat_2' },
              )
            : ok(productDetail({ ...product, version: product.version + 1 })),
        { csrf: true },
      ),
    ),
  );
}

const value = (attributeId: string, attributeValueId: string, position: number) => ({
  attributeId,
  attributeValueId,
  valueText: null,
  valueNumber: null,
  valueBoolean: null,
  position,
});

const product: AdminProductDetailDto = productDetail({
  categories: [{ categoryId: 'cat_2', isPrimary: true, position: 0 }],
  attributeValues: [value('att_wood', 'val_teak', 1), value('att_mattress', 'val_king', 2)],
});

function renderTab(subject: AdminProductDetailDto = product) {
  signInAs(account({ role: 'CATALOG_MANAGER' }));
  return renderWithProviders(
    <AuthGate>
      <SpecificationsTab product={subject} />
    </AuthGate>,
  );
}

const RESOLVED_PATH = '/api/v1/admin/catalog/categories/cat_2/attributes/resolved';
const SAVE_PATH = `/api/v1/admin/catalog/products/${product.id}/attribute-values`;

describe('SpecificationsTab', () => {
  it('offers only the attributes the primary category resolves, with where they come from', async () => {
    serve(RECLINER_SET);
    const { container } = renderTab();

    const wood = await screen.findByRole('radiogroup', { name: /^Wood type/ });
    expect(within(wood).getByRole('radio', { name: 'teak' })).toBeChecked();
    expect(wood).toHaveAccessibleName(/From Sofas/);
    expect(wood).toHaveAccessibleName(/Required by category/);
    const recline = screen.getByRole('radiogroup', { name: /^Recline type/ });
    expect(recline).toHaveAccessibleName(/Variant option/);
    expect(recline).not.toHaveAccessibleName(/From /);
    // UX-48: what the category requires comes first, in a group of its own.
    expect(screen.getByRole('group', { name: 'Required for Recliners' })).toContainElement(wood);
    expect(screen.queryByRole('group', { name: 'Material' })).toBeNull();
    expect(screen.getByRole('group', { name: 'Comfort' })).toContainElement(recline);
    expect(screen.queryByLabelText(/^Mattress size/)).toBeNull();
    expect(callsTo(RESOLVED_PATH, 'GET')).toHaveLength(1);
    await expectNoA11yViolations(container);
  });

  it('asks for what the category requires first, offers choices without "Not set" and long text in a text area (UX-48)', async () => {
    serve([
      ...RECLINER_SET,
      resolved('att_assembly', 'Assembly needed', [], {
        groupName: 'Comfort',
        inputType: 'BOOLEAN',
        dataType: 'BOOLEAN',
      }),
      resolved('att_care', 'Care notes', [], { groupName: 'Care', inputType: 'TEXTAREA' }),
    ]);
    const { container } = renderTab();
    const user = userEvent.setup();

    const wood = await screen.findByRole('radiogroup', { name: /^Wood type/ });
    const legends = container.querySelectorAll('fieldset > legend');
    expect([...legends].map((legend) => legend.textContent)).toEqual([
      'Required for Recliners',
      'Comfort',
      'Care',
    ]);
    expect(screen.queryByText('Not set')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByLabelText(/^Care notes/).tagName).toBe('TEXTAREA');

    await user.click(within(wood).getByRole('button', { name: 'Clear Wood type' }));
    expect(within(wood).getByRole('radio', { name: 'teak' })).not.toBeChecked();
    const assembly = screen.getByRole('radiogroup', { name: /^Assembly needed/ });
    await user.click(within(assembly).getByRole('radio', { name: 'Yes' }));
    await user.type(screen.getByLabelText(/^Care notes/), 'Dust weekly.{Enter}Oil twice a year.');
    await expectNoA11yViolations(container);

    await user.click(screen.getByRole('button', { name: 'Save specifications' }));
    await waitFor(() => expect(callsTo(SAVE_PATH, 'PUT')).toHaveLength(1));
    expect(callsTo(SAVE_PATH, 'PUT')[0]!.body).toEqual({
      values: [
        { attributeId: 'att_mattress', attributeValueId: 'val_king', position: 0 },
        { attributeId: 'att_assembly', valueBoolean: true, position: 1 },
        { attributeId: 'att_care', valueText: 'Dust weekly.\nOil twice a year.', position: 2 },
      ],
    });
  });

  it('lists values outside the set until the user removes them, then saves without them', async () => {
    serve(RECLINER_SET);
    renderTab();
    const user = userEvent.setup();

    const box = (await screen.findByText('Not used by Recliners')).parentElement!;
    expect(box).toHaveTextContent('Mattress size');
    expect(box).toHaveTextContent('king');
    expect(screen.getByText('All changes saved')).toBeInTheDocument();

    await user.click(within(box).getByRole('button', { name: 'Remove Mattress size' }));
    expect(screen.queryByText('Not used by Recliners')).toBeNull();
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save specifications' }));

    await waitFor(() => expect(callsTo(SAVE_PATH, 'PUT')).toHaveLength(1));
    expect(callsTo(SAVE_PATH, 'PUT')[0]!.body).toEqual({
      values: [{ attributeId: 'att_wood', attributeValueId: 'val_teak', position: 0 }],
    });
  });

  it('shows a 422 INVALID_CATEGORY_ATTRIBUTES inline and highlights the named attributes', async () => {
    serve(RECLINER_SET, { refuse: ['att_wood', 'att_mattress'] });
    renderTab();
    const user = userEvent.setup();

    const wood = await screen.findByRole('radiogroup', { name: /^Wood type/ });
    await user.click(within(wood).getByRole('radio', { name: 'sheesham' }));
    await user.click(screen.getByRole('button', { name: 'Save specifications' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not allowed in this category');
    expect(alert).toHaveTextContent('Link "Wood type" to "Recliners" (or a parent category)');
    expect(screen.getByRole('radiogroup', { name: /^Wood type/ })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByText('Not allowed for Recliners')).toBeInTheDocument();
    const box = screen.getByText('Not used by Recliners').parentElement!;
    expect(within(box).getByText('Refused')).toBeInTheDocument();
    // The allowed set may have changed under the form: it is fetched again.
    await waitFor(() => expect(callsTo(RESOLVED_PATH, 'GET')).toHaveLength(2));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  it('fetches the allowed set again when the primary category changes', async () => {
    serve(RECLINER_SET);
    const { rerender } = renderTab();
    await screen.findByRole('radiogroup', { name: /^Wood type/ });

    rerender(
      <AuthGate>
        <SpecificationsTab
          product={{
            ...product,
            categories: [{ categoryId: 'cat_1', isPrimary: true, position: 0 }],
          }}
        />
      </AuthGate>,
    );
    await waitFor(() =>
      expect(
        callsTo('/api/v1/admin/catalog/categories/cat_1/attributes/resolved', 'GET'),
      ).toHaveLength(1),
    );
  });

  it('is read-only until the product has a primary category', async () => {
    serve(RECLINER_SET);
    const { container } = renderTab(productDetail({ ...product, categories: [] }));

    expect(
      await screen.findByText('Choose a primary category in General first'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to General' })).toHaveAttribute(
      'href',
      `/catalog/products/edit?id=${product.id}`,
    );
    const current = screen.getByRole('region', { name: 'Current specifications' });
    expect(await within(current).findByText('Mattress size')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save specifications' })).toBeNull();
    expect(backend.calls.filter((call) => call.path.endsWith('/attributes/resolved'))).toEqual([]);
    await expectNoA11yViolations(container);
  });

  it('explains an empty set and links to the category Attributes panel', async () => {
    serve([]);
    renderTab(productDetail({ ...product, attributeValues: [] }));

    expect(
      await screen.findByText('No attributes are linked to Recliners or its parents'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "Open the category's attributes" })).toHaveAttribute(
      'href',
      '/catalog/categories?id=cat_2&tab=attributes',
    );
  });
});
