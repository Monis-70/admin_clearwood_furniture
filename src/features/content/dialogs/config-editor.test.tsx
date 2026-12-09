import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { BLOCK_REGISTRY } from '@shared/cms/blockRegistry';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { renderWithProviders } from '@/tests/render';

import { ConfigEditor, startingConfig } from './config-editor';

const schema = z.object({ mediaId: z.string().max(40).optional(), headline: z.string().max(80) });

function Harness() {
  const [value, setValue] = useState<Record<string, unknown>>({
    mediaId: 'med_hero',
    headline: 'Monsoon sale',
  });
  return (
    <>
      <ConfigEditor schema={schema} value={value} onChange={setValue} />
      <output aria-label="Config">{JSON.stringify(value)}</output>
    </>
  );
}

describe('ConfigEditor image fields', () => {
  it('shows the chosen image and its description instead of the media id', async () => {
    server.use(
      http.get(
        `${API}/admin/media/:id`,
        guarded(() =>
          ok({
            id: 'med_hero',
            kind: 'IMAGE',
            status: 'READY',
            url: 'http://localhost/media/hero.jpg',
            variants: [],
            originalName: 'hero.jpg',
            title: 'Monsoon hero',
            altText: 'A teak sofa by a rainy window',
            width: 2400,
            height: 800,
            mimeType: 'image/jpeg',
            usage: [],
          }),
        ),
      ),
    );
    signInAs(account({ role: 'CONTENT_MANAGER' }));
    const { container } = renderWithProviders(
      <AuthGate>
        <Harness />
      </AuthGate>,
    );

    const field = await screen.findByRole('group', { name: 'Image' });
    expect(await within(field).findByText(/Monsoon hero · 2400 × 800/)).toBeInTheDocument();
    expect(container.querySelector('img')).toHaveAttribute(
      'src',
      'http://localhost/media/hero.jpg',
    );
    expect(within(field).queryByText('med_hero')).toBeNull();
    expect(within(field).getByLabelText('Image description (alt text)')).toHaveValue(
      'A teak sofa by a rainy window',
    );

    await userEvent.click(within(field).getByRole('button', { name: 'Remove image' }));
    expect(screen.getByLabelText('Config')).toHaveTextContent('{"headline":"Monsoon sale"}');
  });
});

describe('ConfigEditor hero slides (UX-57)', () => {
  const hero = {
    id: 'med_hero',
    kind: 'IMAGE',
    status: 'READY',
    url: 'http://localhost/media/hero.jpg',
    variants: [],
    originalName: 'hero.jpg',
    title: 'Monsoon hero',
    altText: 'A teak sofa by a rainy window',
    width: 2400,
    height: 800,
    mimeType: 'image/jpeg',
    usage: [],
  };
  const slide = z.object({
    mediaId: z.string().max(40).optional(),
    altText: z.string().max(200).optional(),
    headline: z.string().max(80),
  });
  function Slide({ initial }: { initial: Record<string, unknown> }) {
    const [value, setValue] = useState(initial);
    return (
      <>
        <ConfigEditor schema={slide} value={value} onChange={setValue} />
        <output aria-label="Config">{JSON.stringify(value)}</output>
      </>
    );
  }
  const serveLibrary = () =>
    server.use(
      http.get(
        `${API}/admin/media`,
        guarded(() =>
          ok([hero], 200, { page: 1, limit: 24, total: 1, totalPages: 1, hasNext: false }),
        ),
      ),
      http.get(
        `${API}/admin/media/:id`,
        guarded(() => ok(hero)),
      ),
    );

  it('starts a new hero with the one slide publishing needs, ready to fill in', () => {
    const { configSchema, publishSchema } = BLOCK_REGISTRY.HERO_SLIDER;
    const start = startingConfig(configSchema, publishSchema, {
      slides: [],
      autoplayMs: 6000,
      showDots: true,
    });
    expect(start.slides).toEqual([{ mediaId: '', headline: '' }]);
    // A list of ids (not items to fill in) starts empty, as the API sent it.
    const circles = BLOCK_REGISTRY.CATEGORY_CIRCLES;
    expect(
      startingConfig(circles.configSchema, circles.publishSchema, {
        categoryIds: [],
        showLabels: true,
      }),
    ).toEqual({ categoryIds: [], showLabels: true });
  });

  it("chooses a slide's image in one click and offers one description: the image's", async () => {
    serveLibrary();
    signInAs(account({ role: 'CONTENT_MANAGER' }));
    renderWithProviders(
      <AuthGate>
        <Slide initial={{ headline: 'Monsoon sale' }} />
      </AuthGate>,
    );
    const user = userEvent.setup();
    const field = await screen.findByRole('group', { name: 'Image' });
    await user.click(within(field).getByRole('button', { name: 'Choose from library' }));
    const picker = await screen.findByRole('dialog', { name: 'Choose the image' });
    await user.click(await within(picker).findByRole('button', { name: /Monsoon hero/ }));
    await waitFor(() => expect(picker).not.toBeInTheDocument());
    expect(screen.getByLabelText('Config')).toHaveTextContent('"mediaId":"med_hero"');
    expect(await screen.findByLabelText('Image description (alt text)')).toHaveValue(
      'A teak sofa by a rainy window',
    );
    // No second description field beside the image's own.
    expect(screen.queryByLabelText(/^Image description \(optional\)$/)).toBeNull();
    expect(screen.queryByLabelText(/Fallback image description/)).toBeNull();
  });

  it("shows a slide's own stored description as the fallback it is", async () => {
    serveLibrary();
    signInAs(account({ role: 'CONTENT_MANAGER' }));
    renderWithProviders(
      <AuthGate>
        <Slide initial={{ mediaId: 'med_hero', altText: 'Old words', headline: 'x' }} />
      </AuthGate>,
    );
    expect(await screen.findByLabelText(/^Fallback image description/)).toHaveValue('Old words');
  });
});

