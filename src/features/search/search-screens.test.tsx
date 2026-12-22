import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import type { JobStatusDto } from '@shared/types/jobs';
import type { SearchIndexJobDto } from '@shared/types/storefront';

import { resetJobsForTests } from '@/features/jobs/use-job';
import { AuthGate } from '@/lib/auth/guards';
import type * as Notify from '@/lib/notify';
import { notifySuccess } from '@/lib/notify';
import { API, account, callsTo, guarded, ok, signInAs } from '@/tests/msw/backend';
import { fakePolling, jobStatus, nextPoll, serveJobRun, serveJobRuns } from '@/tests/msw/jobs';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { renderWithProviders } from '@/tests/render';

import { MaintenancePanel } from '../system/maintenance-panel';

import { SearchIndexScreen } from './search-index-screen';
import { SearchInsightsScreen, SynonymsScreen } from './search-screens';

vi.mock('@/lib/notify', async (original) => ({
  ...(await original<typeof Notify>()),
  notifySuccess: vi.fn(),
}));

const meta = (n: number) => ({
  page: 1,
  limit: 25,
  total: n,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
});

function render(
  ui: React.ReactElement,
  role: 'SUPER_ADMIN' | 'CATALOG_MANAGER' | 'CONTENT_MANAGER' | 'ORDER_MANAGER',
  path = '/',
) {
  signInAs(account({ role }));
  navigation.reset(path);
  return renderWithProviders(<AuthGate>{ui}</AuthGate>);
}

