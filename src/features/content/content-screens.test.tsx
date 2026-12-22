import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import type { BlockType } from '@shared/enums';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, callsTo, errorBody, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import { AnnouncementsScreen } from './announcements-screen';
import { BannersScreen } from './banners-screen';
import { FaqsScreen } from './faqs-screen';
import { HelpCentreScreen } from './help-centre-screen';
import { NavigationScreen } from './navigation-screen';
import type { CmsPage } from './api';
import { BlockDialog } from './dialogs/block-dialog';
import { PageEditorScreen } from './page-editor-screen';
import { PagesScreen } from './pages-screen';
import { StoresScreen, TestimonialsScreen } from './people-and-places-screens';
import { SiteSettingsScreen } from './site-settings-screen';

type Role = 'SUPER_ADMIN' | 'CONTENT_MANAGER' | 'ORDER_MANAGER';
const V1 = '/api/v1/admin';

const meta = (n: number) => ({
  page: 1,
  limit: 25,
  total: n,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
});

function render(ui: React.ReactElement, role: Role, path = '/', search = '') {
  signInAs(account({ role }));
  navigation.reset(path, search);
  return renderWithProviders(<AuthGate>{ui}</AuthGate>);
}

const page = (over: Record<string, unknown> = {}) => ({
  id: 'pg_1',
  slug: 'summer-sale',
  title: 'Summer sale',
  type: 'LANDING',
  status: 'DRAFT',
  isSystem: false,
  noIndex: false,
  publishedAt: null,
  scheduledAt: null,
  expiresAt: null,
  updatedAt: '2026-01-01T00:00:00.000Z',
  template: null,
  excerpt: null,
  heroMediaId: null,
  ogMediaId: null,
  seoTitle: null,
  seoDescription: null,
  seoKeywords: null,
  canonicalUrl: null,
  viewCount: 0,
  version: 3,
  blocks: [] as unknown[],
  ...over,
});

const spacer = {
  id: 'b_1',
  type: 'SPACER',
  position: 0,
  isActive: true,
  deviceVisibility: 'ALL',
  config: { heightPx: 64, showDivider: false },
  rawConfig: null,
  startsAt: null,
  endsAt: null,
  anchorId: null,
  cssClass: null,
};

const blockTypes = [
  {
    type: 'SPACER',
    label: 'Spacer',
    description: 'Vertical breathing room.',
    category: 'LAYOUT',
    maxPerPage: null,
    defaultConfig: { heightPx: 48, showDivider: false },
    mediaFields: [],
    referenceFields: {},
  },
  {
    type: 'HERO_SLIDER',
    label: 'Hero slider',
    description: 'Full-width rotating slides.',
    category: 'HERO',
    maxPerPage: 1,
    defaultConfig: { slides: [], autoplayMs: 6000, showDots: true },
    mediaFields: [],
    referenceFields: {},
  },
];