const collectionsPage = (items: object[]) =>
  ok(items, 200, {
    page: 1,
    limit: 100,
    total: items.length,
    totalPages: 1,
    hasNext: false,
    hasPrev: false,
  });

function Pick({ initial }: { initial: Record<string, unknown> }) {
  const [value, setValue] = useState(initial);
  return (
    <ConfigEditor
      schema={z.object({
        collectionId: z.string().max(40),
        productIds: z.array(z.string()).max(8),
      })}
      value={value}
      onChange={setValue}
    />
  );
}

describe('ConfigEditor references (UX-52)', () => {
  it('lists switched-off collections and draft products without letting the page use them', async () => {
    const collection = (id: string, name: string, isActive: boolean) => ({
      id,
      name,
      slug: id,
      type: 'MANUAL',
      isActive,
      startsAt: null,
      endsAt: null,
    });
    server.use(
      http.get(
        `${API}/admin/catalog/collections`,
        guarded(() =>
          collectionsPage([
            collection('col_on', 'Festive edit', true),
            collection('col_off', 'Monsoon edit', false),
            collection('col_old', 'Summer edit', false),
          ]),
        ),
      ),
      http.get(
        `${API}/admin/catalog/products`,
        guarded(() =>
          collectionsPage([
            { id: 'prd_draft', name: 'Kavya Bench', sku: 'KB-1', publication: 'DRAFT' },
          ]),
        ),
      ),
    );
    signInAs(account({ role: 'SUPER_ADMIN' }));
    renderWithProviders(
      <AuthGate>
        <Pick initial={{ collectionId: 'col_off', productIds: [] }} />
      </AuthGate>,
    );

    const select = await screen.findByRole('combobox', { name: 'Collection' });
    const stored = await within(select).findByRole('option', {
      name: 'Monsoon edit (switched off)',
    });
    expect(stored).toBeEnabled();
    expect(select).toHaveValue('col_off');
    expect(
      within(select).getByRole('option', { name: 'Summer edit (switched off)' }),
    ).toBeDisabled();
    expect(within(select).getByRole('option', { name: 'Festive edit' })).toBeEnabled();
    expect(select).toHaveAccessibleDescription(
      "This collection is switched off: the page can't be published with it. Choose another, or switch it on first.",
    );

    await userEvent.type(screen.getByLabelText('Find a product by name or SKU'), 'kav');
    expect(
      await screen.findByRole('button', { name: 'Add Kavya Bench' }, { timeout: 3000 }),
    ).toBeDisabled();
  });
});

function Lists() {
  const [value, setValue] = useState<Record<string, unknown>>({
    categoryIds: ['cat_1', 'cat_2'],
    slides: [{ headline: 'Diwali' }, { headline: 'Winter' }],
  });
  return (
    <>
      <ConfigEditor
        schema={z.object({
          categoryIds: z.array(z.string()).max(6),
          slides: z.array(z.object({ headline: z.string().max(80) })).max(4),
        })}
        value={value}
        onChange={setValue}
      />
      <output aria-label="Config">{JSON.stringify(value)}</output>
    </>
  );
}

describe('ConfigEditor reorder buttons (UX-55)', () => {
  it('names every Move button after its item', async () => {
    signInAs(account({ role: 'SUPER_ADMIN' }));
    renderWithProviders(
      <AuthGate>
        <Lists />
      </AuthGate>,
    );
    const user = userEvent.setup();

    const categories = await screen.findByRole('group', { name: /^Categories/ });
    await user.click(await within(categories).findByRole('button', { name: 'Move Sofas down' }));
    expect(
      within(categories).getByRole('button', { name: 'Move Sofas › Recliners up' }),
    ).toBeDisabled();
    const slides = screen.getByRole('group', { name: /^Slides/ });
    await user.click(within(slides).getByRole('button', { name: 'Move slide 2 up' }));
    expect(within(slides).queryByRole('button', { name: 'Move up' })).toBeNull();

    expect(screen.getByLabelText('Config')).toHaveTextContent(
      '{"categoryIds":["cat_2","cat_1"],"slides":[{"headline":"Winter"},{"headline":"Diwali"}]}',
    );
  });
});