const synonym = {
  term: 'couch',
  synonyms: ['sofa', 'settee'],
  isTwoWay: true,
  isActive: true,
  note: null,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('SearchInsightsScreen', () => {
  it('shows totals and turns a search with no result into a synonym', async () => {
    server.use(
      http.get(
        `${API}/admin/search/analytics`,
        guarded(() =>
          ok({
            totals: { searches: 1200, clicks: 300, zeroResults: 40, clickThroughBp: 2500 },
            topQueries: [{ query: 'sofa', count: 500, avgResults: 0.7, clickThroughBp: 3100 }],
            zeroResultQueries: [
              { query: 'divan', count: 9, lastSeenAt: '2026-01-02T00:00:00.000Z' },
            ],
            trend: [{ date: '2026-01-02', searches: 40, zeroResults: 2 }],
          }),
        ),
      ),
      http.post(
        `${API}/admin/search/synonyms`,
        guarded(() => ok({ ...synonym, term: 'divan', synonyms: ['sofa bed'] }, 201), {
          csrf: true,
        }),
      ),
    );
    const user = userEvent.setup();
    render(<SearchInsightsScreen />, 'CATALOG_MANAGER', '/search/insights');

    expect(await screen.findByText('25%')).toBeInTheDocument();
    const top = screen.getByRole('table', { name: 'Top searches' });
    expect(within(top).getByText('sofa')).toBeInTheDocument();
    // An average below one result is not rounded up to a whole one.
    expect(within(top).getByText('0.7')).toBeInTheDocument();
    expect(screen.getByText(/· last searched /)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add synonym for divan' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/When customers search for/)).toHaveValue('divan');
    await user.type(within(dialog).getByLabelText(/Also search for/), 'sofa bed, sofa bed');
    await user.click(within(dialog).getByRole('button', { name: 'Create synonyms' }));

    await waitFor(() => expect(callsTo('/api/v1/admin/search/synonyms', 'POST')).toHaveLength(1));
    expect(callsTo('/api/v1/admin/search/synonyms', 'POST')[0]!.body).toEqual({
      term: 'divan',
      synonyms: ['sofa bed'],
      isTwoWay: true,
      isActive: true,
      note: null,
    });
  });

  it('offers to edit the synonym a search already has, and links each search to the catalog (UX-78)', async () => {
    let asked: string | null = null;
    server.use(
      http.get(
        `${API}/admin/search/analytics`,
        guarded(() =>
          ok({
            totals: { searches: 1200, clicks: 300, zeroResults: 40, clickThroughBp: 2500 },
            topQueries: [{ query: 'sofa', count: 500, avgResults: 3, clickThroughBp: 3100 }],
            zeroResultQueries: [
              { query: 'divan', count: 9, lastSeenAt: '2026-01-02T00:00:00.000Z' },
              { query: 'Couch', count: 4, lastSeenAt: '2026-01-02T00:00:00.000Z' },
            ],
            trend: [],
          }),
        ),
      ),
      http.get(
        `${API}/admin/search/synonyms`,
        guarded((_account, request) => {
          asked = new URL(request.url).searchParams.get('limit');
          return ok([synonym], 200, { ...meta(1), limit: 100 });
        }),
      ),
    );
    const user = userEvent.setup();
    render(<SearchInsightsScreen />, 'SUPER_ADMIN', '/search/insights');

    const nothing = await screen.findByRole('list', { name: 'Searches that found nothing' });
    expect(within(nothing).getByRole('button', { name: 'Add synonym for divan' })).toBeEnabled();
    const edit = await within(nothing).findByRole('button', { name: 'Edit synonym for Couch' });
    expect(edit).toHaveTextContent('Edit synonym');
    expect(within(nothing).getByRole('link', { name: /^divan/ })).toHaveAttribute(
      'href',
      '/catalog/products?q=divan',
    );
    const top = screen.getByRole('table', { name: 'Top searches' });
    expect(
      within(top).getByRole('link', { name: 'sofa (find it in the catalog)' }),
    ).toHaveAttribute('href', '/catalog/products?q=sofa');
    // One bounded read: the API's largest page, never every page.

    expect(asked).toBe('100');

    await user.click(edit);
    const dialog = await screen.findByRole('dialog', { name: 'Edit "couch"' });
    expect(within(dialog).getByLabelText(/Also search for/)).toHaveValue('sofa\nsettee');
  });

  it('explains the missing permission instead of calling the API', async () => {
    render(<SearchInsightsScreen />, 'CONTENT_MANAGER', '/search/insights');
    expect(await screen.findByText("You don't have access to search insights")).toBeInTheDocument();
    expect(callsTo('/api/v1/admin/search/analytics', 'GET')).toHaveLength(0);
  });
});

describe('SynonymsScreen', () => {
  it('edits and deletes a synonym set with confirmation', async () => {
    server.use(
      http.get(
        `${API}/admin/search/synonyms`,
        guarded(() => ok([synonym], 200, meta(1))),
      ),
      http.patch(
        `${API}/admin/search/synonyms/couch`,
        guarded(() => ok({ ...synonym, isTwoWay: false }), { csrf: true }),
      ),
      http.delete(
        `${API}/admin/search/synonyms/couch`,
        guarded(() => ok(null), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    render(<SynonymsScreen />, 'SUPER_ADMIN', '/search/synonyms');

    const table = await screen.findByRole('table', { name: 'Synonyms' });
    expect(within(table).getByText('sofa, settee')).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: 'Actions for couch' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByLabelText(/Works both ways/));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(callsTo('/api/v1/admin/search/synonyms/couch', 'PATCH')).toHaveLength(1),
    );
    expect(callsTo('/api/v1/admin/search/synonyms/couch', 'PATCH')[0]!.body).toMatchObject({
      synonyms: ['sofa', 'settee'],
      isTwoWay: false,
    });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(within(table).getByRole('button', { name: 'Actions for couch' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete…' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(callsTo('/api/v1/admin/search/synonyms/couch', 'DELETE')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Delete synonyms' }));
    await waitFor(() =>
      expect(callsTo('/api/v1/admin/search/synonyms/couch', 'DELETE')).toHaveLength(1),
    );
  });

  it('runs a storefront search only when asked, and once per click', async () => {
    const asked: string[] = [];
    server.use(
      http.get(
        `${API}/admin/search/synonyms`,
        guarded(() => ok([synonym], 200, meta(1))),
      ),
      http.get(`${API}/search`, ({ request }) => {
        asked.push(new URL(request.url).searchParams.get('q') ?? '');
        return ok({
          query: 'couch',
          normalizedQuery: 'couch',
          expandedTerms: ['couch', 'sofa', 'settee'],
          queryLogId: 'log_1',
          products: {
            items: [{ id: 'p1', name: 'Godavari Sofa' }],
            totalCount: 14,
          },
          categories: [{ type: 'CATEGORY', total: 2, items: [] }],
          collections: [{ type: 'COLLECTION', total: 0, items: [] }],
          brands: [{ type: 'BRAND', total: 1, items: [] }],
          tookMs: 12,
        });
      }),
    );
    const user = userEvent.setup();
    render(<SynonymsScreen />, 'CATALOG_MANAGER', '/search/synonyms');

    const field = await screen.findByLabelText('Search words');
    expect(screen.getByText(/recorded as a customer search/)).toBeInTheDocument();
    expect(asked).toHaveLength(0);
    await user.type(field, 'couch');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    expect(await screen.findByText('couch, sofa, settee')).toBeInTheDocument();
    expect(
      screen.getByText(/14 products · 2 categories · 0 collections · 1 brands/),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'First products found' })).getByText('Godavari Sofa'),
    ).toBeInTheDocument();
    expect(asked).toEqual(['couch']);

    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(asked).toEqual(['couch', 'couch']));
  });
});