describe('PagesScreen', () => {
  it('creates a draft page and opens it in the editor', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/pages`,
        guarded(() => ok([page({ isSystem: true, slug: 'home', title: 'Home' })], 200, meta(1))),
      ),
      http.post(
        `${API}/admin/cms/pages`,
        guarded(() => ok(page({ id: 'pg_new' }), 201), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    render(<PagesScreen />, 'CONTENT_MANAGER', '/content/pages');

    const table = await screen.findByRole('table', { name: 'Pages' });
    await user.click(within(table).getByRole('button', { name: 'Actions for Home' }));
    expect(await screen.findByRole('menuitem', { name: 'Duplicate…' })).toBeInTheDocument();
    // A system page cannot be deleted, so the action is not offered.
    expect(screen.queryByRole('menuitem', { name: 'Delete…' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'New page' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Title/), 'Summer sale');
    await user.type(within(dialog).getByLabelText(/URL slug/), 'Summer-Sale');
    await user.click(within(dialog).getByRole('button', { name: 'Create page' }));

    await waitFor(() => expect(callsTo(`${V1}/cms/pages`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/cms/pages`, 'POST')[0]!.body).toEqual({
      title: 'Summer sale',
      slug: 'summer-sale',
      type: 'STANDARD',
    });
    await waitFor(() =>
      expect(navigation.push).toHaveBeenCalledWith('/content/pages/edit?id=pg_new'),
    );
  });

  it('explains the missing permission to roles without CMS access', async () => {
    render(<PagesScreen />, 'ORDER_MANAGER', '/content/pages');
    expect(await screen.findByText("You don't have access to pages")).toBeInTheDocument();
    expect(callsTo(`${V1}/cms/pages`, 'GET')).toHaveLength(0);
  });

  it('shows a slug another page uses under the URL slug, in its words, keeping what was typed', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/pages`,
        guarded(() => ok([], 200, meta(0))),
      ),
      http.post(
        `${API}/admin/cms/pages`,
        guarded(
          () =>
            errorBody(409, 'SLUG_TAKEN', 'Slug "summer-sale" is already used by another page', {
              slug: 'summer-sale',
              field: 'slug',
            }),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<PagesScreen />, 'CONTENT_MANAGER', '/content/pages');

    await user.click(await screen.findByRole('button', { name: 'New page' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Title/), 'Summer sale');
    const slug = within(dialog).getByLabelText(/URL slug/);
    // The limit is the schema's (src/config/limits), never typed into the admin.
    expect(slug).toHaveAttribute('maxLength', '140');
    await user.type(slug, 'summer-sale');
    await user.click(within(dialog).getByRole('button', { name: 'Create page' }));

    expect(
      await within(dialog).findByText('Another page already uses this slug. Choose another one.'),
    ).toBeVisible();
    expect(slug).toHaveAttribute('aria-invalid', 'true');
    expect(slug).toHaveFocus();
    expect(slug).toHaveValue('summer-sale');
    expect(within(dialog).getByLabelText(/Title/)).toHaveValue('Summer sale');
    // Under its field, not at the top of the form.
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });
});

describe('PageEditorScreen', () => {
  it('counts what each block holds in words: "6 categories", "1 slide", "3 questions"', async () => {
    const block = (id: string, type: string, config: Record<string, unknown>) => ({
      ...spacer,
      id,
      type,
      config,
    });
    server.use(
      http.get(
        `${API}/admin/cms/pages/pg_1`,
        guarded(() =>
          ok(
            page({
              blocks: [
                block('b_1', 'HERO_SLIDER', { slides: [{ headline: 'Diwali' }] }),
                block('b_2', 'SPACER', { categoryIds: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'] }),
                block('b_3', 'SPACER', { faqIds: ['f1', 'f2', 'f3'] }),
              ],
            }),
          ),
        ),
      ),
      http.get(
        `${API}/admin/cms/block-types`,
        guarded(() => ok(blockTypes)),
      ),
    );
    render(<PageEditorScreen />, 'CONTENT_MANAGER', '/content/pages/edit', 'id=pg_1');
    expect(await screen.findByText('1 slide')).toBeInTheDocument();
    expect(screen.getByText('6 categories')).toBeInTheDocument();
    expect(screen.getByText('3 questions')).toBeInTheDocument();
  });

  it('has a real tablist and names every reorder button after its block (UX-55)', async () => {
    const block = (id: string, type: string, position: number) => ({
      ...spacer,
      id,
      type,
      position,
    });
    server.use(
      http.get(
        `${API}/admin/cms/pages/pg_1`,
        guarded(() =>
          ok(
            page({
              blocks: [
                block('b_1', 'HERO_SLIDER', 0),
                block('b_2', 'SPACER', 1),
                block('b_3', 'SPACER', 2),
              ],
            }),
          ),
        ),
      ),
      http.get(
        `${API}/admin/cms/block-types`,
        guarded(() => ok(blockTypes)),
      ),
      http.get(
        `${API}/admin/cms/pages/pg_1/revisions`,
        guarded(() => ok([])),
      ),
    );
    const user = userEvent.setup();
    const { container } = render(
      <PageEditorScreen />,
      'CONTENT_MANAGER',
      '/content/pages/edit',
      'id=pg_1',
    );

    const list = await screen.findByRole('list', { name: 'Page blocks' });
    expect(within(list).getByRole('button', { name: 'Move Hero slider down' })).toBeEnabled();
    expect(within(list).getByRole('button', { name: 'Move Spacer 1 up' })).toBeEnabled();
    expect(within(list).getByRole('button', { name: 'Move Spacer 2 down' })).toBeDisabled();
    expect(within(list).queryByRole('button', { name: 'Move up' })).toBeNull();

    const tabs = screen.getByRole('tablist', { name: 'Page editor' });
    const blocks = within(tabs).getByRole('tab', { name: 'Blocks' });
    const panel = screen.getByRole('tabpanel', { name: 'Blocks' });
    expect(blocks).toHaveAttribute('aria-controls', panel.id);
    expect(panel).toContainElement(list);
    expect(within(tabs).getByRole('tab', { name: 'History' })).toHaveAttribute('tabindex', '-1');

    blocks.focus();
    await user.keyboard('{ArrowRight}');
    expect(within(tabs).getByRole('tab', { name: 'Settings & SEO' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(within(tabs).getByRole('tab', { name: 'History' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(navigation.replace).toHaveBeenLastCalledWith('/content/pages/edit?id=pg_1&tab=history', {
      scroll: false,
    });
    await expectNoA11yViolations(container);
  });

  it('says when a page shows on the storefront, and what Publish will really do', async () => {
    const ended = page({
      status: 'SCHEDULED',
      scheduledAt: '2020-11-01T04:30:00.000Z',
      publishedAt: '2020-11-01T04:30:00.000Z',
      expiresAt: '2020-11-05T18:29:59.000Z',
    });
    server.use(
      http.get(
        `${API}/admin/cms/pages/pg_1`,
        guarded(() => ok(ended)),
      ),
      http.get(
        `${API}/admin/cms/block-types`,
        guarded(() => ok(blockTypes)),
      ),
    );
    const user = userEvent.setup();
    render(<PageEditorScreen />, 'CONTENT_MANAGER', '/content/pages/edit', 'id=pg_1');

    expect(await screen.findByText('Ended 05 Nov 2020')).toBeInTheDocument();
    expect(screen.queryByText(/^Publishes/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(confirm).toHaveTextContent(
      '/summer-sale stays off the storefront: its end date, 05 Nov 2020, has passed and publishing keeps it. To show it again, use Schedule with a new end date.',
    );
    expect(confirm).not.toHaveTextContent('goes live');
  });

  it('keeps a refused settings save in the conflict dialog instead of dropping the edit', async () => {
    let current = page({ seoKeywords: null, version: 3 });
    server.use(
      http.get(
        `${API}/admin/cms/pages/pg_1`,
        guarded(() => ok(current)),
      ),
      http.get(
        `${API}/admin/cms/block-types`,
        guarded(() => ok(blockTypes)),
      ),
      http.patch(
        `${API}/admin/cms/pages/pg_1`,
        guarded(
          () => {
            // Someone else saved first.
            current = page({ seoKeywords: 'sofas, teak', version: 4 });
            return errorBody(409, 'STALE_RESOURCE', 'Page was modified by someone else');
          },
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<PageEditorScreen />, 'CONTENT_MANAGER', '/content/pages/edit', 'id=pg_1&tab=settings');

    await user.type(await screen.findByLabelText('Keywords'), 'beds');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const dialog = await screen.findByRole('dialog', { name: 'Someone else changed this record' });
    expect(screen.getByLabelText('Keywords')).toHaveValue('beds');
    await user.click(within(dialog).getByRole('button', { name: 'Compare' }));
    const row = await within(dialog).findByRole('row', { name: /Keywords/ });
    expect(row).toHaveTextContent('beds');
    expect(row).toHaveTextContent('sofas, teak');

    await user.click(within(dialog).getByRole('button', { name: 'Reload latest' }));
    await waitFor(() => expect(screen.getByLabelText('Keywords')).toHaveValue('sofas, teak'));
  });

  it('lists the server blockers when publishing is refused', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/pages/pg_1`,
        guarded(() => ok(page())),
      ),
      http.get(
        `${API}/admin/cms/block-types`,
        guarded(() => ok(blockTypes)),
      ),
      http.post(
        `${API}/admin/cms/pages/pg_1/publish`,
        guarded(
          () =>
            errorBody(422, 'PAGE_NOT_PUBLISHABLE', 'Not publishable', {
              blockers: [{ code: 'NO_BLOCKS' }],
            }),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<PageEditorScreen />, 'CONTENT_MANAGER', '/content/pages/edit', 'id=pg_1');

    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Publish now' }));

    expect(await screen.findByText('The page cannot be published yet')).toBeInTheDocument();
    expect(screen.getByText('The page has no active blocks.')).toBeInTheDocument();
  });

  it('says what each blocker found, in words, never "[object Object]"', async () => {
    const hero = { ...spacer, id: 'b_hero', type: 'HERO_SLIDER', position: 0, config: {} };
    server.use(
      http.get(
        `${API}/admin/cms/pages/pg_1`,
        guarded(() => ok(page({ blocks: [{ ...spacer, position: 1 }, hero] }))),
      ),
      http.get(
        `${API}/admin/cms/block-types`,
        guarded(() => ok(blockTypes)),
      ),
      http.post(
        `${API}/admin/cms/pages/pg_1/publish`,
        guarded(
          () =>
            // The backend's shapes: page.service publishBlockers, blockValidator.
            errorBody(422, 'PAGE_NOT_PUBLISHABLE', 'Not publishable', {
              blockers: [
                {
                  code: 'BLOCK_INCOMPLETE',
                  blockId: 'b_hero',
                  blockType: 'HERO_SLIDER',
                  detail: {
                    type: 'HERO_SLIDER',
                    issues: [
                      { path: 'slides.0.mediaId', message: 'Required' },
                      {
                        path: 'slides.0.headline',
                        message: 'String must contain at least 1 character(s)',
                      },
                    ],
                  },
                },
                {
                  code: 'BLOCK_REFERENCE_MISSING',
                  detail: {
                    missing: [
                      { kind: 'collectionIds', blockType: 'FEATURED_COLLECTION', ids: ['col_4'] },
                    ],
                  },
                },
              ],
            }),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<PageEditorScreen />, 'CONTENT_MANAGER', '/content/pages/edit', 'id=pg_1');

    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Publish now' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Hero slider (block 1): A block is not complete enough to show customers.',
    );
    expect(within(alert).getByText('Slide 1 image: missing')).toBeInTheDocument();
    expect(within(alert).getByText('Slide 1 headline: missing')).toBeInTheDocument();
    expect(
      within(alert).getByText('Featured collection: 1 collection switched off or deleted (col_4)'),
    ).toBeInTheDocument();
    expect(alert).not.toHaveTextContent('[object Object]');
  });

  it('adds a block from the registry form and shows the saved page', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/pages/pg_1`,
        guarded(() => ok(page())),
      ),
      http.get(
        `${API}/admin/cms/block-types`,
        guarded(() => ok(blockTypes)),
      ),
      http.post(
        `${API}/admin/cms/pages/pg_1/blocks`,
        guarded(() => ok(page({ blocks: [spacer] }), 201), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    const { container } = render(
      <PageEditorScreen />,
      'CONTENT_MANAGER',
      '/content/pages/edit',
      'id=pg_1',
    );

    expect(await screen.findByText('No blocks yet')).toBeInTheDocument();
    await expectNoA11yViolations(container);
    await user.click(screen.getByRole('button', { name: 'Add block' }));
    const picker = await screen.findByRole('dialog', { name: 'Add a block' });
    await user.click(within(picker).getByRole('button', { name: /Spacer/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Add spacer' });
    // A11: the storefront recipe's advice for the block, in a line or two.
    expect(
      within(dialog).getByText(
        'The storefront spaces blocks itself. Use a spacer only between two blocks with the same background.',
      ),
    ).toBeInTheDocument();
    const height = within(dialog).getByLabelText('Height (px)');
    await user.clear(height);
    await user.type(height, '64');
    await user.click(within(dialog).getByRole('button', { name: 'Add block' }));

    await waitFor(() => expect(callsTo(`${V1}/cms/pages/pg_1/blocks`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/cms/pages/pg_1/blocks`, 'POST')[0]!.body).toEqual({
      type: 'SPACER',
      config: { heightPx: 64, showDivider: false },
      isActive: true,
      deviceVisibility: 'ALL',
      startsAt: null,
      endsAt: null,
      anchorId: null,
      cssClass: null,
    });
    const list = await screen.findByRole('list', { name: 'Page blocks' });
    expect(within(list).getByText('Spacer')).toBeInTheDocument();
  });

  it('refuses an invalid block before calling the API', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/pages/pg_1`,
        guarded(() => ok(page({ blocks: [spacer] }))),
      ),
      http.get(
        `${API}/admin/cms/block-types`,
        guarded(() => ok(blockTypes)),
      ),
    );
    const user = userEvent.setup();
    render(<PageEditorScreen />, 'CONTENT_MANAGER', '/content/pages/edit', 'id=pg_1');

    const list = await screen.findByRole('list', { name: 'Page blocks' });
    await user.click(await within(list).findByRole('button', { name: 'Actions for Spacer' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit spacer' });
    const height = within(dialog).getByLabelText('Height (px)');
    await user.clear(height);
    await user.type(height, '999');
    await user.click(within(dialog).getByRole('button', { name: 'Save block' }));

    expect(await within(dialog).findByText(/Height \(px\):/)).toBeInTheDocument();
    expect(callsTo(`${V1}/cms/pages/pg_1/blocks/b_1`, 'PATCH')).toHaveLength(0);
  });

  it('saves page settings with the version it was loaded at', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/pages/pg_1`,
        guarded(() => ok(page())),
      ),
      http.patch(
        `${API}/admin/cms/pages/pg_1`,
        guarded(() => ok(page({ title: 'Monsoon sale', version: 4 })), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    render(<PageEditorScreen />, 'CONTENT_MANAGER', '/content/pages/edit', 'id=pg_1&tab=settings');

    const title = await screen.findByLabelText(/^Title/);
    await user.clear(title);
    await user.type(title, 'Monsoon sale');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(callsTo(`${V1}/cms/pages/pg_1`, 'PATCH')).toHaveLength(1));
    expect(callsTo(`${V1}/cms/pages/pg_1`, 'PATCH')[0]!.body).toMatchObject({
      title: 'Monsoon sale',
      slug: 'summer-sale',
      version: 3,
    });
    expect(await screen.findByRole('heading', { name: 'Monsoon sale' })).toBeInTheDocument();
  });
});

