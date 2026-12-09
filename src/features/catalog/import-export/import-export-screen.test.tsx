import { File as NodeFile } from 'node:buffer';

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImportJobDto } from '@shared/types/catalogAdmin';
import type { JobStatusDto } from '@shared/types/jobs';

import { AuthGate } from '@/lib/auth/guards';
import type * as Notify from '@/lib/notify';
import { notifySuccess } from '@/lib/notify';
import { API, account, callsTo, errorBody, guarded, ok, signInAs } from '@/tests/msw/backend';
import { fakePolling, jobStatus, nextPoll, serveJobRun } from '@/tests/msw/jobs';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { renderWithProviders } from '@/tests/render';

import { ImportExportScreen } from './import-export-screen';

vi.mock('@/lib/notify', async (original) => ({
  ...(await original<typeof Notify>()),
  notifySuccess: vi.fn(),
}));

const job = (overrides: Partial<ImportJobDto> = {}): ImportJobDto => ({
  id: 'job_1',
  entity: 'PRODUCT',
  status: 'VALIDATED',
  fileName: 'products.csv',
  dryRun: true,
  totalRows: 2,
  processedRows: 2,
  successRows: 2,
  errorRows: 0,
  errors: [],
  summary: { total: 2, success: 2, errors: 0, created: 1, updated: 1 },
  startedAt: '2026-09-25T09:30:00.000Z',
  finishedAt: '2026-09-25T09:30:01.000Z',
  createdAt: '2026-09-25T09:30:00.000Z',
  ...overrides,
});

// jsdom's FormData stringifies a Node File, and Node's fetch cannot read a jsdom Blob: multipart
// tests use Node's FormData and File together, the consistent pair a browser has.
const NodeFormData = (await new Response(new URLSearchParams('a=1')).formData())
  .constructor as typeof FormData;
const csv = () =>
  new NodeFile(['sku,name\nCW-1,Chair\nCW-2,Table\n'], 'products.csv', {
    type: 'text/csv',
  }) as unknown as File;

let uploaded: { dryRun: unknown; file: unknown }[] = [];

/** An import store like the API's: upload answers the checked import, reads answer `current`. */
function serveImports(checked: ImportJobDto) {
  uploaded = [];
  const store = { current: checked };
  server.use(
    http.get(
      `${API}/admin/catalog/import/jobs`,
      guarded(() => ok([], 200, { page: 1, limit: 20, total: 0, totalPages: 0, hasNext: false })),
    ),
    http.get(
      `${API}/admin/catalog/import/jobs/:id`,
      guarded(() => ok(store.current)),
    ),
    http.post(
      `${API}/admin/catalog/import/:entity`,
      guarded(
        async (_a, request) => {
          const form = await request.formData();
          const file = form.get('files');
          uploaded.push({
            dryRun: form.get('dryRun'),
            file: typeof file === 'string' ? file : file?.name,
          });
          return ok(checked, 201);
        },
        { csrf: true },
      ),
    ),
  );
  return store;
}

async function checkFile() {
  navigation.reset('/catalog/import-export');
  renderWithProviders(
    <AuthGate>
      <ImportExportScreen />
    </AuthGate>,
  );
  const user = userEvent.setup();
  const panel = await screen.findByRole('region', { name: 'Import' });
  await user.upload(within(panel).getByLabelText('CSV file'), csv());
  await user.click(within(panel).getByRole('button', { name: 'Check file' }));
  const check = await screen.findByRole('region', { name: 'Import check' });
  return { user, check };
}

const commitJob = (importJobId = 'job_1') =>
  jobStatus({ id: `ajb_${importJobId}`, kind: 'catalog.import.commit', options: { importJobId } });