describe('SearchIndexScreen', () => {
  fakePolling();

  const rebuildRow = (overrides: Partial<SearchIndexJobDto> = {}): SearchIndexJobDto => ({
    id: 'sij_1',
    status: 'COMPLETED',
    entityType: 'PRODUCT',
    isFull: true,
    total: 40,
    processed: 40,
    failed: 0,
    startedAt: '2026-01-02T10:00:00.000Z',
    finishedAt: '2026-01-02T10:01:00.000Z',
    errors: [],
    kind: 'search.reindex',
    queuedAt: '2026-01-02T09:59:58.000Z',
    progress: { processed: 40, total: 40 },
    result: null,
    error: null,
    ...overrides,
  });

  async function rebuild(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Rebuild' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Rebuild now' }));
    return screen.findByRole('group', { name: 'Search index rebuild' });
  }

  it('queues a rebuild as a job after confirmation and follows it until the index is rebuilt', async () => {
    const queued = jobStatus({
      id: 'sij_9',
      kind: 'search.reindex',
      options: { entityType: 'PRODUCT', full: true },
    });
    const running: JobStatusDto = {
      ...queued,
      status: 'RUNNING',
      startedAt: '2026-12-09T09:30:02.000Z',
      progress: { processed: 20, total: 40 },
    };
    const done: JobStatusDto = {
      ...running,
      status: 'SUCCEEDED',
      finishedAt: '2026-12-09T09:31:00.000Z',
      progress: { processed: 40, total: 40 },
      result: { total: 40, processed: 40, written: 40, failed: 0, errors: [] },
    };
    let rebuilds: SearchIndexJobDto[] = [];
    server.use(
      http.get(
        `${API}/admin/search/jobs`,
        guarded(() => ok(rebuilds)),
      ),
    );
    const run = serveJobRun([queued, running, done]);
    const user = userEvent.setup();
    render(<SearchIndexScreen />, 'CATALOG_MANAGER', '/search/index');

    expect(await screen.findByText('No rebuilds yet')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('What to rebuild'), 'PRODUCT');
    await user.click(screen.getByLabelText(/Write every entry again/));
    await user.click(screen.getByRole('button', { name: 'Rebuild' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText('Rebuild Products?')).toBeInTheDocument();
    expect(within(confirm).getByText(/you can leave this page/)).toBeInTheDocument();
    // c8ce192: a full rebuild no longer empties search.
    expect(within(confirm).getByText(/Search keeps answering throughout/)).toBeInTheDocument();
    expect(run.starts).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Rebuild now' }));

    // The 202 is a queued job, never the outcome.
    const progress = await screen.findByRole('group', { name: 'Search index rebuild' });
    expect(within(progress).getByText('Waiting to start')).toBeInTheDocument();
    // UX-88: the card names what it rebuilds, whatever "What to rebuild" shows later.
    expect(within(progress).getByText('Products, every entry rewritten')).toBeInTheDocument();
    expect(notifySuccess).toHaveBeenCalledWith('Rebuild queued');
    expect(run.starts).toEqual([
      {
        body: { kind: 'search.reindex', options: { entityType: 'PRODUCT', full: true } },
        idempotencyKey: expect.stringMatching(/^.{8,}$/),
        csrf: expect.any(String),
      },
    ]);
    expect(callsTo('/api/v1/admin/search/reindex', 'POST')).toHaveLength(0);

    await nextPoll();
    expect(
      await within(progress).findByText('20 of 40 search entries indexed'),
    ).toBeInTheDocument();
    expect(within(progress).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');

    rebuilds = [rebuildRow({ id: 'sij_9' })];
    await nextPoll();
    expect(await within(progress).findByText('Search index rebuilt')).toBeInTheDocument();
    expect(within(progress).getByText('40 of 40 search entries indexed.')).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Recent rebuilds' });
    expect(within(list).getByText('Rebuilt')).toBeInTheDocument();

    // It has ended: the job is not read again.
    const reads = run.reads();
    await nextPoll();
    expect(run.reads()).toBe(reads);
  });

  it('counts a rebuild of the brands in search entries, with what it removed and each type (c8ce192)', async () => {
    const queued = jobStatus({
      id: 'sij_10',
      kind: 'search.reindex',
      options: { entityType: 'BRAND', full: false },
    });
    // G3: the counts cover search entries of every type, brands included.
    const running: JobStatusDto = {
      ...queued,
      status: 'RUNNING',
      startedAt: '2026-12-09T09:30:02.000Z',
      progress: { processed: 3, total: 6 },
    };
    const counts = { total: 6, processed: 6, written: 6, deleted: 1, failed: 0 };
    const done: JobStatusDto = {
      ...running,
      status: 'SUCCEEDED',
      finishedAt: '2026-12-09T09:30:04.000Z',
      progress: { processed: 6, total: 6 },
      result: { ...counts, errors: [], entities: { BRAND: counts } },
    };
    let rebuilds: SearchIndexJobDto[] = [];
    server.use(
      http.get(
        `${API}/admin/search/jobs`,
        guarded(() => ok(rebuilds)),
      ),
    );
    serveJobRun([queued, running, done]);
    const user = userEvent.setup();
    render(<SearchIndexScreen />, 'CATALOG_MANAGER', '/search/index');
    await user.selectOptions(await screen.findByLabelText('What to rebuild'), 'BRAND');
    const progress = await rebuild(user);

    await nextPoll();
    expect(await within(progress).findByText('3 of 6 search entries indexed')).toBeInTheDocument();
    rebuilds = [
      rebuildRow({
        id: 'sij_10',
        entityType: 'BRAND',
        isFull: false,
        total: 6,
        processed: 6,
        progress: null,
        result: done.result,
      }),
    ];
    await nextPoll();
    expect(
      await within(progress).findByText('6 of 6 search entries indexed, 1 removed.'),
    ).toBeInTheDocument();
    expect(within(progress).getByText('Brands: 6 of 6')).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Recent rebuilds' });
    expect(within(list).getByText('6 of 6 search entries indexed, 1 removed')).toBeInTheDocument();
    expect(screen.queryByText(/products indexed/)).not.toBeInTheDocument();
  });

  it('says each rebuild in words: when it was queued, and why one failed, word for word', async () => {
    server.use(
      http.get(
        `${API}/admin/search/jobs`,
        guarded(() =>
          ok([
            rebuildRow({
              id: 'sij_3',
              status: 'PENDING',
              entityType: null,
              isFull: false,
              total: 0,
              processed: 0,
              startedAt: null,
              finishedAt: null,
              queuedAt: '2026-01-02T10:05:00.000Z',
              progress: null,
            }),
            rebuildRow({ id: 'sij_2', errors: ['prd_9: no category'] }),
            rebuildRow({
              id: 'sij_1',
              status: 'FAILED',
              processed: 23,
              failed: 17,
              errors: [
                'Lost the connection to the database after 23 of 40 products',
                'The other products keep their previous search entries',
              ],
              error: {
                code: 'JOB_WORKER_LOST',
                message:
                  'The worker running this job stopped 3 times, so it was given up. Start it again.',
              },
            }),
          ]),
        ),
      ),
    );
    render(<SearchIndexScreen />, 'CATALOG_MANAGER', '/search/index');
    const list = await screen.findByRole('list', { name: 'Recent rebuilds' });
    expect(within(list).getByText('Waiting to start')).toBeInTheDocument();
    expect(within(list).getAllByText(/^Queued /)).toHaveLength(3);
    expect(within(list).getByText('Rebuilt')).toBeInTheDocument();
    expect(within(list).getByText('1 error')).toBeInTheDocument();
    expect(within(list).getByText('2 errors')).toBeInTheDocument();
    expect(
      within(list).getByText(
        'The worker running this job stopped 3 times, so it was given up. Start it again.',
      ),
    ).toBeInTheDocument();
  });

  it('says why a rebuild failed in the server’s words and rebuilds again as a new job', async () => {
    const queued = jobStatus({ id: 'sij_9', kind: 'search.reindex', options: { full: false } });
    const failed: JobStatusDto = {
      ...queued,
      status: 'FAILED',
      finishedAt: '2026-12-09T10:00:00.000Z',
      error: {
        code: 'JOB_TIMED_OUT',
        message: 'The job ran past the time it is allowed and was stopped. Start it again.',
      },
    };
    server.use(
      http.get(
        `${API}/admin/search/jobs`,
        guarded(() => ok([])),
      ),
    );
    const run = serveJobRuns([[queued, failed], [{ ...queued, id: 'sij_10' }]]);
    const user = userEvent.setup();
    render(<SearchIndexScreen />, 'CATALOG_MANAGER', '/search/index');

    const progress = await rebuild(user);
    await nextPoll();
    expect(
      await within(progress).findByText(
        'The job ran past the time it is allowed and was stopped. Start it again.',
      ),
    ).toBeInTheDocument();
    await user.click(within(progress).getByRole('button', { name: 'Rebuild again' }));

    await waitFor(() => expect(run.starts).toHaveLength(2));
    expect(run.starts[1]!.body).toEqual({ kind: 'search.reindex', options: { full: false } });
    expect(run.starts[1]!.idempotencyKey).not.toBe(run.starts[0]!.idempotencyKey);
    expect(await within(progress).findByText('Waiting to start')).toBeInTheDocument();
  });

  it('finds its rebuild again: by the job it started after leaving, among the running ones after a reload', async () => {
    const queued = jobStatus({ id: 'sij_9', kind: 'search.reindex', options: { full: false } });
    const running: JobStatusDto = {
      ...queued,
      status: 'RUNNING',
      progress: { processed: 5, total: null },
    };
    let active: JobStatusDto[] = [];
    const lookups: URLSearchParams[] = [];
    server.use(
      http.get(
        `${API}/admin/search/jobs`,
        guarded(() => ok([])),
      ),
      http.get(
        `${API}/admin/jobs`,
        guarded((_account, request) => {
          const query = new URL(request.url).searchParams;
          lookups.push(query);
          return ok(
            active.filter((job) => job.status === query.get('status')),
            200,
            meta(0),
          );
        }),
      ),
    );
    serveJobRun([queued, running]);
    const kindsAsked = () =>
      lookups.map((query) => `${query.get('kind')} ${query.get('status')}`).sort();
    const user = userEvent.setup();

    const first = render(<SearchIndexScreen />, 'CATALOG_MANAGER', '/search/index');
    await rebuild(user);
    expect(kindsAsked()).toEqual(['search.reindex QUEUED', 'search.reindex RUNNING']);
    first.unmount();
    lookups.length = 0;

    // Back on the page: the job it started, read by its id, with no search among the others.
    const second = render(<SearchIndexScreen />, 'CATALOG_MANAGER', '/search/index');
    const back = await screen.findByRole('group', { name: 'Search index rebuild' });
    expect(await within(back).findByText('Indexing')).toBeInTheDocument();
    expect(lookups).toEqual([]);
    second.unmount();

    // After a reload the tab has forgotten it: found among the kind's queued and running jobs.
    resetJobsForTests();
    active = [running];
    render(<SearchIndexScreen />, 'CATALOG_MANAGER', '/search/index');
    const found = await screen.findByRole('group', { name: 'Search index rebuild' });
    expect(within(found).getByText('Indexing')).toBeInTheDocument();
    expect(kindsAsked()).toEqual(['search.reindex QUEUED', 'search.reindex RUNNING']);
  });
});

describe('MaintenancePanel', () => {
  fakePolling();

  async function purge(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Run retention purge now' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Run purge' }));
    return screen.findByRole('group', { name: 'Retention purge' });
  }

  it('runs the retention purge as a job after confirmation and lists what it deleted per table', async () => {
    const queued = jobStatus({ id: 'ajb_7', kind: 'retention.purge' });
    const done: JobStatusDto = {
      ...queued,
      status: 'SUCCEEDED',
      startedAt: '2026-12-09T09:30:02.000Z',
      finishedAt: '2026-12-09T09:30:09.000Z',
      result: {
        unfinished: true,
        deleted: 42,
        tables: { LoginAttempt: 30, SearchQueryLog: 12, CartEvent: 0 },
        failed: {},
      },
    };
    const run = serveJobRun([queued, done]);
    server.use(
      http.get(
        `${API}/admin/media/gc`,
        guarded(() =>
          ok({
            dryRun: true,
            orphanedFiles: [],
            missingFiles: [],
            scannedFiles: 10,
            scannedRows: 10,
          }),
        ),
      ),
    );
    const user = userEvent.setup();
    render(<MaintenancePanel />, 'SUPER_ADMIN', '/system/status');

    // Refreshing every automatic collection moved to the Collections screen.
    expect(await screen.findByRole('button', { name: 'Run retention purge now' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /automatic collections/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Run retention purge now' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(run.starts).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Run purge' }));

    const progress = await screen.findByRole('group', { name: 'Retention purge' });
    expect(within(progress).getByText('Waiting to start')).toBeInTheDocument();
    expect(run.starts[0]!.body).toEqual({ kind: 'retention.purge', options: {} });
    await nextPoll();
    expect(await within(progress).findByText('Done')).toBeInTheDocument();
    expect(within(progress).getByText('42 expired records deleted.')).toBeInTheDocument();
    expect(within(progress).getByText('Sign-in attempts')).toBeInTheDocument();
    expect(within(progress).getByText('30')).toBeInTheDocument();
    expect(within(progress).getByText('Search log')).toBeInTheDocument();
    expect(within(progress).queryByText('Cart events')).toBeNull();
    expect(
      within(progress).getByText('More expired records remain; the hourly purge continues.'),
    ).toBeInTheDocument();

    expect(callsTo('/api/v1/admin/media/gc', 'GET')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Run storage check' }));
    expect(await screen.findByText('Everything matches.')).toBeInTheDocument();
  });

  it('says why a purge stopped, word for word, and offers to start it again only after a lost worker', async () => {
    const queued = jobStatus({ id: 'ajb_7', kind: 'retention.purge' });
    const incomplete: JobStatusDto = {
      ...queued,
      status: 'FAILED',
      result: {
        unfinished: false,
        deleted: 3,
        tables: { LoginAttempt: 3, ImportJob: 0 },
        failed: { ImportJob: 'Deadlock found when trying to get lock' },
      },
      error: {
        code: 'RETENTION_PURGE_INCOMPLETE',
        message:
          '1 of 2 tables could not be purged; the result names them. The hourly purge tries them again.',
      },
    };
    const lost: JobStatusDto = {
      ...queued,
      id: 'ajb_8',
      status: 'FAILED',
      error: {
        code: 'JOB_WORKER_LOST',
        message: 'The worker running this job stopped 3 times, so it was given up. Start it again.',
      },
    };
    const run = serveJobRuns([
      [queued, incomplete],
      [{ ...queued, id: 'ajb_8' }, lost],
      [{ ...queued, id: 'ajb_9' }],
    ]);
    const user = userEvent.setup();
    render(<MaintenancePanel />, 'SUPER_ADMIN', '/system/status');

    const progress = await purge(user);
    await nextPoll();
    expect(
      await within(progress).findByText(
        '1 of 2 tables could not be purged; the result names them. The hourly purge tries them again.',
      ),
    ).toBeInTheDocument();
    expect(within(progress).getByText(/Deadlock found when trying to get lock/)).toBeVisible();
    expect(within(progress).queryByRole('button', { name: 'Start it again' })).toBeNull();

    await user.click(within(progress).getByRole('button', { name: 'Dismiss' }));
    const second = await purge(user);
    await nextPoll();
    expect(
      await within(second).findByText(
        'The worker running this job stopped 3 times, so it was given up. Start it again.',
      ),
    ).toBeInTheDocument();
    await user.click(within(second).getByRole('button', { name: 'Start it again' }));
    await waitFor(() => expect(run.starts).toHaveLength(3));
    expect(new Set(run.starts.map((start) => start.idempotencyKey)).size).toBe(3);
  });

  it('is hidden from roles that can do neither', async () => {
    render(<MaintenancePanel />, 'ORDER_MANAGER');
    await waitFor(() => expect(screen.queryByText(/Checking your session/)).toBeNull());
    expect(screen.queryByText('Maintenance')).toBeNull();
  });
});