describe('BlockDialog guidance (A11)', () => {
  const open = (type: BlockType) =>
    render(
      <BlockDialog
        page={page() as unknown as CmsPage}
        block={null}
        type={type}
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
      'CONTENT_MANAGER',
      '/content/pages/edit',
      'id=pg_1',
    );

  it('says how many items a block wants and the icon rule', async () => {
    open('USP_STRIP');
    const dialog = await screen.findByRole('dialog', { name: 'Add usp strip' });
    expect(
      within(dialog).getByText(
        'Four items fill one row at every width. Give every item an icon, or none: icons show only when all of them have one.',
      ),
    ).toBeInTheDocument();
  });

  it('says when to use the dark band', async () => {
    open('IMAGE_WITH_TEXT');
    const dialog = await screen.findByRole('dialog', { name: 'Add image with text' });
    expect(
      within(dialog).getByText(/type band-dark under Advanced › Style classes/),
    ).toBeInTheDocument();
  });
});
describe('FaqsScreen', () => {
  const faq = (id: string, question: string, position: number) => ({
    id,
    faqCategoryId: 'fc_1',
    question,
    answer: 'An answer.',
    visibility: 'GLOBAL',
    position,
    isActive: true,
    targetProductIdsJson: null,
    targetCategoryIdsJson: null,
    helpfulYes: 0,
    helpfulNo: 0,
    version: 1,
  });

  it('keeps its heading when the questions cannot be read', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/faqs`,
        guarded(() => errorBody(503, 'SERVICE_UNAVAILABLE', 'Service unavailable')),
      ),
      http.get(
        `${API}/admin/cms/faq-categories`,
        guarded(() => ok([])),
      ),
    );
    render(<FaqsScreen />, 'CONTENT_MANAGER', '/content/faqs');
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again');
    expect(screen.getByRole('heading', { level: 1, name: 'FAQs' })).toBeVisible();
  });

  it('reorders questions and saves every position in one request', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/faqs`,
        guarded(() => ok([faq('f1', 'Do you deliver?', 0), faq('f2', 'Is there a warranty?', 1)])),
      ),
      http.get(
        `${API}/admin/cms/faq-categories`,
        guarded(() =>
          ok([
            {
              id: 'fc_1',
              name: 'Delivery',
              slug: 'delivery',
              description: null,
              iconMediaId: null,
              position: 0,
              isActive: true,
              version: 1,
            },
          ]),
        ),
      ),
      http.post(
        `${API}/admin/cms/faqs/reorder`,
        guarded(() => ok(null), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    render(<FaqsScreen />, 'CONTENT_MANAGER', '/content/faqs');

    const list = await screen.findByRole('list', { name: 'Questions' });
    await user.click(within(list).getByRole('button', { name: 'Move Do you deliver? down' }));
    expect(screen.getByText('Order changed — not saved yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save order' }));

    await waitFor(() => expect(callsTo(`${V1}/cms/faqs/reorder`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/cms/faqs/reorder`, 'POST')[0]!.body).toEqual({
      order: [
        { id: 'f2', position: 0 },
        { id: 'f1', position: 1 },
      ],
    });
  });

  it('finds a question in the loaded list, and moves one to the top in one step (UX-60)', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/faqs`,
        guarded(() =>
          ok([
            faq('f1', 'Do you deliver?', 0),
            faq('f2', 'Is there a warranty?', 1),
            faq('f3', 'Can I pay later?', 2),
            faq('f4', 'Do you assemble?', 3),
            faq('f5', 'Can I return it?', 4),
          ]),
        ),
      ),
      http.get(
        `${API}/admin/cms/faq-categories`,
        guarded(() => ok([])),
      ),
      http.post(
        `${API}/admin/cms/faqs/reorder`,
        guarded(() => ok(null), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    render(<FaqsScreen />, 'CONTENT_MANAGER', '/content/faqs');

    const list = await screen.findByRole('list', { name: 'Questions' });
    await user.type(screen.getByLabelText('Find a question'), 'warranty');
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).queryByRole('button', { name: /^Move / })).toBeNull();
    expect(screen.getByText('Clear the search to change the order.')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Find a question'));
    await user.click(
      within(list).getByRole('button', { name: 'Move Can I return it? to the top' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save order' }));
    await waitFor(() => expect(callsTo(`${V1}/cms/faqs/reorder`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/cms/faqs/reorder`, 'POST')[0]!.body).toEqual({
      order: ['f5', 'f1', 'f2', 'f3', 'f4'].map((id, position) => ({ id, position })),
    });
  });
});

describe('HelpCentreScreen', () => {
  const category = {
    id: 'hc_1',
    name: 'Orders',
    slug: 'orders',
    description: null,
    iconMediaId: null,
    parentId: null,
    position: 0,
    isActive: true,
    depth: 0,
    version: 1,
    children: [],
  };
  const article = {
    id: 'ha_1',
    helpCategoryId: 'hc_1',
    slug: 'track-order',
    title: 'Track your order',
    excerpt: null,
    bodyMarkdown: '# Tracking',
    status: 'PUBLISHED',
    position: 0,
    viewCount: 12,
    helpfulYes: 0,
    helpfulNo: 0,
    relatedArticleIdsJson: null,
    seoTitle: null,
    seoDescription: null,
    publishedAt: null,
    version: 2,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  it('opens the article named in the address and shows a refused category delete', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/help/categories`,
        guarded(() => ok([category])),
      ),
      http.get(
        `${API}/admin/cms/help/articles`,
        guarded(() => ok([article])),
      ),
      http.delete(
        `${API}/admin/cms/help/categories/hc_1`,
        guarded(
          () =>
            errorBody(409, 'HELP_CATEGORY_HAS_ARTICLES', 'Move or delete the articles first', {
              articles: 1,
            }),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<HelpCentreScreen />, 'CONTENT_MANAGER', '/content/help-centre', 'article=ha_1');

    const dialog = await screen.findByRole('dialog', { name: 'Edit "Track your order"' });
    expect(within(dialog).getByLabelText(/Article/)).toHaveValue('# Tracking');
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith('/content/help-centre', expect.anything()),
    );

    const nav = screen.getByRole('navigation', { name: 'Help categories' });
    await user.click(within(nav).getByRole('button', { name: 'Actions for Orders' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete…' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Delete category' }));
    expect(
      await within(confirm).findByText(/Move or delete the articles first/),
    ).toBeInTheDocument();
  });

  it('groups large view counts the Indian way', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/help/categories`,
        guarded(() => ok([category])),
      ),
      http.get(
        `${API}/admin/cms/help/articles`,
        guarded(() => ok([{ ...article, viewCount: 19455 }])),
      ),
    );
    render(<HelpCentreScreen />, 'CONTENT_MANAGER', '/content/help-centre');
    expect(await screen.findByText('19,455 views')).toBeInTheDocument();
  });

  it("counts and lists a category's sub-category articles too (UX-60)", async () => {
    const returns = {
      ...category,
      id: 'hc_2',
      name: 'Returns',
      slug: 'returns',
      parentId: 'hc_1',
      depth: 1,
    };
    server.use(
      http.get(
        `${API}/admin/cms/help/categories`,
        guarded(() => ok([{ ...category, children: [returns] }])),
      ),
      http.get(
        `${API}/admin/cms/help/articles`,
        guarded(() =>
          ok([
            article,
            { ...article, id: 'ha_2', helpCategoryId: 'hc_2', slug: 'return', title: 'Return it' },
          ]),
        ),
      ),
    );
    const user = userEvent.setup();
    render(<HelpCentreScreen />, 'CONTENT_MANAGER', '/content/help-centre');

    const nav = await screen.findByRole('navigation', { name: 'Help categories' });
    const orders = within(nav).getByRole('button', { name: /^Orders/ });
    expect(orders).toHaveTextContent(/Orders\s*2$/);
    await user.click(orders);
    const list = screen.getByRole('list', { name: 'Articles' });
    expect(within(list).getByText('Track your order')).toBeInTheDocument();
    const child = within(list).getByText('Return it').closest('li')!;
    expect(within(child).getByText('Returns')).toBeInTheDocument();
    // The server refuses to delete a category with sub-categories first: the warning says so.
    await user.click(within(nav).getByRole('button', { name: 'Actions for Orders' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete…' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'It still has 1 sub-category: the server refuses until they are moved or deleted.',
    );
  });
});

describe('NavigationScreen', () => {
  const item = (over: Record<string, unknown>) => ({
    menuId: 'm1',
    parentId: null,
    type: 'URL',
    position: 0,
    isActive: true,
    isHighlighted: false,
    badgeText: null,
    badgeColor: null,
    url: '/x',
    categoryId: null,
    collectionId: null,
    leadFormKey: null,
    iconMediaId: null,
    menuColumn: null,
    openInNewTab: false,
    ...over,
  });

  it('adds a link item and reports a refused delete of an item with sub-items', async () => {
    server.use(
      http.get(
        `${API}/admin/navigation`,
        guarded(() => ok([{ id: 'm1', key: 'HEADER', name: 'Header', isActive: true }])),
      ),
      http.get(
        `${API}/admin/navigation/HEADER`,
        guarded(() =>
          ok({
            id: 'm1',
            key: 'HEADER',
            name: 'Header',
            isActive: true,
            items: [
              item({ id: 'i1', label: 'Shop', url: '/shop' }),
              item({ id: 'i2', label: 'Sofas', parentId: 'i1', url: '/sofas' }),
            ],
          }),
        ),
      ),
      http.post(
        `${API}/admin/navigation/HEADER/items`,
        guarded(() => ok(item({ id: 'i3', label: 'Sale', url: '/sale' }), 201), { csrf: true }),
      ),
      http.delete(
        `${API}/admin/navigation/items/i1`,
        guarded(
          () => errorBody(409, 'NAVIGATION_HAS_CHILDREN', 'Move or delete the sub-items first'),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<NavigationScreen />, 'CONTENT_MANAGER', '/content/navigation');

    const top = await screen.findByRole('list', { name: 'Header items' });
    expect(within(top).getByRole('list', { name: 'Inside Shop' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add item' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Label/), 'Sale');
    await user.selectOptions(within(dialog).getByLabelText('Opens'), 'URL');
    await user.type(within(dialog).getByLabelText(/^Link/), '/sale');
    await user.click(within(dialog).getByRole('button', { name: 'Add item' }));
    await waitFor(() => expect(callsTo(`${V1}/navigation/HEADER/items`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/navigation/HEADER/items`, 'POST')[0]!.body).toMatchObject({
      label: 'Sale',
      type: 'URL',
      url: '/sale',
      parentId: null,
    });
    expect(callsTo(`${V1}/navigation/HEADER/items`, 'POST')[0]!.body).not.toHaveProperty(
      'categoryId',
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(within(top).getAllByRole('button', { name: 'Actions for Shop' })[0]!);
    await user.click(await screen.findByRole('menuitem', { name: 'Delete…' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText(/It has 1 sub-items/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Remove item' }));
    expect(
      await within(confirm).findByText(/Move or delete the sub-items first/),
    ).toBeInTheDocument();
  });

  it('opens on the header menu and lists the menus in the storefront order (UX-61)', async () => {
    const menu = (key: string, name: string) => ({ id: key, key, name, isActive: true });
    server.use(
      http.get(
        `${API}/admin/navigation`,
        // The API sorts by key: a footer menu comes first.
        guarded(() =>
          ok([
            menu('FOOTER_PRIMARY', 'Footer — Customer care'),
            menu('MAIN', 'Main navigation'),
            menu('TOP_BAR', 'Top bar'),
          ]),
        ),
      ),
      http.get(
        `${API}/admin/navigation/MAIN`,
        guarded(() => ok({ ...menu('MAIN', 'Main navigation'), items: [] })),
      ),
    );
    render(<NavigationScreen />, 'CONTENT_MANAGER', '/content/navigation');

    const choice = await screen.findByRole('combobox', { name: 'Menu' });
    expect(choice).toHaveValue('MAIN');
    expect(
      within(choice)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Main navigation', 'Footer — Customer care', 'Top bar']);
    await waitFor(() => expect(callsTo(`${V1}/navigation/MAIN`, 'GET')).toHaveLength(1));
    expect(callsTo(`${V1}/navigation/FOOTER_PRIMARY`, 'GET')).toHaveLength(0);
  });

  it('saves a tel: link and never opens it in a new tab', async () => {
    server.use(
      http.get(
        `${API}/admin/navigation`,
        guarded(() => ok([{ id: 'm1', key: 'FOOTER', name: 'Footer', isActive: true }])),
      ),
      http.get(
        `${API}/admin/navigation/FOOTER`,
        guarded(() => ok({ id: 'm1', key: 'FOOTER', name: 'Footer', isActive: true, items: [] })),
      ),
      http.post(
        `${API}/admin/navigation/FOOTER/items`,
        guarded(() => ok(item({ id: 'i9', label: 'Call us', url: 'tel:+919845011223' }), 201), {
          csrf: true,
        }),
      ),
    );
    const user = userEvent.setup();
    render(<NavigationScreen />, 'CONTENT_MANAGER', '/content/navigation');

    expect(
      await screen.findByText(
        /Saved changes show on the storefront within seconds \(at most a few minutes\)\./,
      ),
    ).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Add item' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Label/), 'Call us');
    await user.selectOptions(within(dialog).getByLabelText('Opens'), 'URL');
    const link = within(dialog).getByLabelText(/^Link/);
    expect(link).toHaveAccessibleDescription(
      'A page on this site (/about-us), an https:// address, tel:+919845011223 or mailto:care@example.com',
    );
    const newTab = within(dialog).getByLabelText('Open in a new tab');
    await user.type(link, '/contact');
    await user.click(newTab);
    await user.clear(link);
    await user.type(link, 'tel:12');
    await user.click(within(dialog).getByRole('button', { name: 'Add item' }));
    expect(
      await within(dialog).findByText(
        'Use /path, an https:// address, tel:+91… or mailto:name@example.com',
      ),
    ).toBeInTheDocument();
    expect(newTab).toBeDisabled();

    await user.clear(link);
    await user.type(link, 'tel:+919845011223');
    await user.click(within(dialog).getByRole('button', { name: 'Add item' }));
    await waitFor(() => expect(callsTo(`${V1}/navigation/FOOTER/items`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/navigation/FOOTER/items`, 'POST')[0]!.body).toMatchObject({
      type: 'URL',
      url: 'tel:+919845011223',
      openInNewTab: false,
    });
  });
});

describe('AnnouncementsScreen', () => {
  const bar = (over: Record<string, unknown>) => ({
    message: 'Free delivery',
    linkUrl: null,
    linkLabel: null,
    backgroundHex: null,
    textHex: null,
    isDismissible: true,
    startsAt: null,
    endsAt: null,
    isActive: true,
    position: 0,
    deviceVisibility: 'ALL',
    version: 1,
    createdAt: '2026-10-01T00:00:00.000Z',
    ...over,
  });

  it('marks the bar the storefront shows on each device right now', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/announcements`,
        guarded(() =>
          ok([
            bar({ id: 'a1', message: 'Diwali sale' }),
            bar({
              id: 'a2',
              message: 'Download our app',
              deviceVisibility: 'MOBILE_ONLY',
              createdAt: '2026-11-01T00:00:00.000Z',
            }),
            bar({ id: 'a3', message: 'Old notice', isActive: false }),
          ]),
        ),
      ),
    );
    const user = userEvent.setup();
    render(<AnnouncementsScreen />, 'CONTENT_MANAGER', '/content/announcements');

    const list = await screen.findByRole('list', { name: 'Announcements' });
    const row = (text: string) => within(list).getByText(text).closest('li')!;
    expect(within(row('Diwali sale')).getByText('Showing now: desktop')).toBeInTheDocument();
    expect(within(row('Download our app')).getByText('Showing now: mobile')).toBeInTheDocument();
    expect(within(row('Old notice')).queryByText(/Showing now/)).toBeNull();
    // UX-59: each one's place in line, in the API's display order (the newest wins a tie).
    expect(within(row('Download our app')).getByText('1st in line')).toBeInTheDocument();
    expect(within(row('Diwali sale')).getByText('2nd in line')).toBeInTheDocument();
    expect(within(row('Old notice')).getByText('3rd in line')).toBeInTheDocument();
    expect(within(list).queryByText(/Order 0/)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'New announcement' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Order')).toHaveAccessibleDescription(
      'Lower numbers show first. With the same number, the newest shows first.',
    );
  });

  it('offers the shop’s colour pairs as presets, and any colour can still be typed (A11)', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/announcements`,
        guarded(() => ok([])),
      ),
      http.post(
        `${API}/admin/cms/announcements`,
        guarded(() => ok(bar({ id: 'a9' }), 201), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    render(<AnnouncementsScreen />, 'CONTENT_MANAGER', '/content/announcements');
    await user.click(await screen.findByRole('button', { name: 'New announcement' }));
    const dialog = await screen.findByRole('dialog', { name: 'New announcement' });

    // HOME_CMS_RECIPE §5: the storefront's five pairs, named as it names them.
    const presets = within(dialog).getByRole('group', { name: 'Colour presets' });
    expect(
      within(presets)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([
      'AaThe quiet defaultMost announcements',
      'AaA firm noticeHolidays, delivery changes',
      'AaThe workshop’s voiceStories, launches',
      'AaAn offer or a call to actSparingly',
      'AaA warm aside',
    ]);
    const firm = within(presets).getByRole('button', { name: /^A firm notice/ });
    await user.click(firm);
    expect(within(dialog).getByLabelText('Background colour')).toHaveValue('#1E1A16');
    expect(within(dialog).getByLabelText('Text colour')).toHaveValue('#FAF7F2');
    expect(firm).toHaveAttribute('aria-pressed', 'true');

    // Typing a colour of one's own still works; no preset claims it.
    const text = within(dialog).getByLabelText('Text colour');
    await user.clear(text);
    await user.type(text, '#FFFFFF');
    expect(firm).toHaveAttribute('aria-pressed', 'false');
    await user.click(within(presets).getByRole('button', { name: /^A firm notice/ }));
    await user.type(within(dialog).getByLabelText(/^Message/), 'Closed for Diwali');
    await user.click(within(dialog).getByRole('button', { name: 'Create announcement' }));

    await waitFor(() => expect(callsTo(`${V1}/cms/announcements`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/cms/announcements`, 'POST')[0]!.body).toMatchObject({
      message: 'Closed for Diwali',
      backgroundHex: '#1E1A16',
      textHex: '#FAF7F2',
    });
  });
});

describe('SiteSettingsScreen', () => {
  it('sends only the settings that changed, under their API keys', async () => {
    server.use(
      http.get(
        `${API}/admin/content/settings`,
        guarded(() =>
          ok({
            'site.contact_phone': '+91 11111 11111',
            'site.announcement_enabled': true,
            'site.usp_lines': ['Free delivery'],
          }),
        ),
      ),
      http.put(
        `${API}/admin/content/settings`,
        guarded(
          () =>
            ok({
              'site.contact_phone': '+91 22222 22222',
              'site.announcement_enabled': true,
            }),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<SiteSettingsScreen />, 'SUPER_ADMIN', '/content/site-settings');

    const phone = await screen.findByLabelText('Phone');
    // 33edfd3: an empty contact field takes it off the storefront.
    expect(screen.getByText('Leave it empty to remove it from the site.')).toBeInTheDocument();
    await user.clear(phone);
    await user.type(phone, '+91 22222 22222');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(callsTo(`${V1}/content/settings`, 'PUT')).toHaveLength(1));
    expect(callsTo(`${V1}/content/settings`, 'PUT')[0]!.body).toEqual({
      'site.contact_phone': '+91 22222 22222',
    });
  });

  /** The API as it stores the optional settings: `null` removes the key (backend 2fb2c74). */
  function serveOptional(initial: Record<string, unknown>) {
    let stored: Record<string, unknown> = { 'site.contact_phone': '+91 11111 11111', ...initial };
    server.use(
      http.get(
        `${API}/admin/content/settings`,
        guarded(() => ok(stored)),
      ),
      http.put(
        `${API}/admin/content/settings`,
        guarded(
          async (_a, request) => {
            const body = (await request.clone().json()) as Record<string, unknown>;
            stored = Object.fromEntries(
              Object.entries({ ...stored, ...body }).filter(([, value]) => value !== null),
            );
            return ok(stored);
          },
          { csrf: true },
        ),
      ),
    );
  }

  it('sets the assisted-order form and the typical delivery time, and empty removes them', async () => {
    serveOptional({ 'shipping.typical_eta_days': { min: 3, max: 6 } });
    const user = userEvent.setup();
    const { container } = render(<SiteSettingsScreen />, 'SUPER_ADMIN', '/content/site-settings');

    const form = await screen.findByLabelText('Assisted-order enquiry form');
    expect(form).toHaveValue('');
    expect(screen.getByLabelText('From (days)')).toHaveValue('3');
    expect(screen.getByLabelText('To (days)')).toHaveValue('6');
    expect(screen.getByRole('group', { name: 'Typical delivery time' })).toBeInTheDocument();
    await user.type(form, 'bulk-order');
    await user.clear(screen.getByLabelText('To (days)'));
    await user.type(screen.getByLabelText('To (days)'), '8');
    await expectNoA11yViolations(container);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(callsTo(`${V1}/content/settings`, 'PUT')).toHaveLength(1));
    expect(callsTo(`${V1}/content/settings`, 'PUT')[0]!.body).toEqual({
      'checkout.assisted_enquiry_form': 'bulk-order',
      'shipping.typical_eta_days': { min: 3, max: 8 },
    });

    await waitFor(() => expect(screen.getByLabelText('To (days)')).toHaveValue('8'));
    await user.clear(screen.getByLabelText('Assisted-order enquiry form'));
    await user.clear(screen.getByLabelText('From (days)'));
    await user.clear(screen.getByLabelText('To (days)'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(callsTo(`${V1}/content/settings`, 'PUT')).toHaveLength(2));
    expect(callsTo(`${V1}/content/settings`, 'PUT')[1]!.body).toEqual({
      'checkout.assisted_enquiry_form': null,
      'shipping.typical_eta_days': null,
    });
  });

  it.each([
    ['Bulk Order', '', '', 'Assisted-order enquiry form', 'Use lowercase words joined by dashes'],
    ['', '7', '3', 'To (days)', 'max must be at least min'],
    ['', '3', '', 'To (days)', 'Required'],
    ['', '0', '4', 'From (days)', 'Number must be greater than or equal to 1'],
  ])(
    'refuses %j / %j–%j in the shared schema’s words, before calling the API',
    async (formKey, from, to, field, message) => {
      serveOptional({});
      const user = userEvent.setup();
      render(<SiteSettingsScreen />, 'SUPER_ADMIN', '/content/site-settings');

      const key = await screen.findByLabelText('Assisted-order enquiry form');
      if (formKey) await user.type(key, formKey);
      if (from) await user.type(screen.getByLabelText('From (days)'), from);
      if (to) await user.type(screen.getByLabelText('To (days)'), to);
      await user.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() =>
        expect(screen.getByLabelText(field)).toHaveAccessibleDescription(
          expect.stringContaining(message),
        ),
      );
      expect(callsTo(`${V1}/content/settings`, 'PUT')).toHaveLength(0);
    },
  );

  it('shows an API refusal on the field that edits the key it names', async () => {
    server.use(
      http.get(
        `${API}/admin/content/settings`,
        guarded(() => ok({ 'site.contact_phone': '+91 11111 11111' })),
      ),
      http.put(
        `${API}/admin/content/settings`,
        guarded(
          () =>
            errorBody(422, 'VALIDATION_ERROR', 'Request validation failed', [
              {
                location: 'body',
                path: 'shipping.typical_eta_days.max',
                code: 'custom',
                message: 'max must be at least min',
              },
            ]),
          { csrf: true },
        ),
      ),
    );
    const user = userEvent.setup();
    render(<SiteSettingsScreen />, 'SUPER_ADMIN', '/content/site-settings');
    await user.type(await screen.findByLabelText('From (days)'), '2');
    await user.type(screen.getByLabelText('To (days)'), '5');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(screen.getByLabelText('To (days)')).toHaveAccessibleDescription(
        expect.stringContaining('Max must be at least min'),
      ),
    );
  });

  function serveLines(lines: string[], refuse = false) {
    server.use(
      http.get(
        `${API}/admin/content/settings`,
        guarded(() => ok({ 'site.contact_phone': '+91 11111 11111', 'site.usp_lines': lines })),
      ),
      http.put(
        `${API}/admin/content/settings`,
        guarded(
          async (_a, request) =>
            refuse
              ? errorBody(422, 'VALIDATION_ERROR', 'Validation failed', [
                  {
                    location: 'body',
                    path: ['site.usp_lines', 1],
                    message: 'String must contain at most 200 character(s)',
                  },
                ])
              : ok({
                  'site.contact_phone': '+91 11111 11111',
                  ...((await request.clone().json()) as Record<string, unknown>),
                }),
          { csrf: true },
        ),
      ),
    );
  }

  it('edits the selling-point lines as a list and saves them as one array', async () => {
    serveLines(['Free delivery', 'Made in Bengaluru', '10-year warranty']);
    const user = userEvent.setup();
    const { container } = render(<SiteSettingsScreen />, 'SUPER_ADMIN', '/content/site-settings');

    const list = await screen.findByRole('list', { name: 'Selling-point lines' });
    expect(within(list).getByLabelText('Line 1')).toHaveValue('Free delivery');
    await user.click(within(list).getByRole('button', { name: 'Remove line 2' }));
    await user.click(screen.getByRole('button', { name: 'Add line' }));
    await user.type(within(list).getByLabelText('Line 3'), '  Free assembly  ');
    await user.click(within(list).getByRole('button', { name: 'Move line 3 up' }));
    await user.click(within(list).getByRole('button', { name: 'Move line 1 down' }));
    await expectNoA11yViolations(container);
    await user.click(screen.getByRole('button', { name: 'Save lines' }));

    await waitFor(() => expect(callsTo(`${V1}/content/settings`, 'PUT')).toHaveLength(1));
    expect(callsTo(`${V1}/content/settings`, 'PUT')[0]!.body).toEqual({
      'site.usp_lines': ['Free assembly', 'Free delivery', '10-year warranty'],
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save lines' })).toBeDisabled());
  });

  it('refuses empty lines and keeps at least one, before calling the API', async () => {
    serveLines(['Free delivery']);
    const user = userEvent.setup();
    render(<SiteSettingsScreen />, 'SUPER_ADMIN', '/content/site-settings');

    const list = await screen.findByRole('list', { name: 'Selling-point lines' });
    expect(within(list).getByRole('button', { name: 'Remove line 1' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Add line' }));
    await user.type(within(list).getByLabelText('Line 2'), '   ');
    await user.click(screen.getByRole('button', { name: 'Save lines' }));

    expect(within(list).getByLabelText('Line 2')).toHaveAccessibleDescription(
      'Write this line or remove it.',
    );
    expect(callsTo(`${V1}/content/settings`, 'PUT')).toHaveLength(0);
  });

  it('shows the API refusal on the line it names', async () => {
    serveLines(['Free delivery'], true);
    const user = userEvent.setup();
    render(<SiteSettingsScreen />, 'SUPER_ADMIN', '/content/site-settings');

    await user.click(await screen.findByRole('button', { name: 'Add line' }));
    const list = screen.getByRole('list', { name: 'Selling-point lines' });
    await user.type(within(list).getByLabelText('Line 2'), 'Assembly included');
    await user.click(screen.getByRole('button', { name: 'Save lines' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Check the highlighted fields');
    expect(within(list).getByLabelText('Line 2')).toHaveAccessibleDescription(
      'String must contain at most 200 character(s)',
    );
  });
});

describe('BannersScreen', () => {
  const banner = {
    id: 'bn_1',
    name: 'Monsoon hero',
    placement: 'HOME_HERO',
    mediaId: null,
    mobileMediaId: null,
    altText: null,
    headline: 'Up to 40% off',
    subheadline: null,
    ctaLabel: null,
    ctaUrl: null,
    ctaStyle: null,
    backgroundHex: null,
    textHex: null,
    isActive: true,
    deviceVisibility: 'MOBILE_ONLY',
    position: 0,
    startsAt: null,
    endsAt: null,
    targetCategoryIdsJson: null,
    targetCollectionIdsJson: null,
    impressionCount: 200,
    clickCount: 10,
    version: 5,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  it('says a banner past its end has ended, not that it is on', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/banners`,
        guarded(() => ok([{ ...banner, endsAt: '2020-01-31T18:29:59.000Z' }], 200, meta(1))),
      ),
    );
    render(<BannersScreen />, 'CONTENT_MANAGER', '/content/banners');
    const table = await screen.findByRole('table', { name: 'Banners' });
    expect(within(table).getByText('Ended')).toBeInTheDocument();
    expect(within(table).queryByText('On')).not.toBeInTheDocument();
    // UX-59: no placement chosen, so no order column (positions repeat across placements).
    expect(within(table).queryByRole('columnheader', { name: 'Order' })).toBeNull();
  });

  it("shows each banner's place once one placement is chosen (UX-59)", async () => {
    server.use(
      http.get(
        `${API}/admin/cms/banners`,
        guarded(() => ok([banner, { ...banner, id: 'bn_2', name: 'Festive hero' }], 200, meta(2))),
      ),
    );
    render(<BannersScreen />, 'CONTENT_MANAGER', '/content/banners', 'placement=HOME_HERO');
    const table = await screen.findByRole('table', { name: 'Banners' });
    expect(within(table).getByRole('columnheader', { name: 'Order' })).toBeInTheDocument();
    const festive = within(table).getByText('Festive hero').closest('tr')!;
    expect(within(festive).getByText('2nd')).toBeInTheDocument();
  });

  it('edits a banner with its version and opens its statistics from the address', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/banners`,
        guarded(() => ok([banner], 200, meta(1))),
      ),
      http.patch(
        `${API}/admin/cms/banners/bn_1`,
        guarded(() => ok({ ...banner, isActive: false, version: 6 }), { csrf: true }),
      ),
      http.get(
        `${API}/admin/cms/banners/bn_1/stats`,
        guarded(() =>
          ok({
            id: 'bn_1',
            name: 'Monsoon hero',
            impressionCount: 200,
            clickCount: 10,
            clickThroughBp: 500,
            daily: [
              { entityType: 'BANNER_IMPRESSION', dayKey: '2026-01-02', viewCount: 120 },
              { entityType: 'BANNER_CLICK', dayKey: '2026-01-02', viewCount: 6 },
            ],
          }),
        ),
      ),
    );
    const user = userEvent.setup();
    render(<BannersScreen />, 'CONTENT_MANAGER', '/content/banners', 'id=bn_1');

    const stats = await screen.findByRole('dialog', { name: /Monsoon hero/ });
    expect(await within(stats).findByText('5%')).toBeInTheDocument();
    expect(within(stats).getByRole('row', { name: '2026-01-02 120 6' })).toBeInTheDocument();
    await user.click(within(stats).getByRole('button', { name: 'Close' }));

    const table = await screen.findByRole('table', { name: 'Banners' });
    expect(within(table).getByText('Phones only')).toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: 'Actions for Monsoon hero' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Monsoon hero' });
    expect(within(dialog).getByLabelText('Order')).toHaveAccessibleDescription(
      'Lower numbers show first. With the same number, the newest shows first.',
    );
    expect(within(dialog).getByLabelText('Button link')).toHaveAccessibleDescription(
      'A page on this site (/about-us), an https:// address, tel:+919845011223 or mailto:care@example.com',
    );
    await user.click(within(dialog).getByLabelText('On'));
    // A11: one click sets both colours to one of the shop's pairs.
    await user.click(
      within(within(dialog).getByRole('group', { name: 'Colour presets' })).getByRole('button', {
        name: /^The quiet default/,
      }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(callsTo(`${V1}/cms/banners/bn_1`, 'PATCH')).toHaveLength(1));
    expect(callsTo(`${V1}/cms/banners/bn_1`, 'PATCH')[0]!.body).toMatchObject({
      isActive: false,
      version: 5,
      deviceVisibility: 'MOBILE_ONLY',
      targetCategoryIds: null,
      backgroundHex: '#F2ECE3',
      textHex: '#1E1A16',
    });
  });
});

describe('TestimonialsScreen', () => {
  it('stores a star rating in basis points', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/testimonials`,
        guarded(() => ok([])),
      ),
      http.post(
        `${API}/admin/cms/testimonials`,
        guarded(() => ok({ id: 't1' }, 201), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    render(<TestimonialsScreen />, 'CONTENT_MANAGER', '/content/testimonials');

    await user.click(await screen.findByRole('button', { name: 'New testimonial' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Quote/), 'Lovely sofa.');
    await user.type(within(dialog).getByLabelText(/Customer name/), 'Asha');
    await user.type(within(dialog).getByLabelText(/Rating/), '4.5');
    await user.click(within(dialog).getByRole('button', { name: 'Create testimonial' }));

    await waitFor(() => expect(callsTo(`${V1}/cms/testimonials`, 'POST')).toHaveLength(1));
    expect(callsTo(`${V1}/cms/testimonials`, 'POST')[0]!.body).toMatchObject({
      authorName: 'Asha',
      quote: 'Lovely sofa.',
      ratingBp: 45_000,
      mediaIds: [],
    });
  });

  it('says what the list is for while it is empty and starts the first record', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/testimonials`,
        guarded(() => ok([])),
      ),
    );
    const user = userEvent.setup();
    render(<TestimonialsScreen />, 'CONTENT_MANAGER', '/content/testimonials');

    expect(await screen.findByText('No testimonials yet')).toBeInTheDocument();
    expect(screen.getByText(/place a testimonial block on a page/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add the first testimonial' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});

describe('UX-61: testimonials and stores in words', () => {
  const STORE = {
    id: 'st_1',
    name: 'Indiranagar',
    slug: 'indiranagar',
    addressLine1: '12 CMH Road',
    addressLine2: 'HAL 2nd Stage',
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
    mediaIdsJson: null,
    isActive: true,
    position: 0,
    isFlagship: false,
    version: 1,
  };
  it('rates a quote "out of 5"', async () => {
    const quote = (id: string, ratingBp: number | null) => ({
      id,
      authorName: `Customer ${id}`,
      authorLocation: null,
      authorRole: null,
      avatarMediaId: null,
      quote: 'Lovely sofa.',
      ratingBp,
      productId: null,
      mediaIdsJson: null,
      isFeatured: false,
      position: 0,
      isActive: true,
      capturedAt: null,
      version: 1,
    });
    server.use(
      http.get(
        `${API}/admin/cms/testimonials`,
        guarded(() => ok([quote('t1', 50_000), quote('t2', 45_000), quote('t3', null)])),
      ),
    );

    render(<TestimonialsScreen />, 'CONTENT_MANAGER', '/content/testimonials');
    expect(await screen.findByText('5 out of 5')).toBeInTheDocument();
    expect(screen.getByText('4.5 out of 5')).toBeInTheDocument();
    expect(screen.getAllByText(/out of 5$/)).toHaveLength(2);
  });

  it('keeps a store’s locality in its address', async () => {
    server.use(
      http.get(
        `${API}/admin/cms/stores`,
        guarded(() => ok([STORE])),
      ),
    );
    render(<StoresScreen />, 'CONTENT_MANAGER', '/content/stores');
    expect(
      await screen.findByText('12 CMH Road, HAL 2nd Stage, Bengaluru, Karnataka 560038'),
    ).toBeInTheDocument();
  });
});