describe('ImportExportScreen', () => {
  fakePolling();
  beforeEach(() => {
    vi.stubGlobal('FormData', NodeFormData);
    vi.stubGlobal('File', NodeFile);
    signInAs(account({ role: 'CATALOG_MANAGER' }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('checks a file first, then applies it as a job, with nothing attached again', async () => {
    const applied = job({ status: 'COMPLETED', dryRun: false });
    const queued = commitJob();
    const running: JobStatusDto = {
      ...queued,
      status: 'RUNNING',
      progress: { processed: 1, total: 2 },
    };
    const done: JobStatusDto = {
      ...running,
      status: 'SUCCEEDED',
      progress: { processed: 2, total: 2 },
      result: applied,
    };
    const store = serveImports(job());
    const run = serveJobRun([queued, running, done]);
    const { user, check } = await checkFile();

    expect(callsTo('/api/v1/admin/catalog/import/PRODUCT', 'POST')).toHaveLength(1);
    expect(uploaded).toEqual([{ dryRun: 'true', file: 'products.csv' }]);
    expect(await within(check).findByText('Checked: ready to apply')).toBeInTheDocument();
    // In words, and never the total/success/errors the figures above already show.
    expect(within(check).getByText('Created: 1 · Updated: 1')).toBeInTheDocument();
    expect(within(check).queryByText(/total:|success:/)).not.toBeInTheDocument();
    expect(within(check).queryByLabelText(/Attach the same file/)).toBeNull();
    await user.click(within(check).getByRole('button', { name: 'Apply 2 rows' }));

    const progress = await within(check).findByRole('group', { name: 'Import' });
    expect(within(progress).getByText('Waiting to start')).toBeInTheDocument();
    expect(within(check).queryByRole('button', { name: /^Apply/ })).toBeNull();
    expect(run.starts).toEqual([
      {
        body: { kind: 'catalog.import.commit', options: { importJobId: 'job_1' } },
        idempotencyKey: expect.stringMatching(/^.{8,}$/),
        csrf: expect.any(String),
      },
    ]);
    expect(callsTo('/api/v1/admin/catalog/import/jobs/job_1/commit', 'POST')).toHaveLength(0);

    await nextPoll();
    expect(await within(progress).findByText('Running: 1 of 2')).toBeInTheDocument();
    store.current = applied;
    await nextPoll();
    expect(
      await within(check).findByRole('link', { name: 'See it in the audit log' }),
    ).toBeVisible();
    expect(notifySuccess).toHaveBeenCalledWith('Import applied', '2 rows written.');
  });

  it('shows row errors, an error about the whole file without a row number, and no apply', async () => {
    serveImports(
      job({
        status: 'FAILED_VALIDATION',
        successRows: 1,
        errorRows: 2,
        errors: [
          { row: 0, column: null, message: 'The file has a column this import does not know' },
          { row: 3, column: 'sku', message: 'SKU CW-2 already exists' },
        ],
      }),
    );
    const { check } = await checkFile();

    const table = await within(check).findByRole('table', { name: 'Rows with errors' });
    expect(within(table).getByText('SKU CW-2 already exists')).toBeInTheDocument();
    const whole = within(table)
      .getByText('The file has a column this import does not know')
      .closest('tr')!;
    expect(within(whole).getByText('Whole file')).toBeInTheDocument();
    expect(within(whole).queryByText('0')).toBeNull();
    expect(within(check).getByText('Fix the file and check it again')).toBeInTheDocument();
    expect(within(check).queryByRole('button', { name: /^Apply/ })).not.toBeInTheDocument();
  });

  it('sends the admin back to checking the file when the server no longer keeps it', async () => {
    serveImports(job({ entity: 'CATEGORY' }));
    const run = serveJobRun([commitJob()], () =>
      errorBody(
        409,
        'IMPORT_FILE_MISSING',
        'The validated file is no longer kept. Validate it again, then commit it.',
      ),
    );
    const { user, check } = await checkFile();
    await user.click(await within(check).findByRole('button', { name: 'Apply 2 rows' }));

    const alert = await within(check).findByRole('alert');
    expect(alert).toHaveTextContent(
      'The validated file is no longer kept. Validate it again, then commit it.',
    );
    await user.click(within(check).getByRole('button', { name: 'Check the file again' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Import check' })).toBeNull());
    const panel = screen.getByRole('region', { name: 'Import' });
    expect(within(panel).getByLabelText('CSV file')).toHaveFocus();
    expect(within(panel).getByLabelText('What the file contains')).toHaveValue('CATEGORY');
    expect(run.starts).toHaveLength(1);
  });

  it('shows the rows the server refused when an apply ends with errors', async () => {
    const refused = job({
      status: 'FAILED',
      dryRun: false,
      successRows: 1,
      errorRows: 1,
      errors: [{ row: 2, column: 'brandSlug', message: 'Brand "teakwood" does not exist' }],
    });
    const queued = commitJob();
    const failed: JobStatusDto = {
      ...queued,
      status: 'FAILED',
      result: refused,
      error: {
        code: 'IMPORT_ROWS_FAILED',
        message: '1 of 2 rows were not imported; the result lists each with its reason.',
      },
    };
    const store = serveImports(job());
    serveJobRun([queued, failed]);
    const { user, check } = await checkFile();
    await user.click(await within(check).findByRole('button', { name: 'Apply 2 rows' }));
    const progress = await within(check).findByRole('group', { name: 'Import' });

    store.current = refused;
    await nextPoll();
    expect(
      await within(progress).findByText(
        '1 of 2 rows were not imported; the result lists each with its reason.',
      ),
    ).toBeInTheDocument();
    const table = await within(check).findByRole('table', { name: 'Rows with errors' });
    expect(within(table).getByText('Brand "teakwood" does not exist')).toBeInTheDocument();
    expect(within(progress).queryByRole('button', { name: 'Start it again' })).toBeNull();
  });

  it("never shows another import's apply: each import finds only its own job", async () => {
    const imports: Record<string, ImportJobDto> = {
      job_1: job(),
      job_2: job({
        id: 'job_2',
        fileName: 'more-products.csv',
        status: 'IMPORTING',
        dryRun: false,
        totalRows: 10,
      }),
    };
    const own = commitJob('job_1');
    const other: JobStatusDto = {
      ...commitJob('job_2'),
      status: 'RUNNING',
      progress: { processed: 5, total: 10 },
    };
    const jobs: Record<string, JobStatusDto> = { [own.id]: own, [other.id]: other };
    server.use(
      http.get(
        `${API}/admin/catalog/import/jobs`,
        guarded(() =>
          ok(Object.values(imports), 200, {
            page: 1,
            limit: 20,
            total: 2,
            totalPages: 1,
            hasNext: false,
          }),
        ),
      ),
      http.get(
        `${API}/admin/catalog/import/jobs/:id`,
        guarded((_a, request) => ok(imports[new URL(request.url).pathname.split('/').pop()!])),
      ),
      // Another admin is applying job_2: it is the only running commit.
      http.get(
        `${API}/admin/jobs`,
        guarded((_a, request) =>
          ok(new URL(request.url).searchParams.get('status') === 'RUNNING' ? [other] : [], 200, {
            page: 1,
            limit: 100,
            total: 1,
            totalPages: 1,
            hasNext: false,
          }),
        ),
      ),
      http.get(
        `${API}/admin/jobs/:id`,
        guarded((_a, request) => ok(jobs[new URL(request.url).pathname.split('/').pop()!])),
      ),
      http.post(
        `${API}/admin/jobs`,
        guarded(() => ok(own, 202), { csrf: true }),
      ),
    );
    const user = userEvent.setup();
    navigation.reset('/catalog/import-export', 'job=job_1');
    renderWithProviders(
      <AuthGate>
        <ImportExportScreen />
      </AuthGate>,
    );
    const region = () => screen.getByRole('region', { name: 'Import check' });

    // job_1 has no apply of its own: job_2's running one is not it.
    await user.click(
      await within(await screen.findByRole('region', { name: 'Import check' })).findByRole(
        'button',
        { name: 'Apply 2 rows' },
      ),
    );
    expect(await within(region()).findByText('Waiting to start')).toBeInTheDocument();

    await user.click((await screen.findAllByRole('button', { name: 'more-products.csv' }))[0]!);
    await waitFor(() =>
      expect(within(region()).getByText('more-products.csv')).toBeInTheDocument(),
    );
    expect(await within(region()).findByText('Running: 5 of 10')).toBeInTheDocument();
    expect(within(region()).queryByText('Waiting to start')).toBeNull();

    await user.click(screen.getAllByRole('button', { name: 'products.csv' })[0]!);
    expect(await within(region()).findByText('Waiting to start')).toBeInTheDocument();
    expect(within(region()).queryByText('Running: 5 of 10')).toBeNull();
  });

  it('hides import and export from an admin without catalogue import rights', async () => {
    signInAs(account({ role: 'CONTENT_MANAGER' }));
    navigation.reset('/catalog/import-export');
    renderWithProviders(
      <AuthGate>
        <ImportExportScreen />
      </AuthGate>,
    );
    expect(
      await screen.findByRole('heading', { name: /You don't have access to catalog import/ }),
    ).toBeInTheDocument();
    expect(callsTo('/api/v1/admin/catalog/import/jobs')).toHaveLength(0);
  });
});
