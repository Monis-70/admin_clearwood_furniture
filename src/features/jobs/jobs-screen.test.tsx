import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import type { Permission } from '@shared/enums';
import type { JobStatusDto } from '@shared/types/jobs';

import { NAVIGATION } from '@/config/navigation';
import { AuthGate } from '@/lib/auth/guards';
import { satisfies } from '@/lib/permissions/requirements';
import { ROLE_PERMISSIONS, type SeededRole } from '@/tests/fixtures/roles';
import { API, account, callsTo, guarded, ok, signInAs } from '@/tests/msw/backend';
import { fakePolling, jobStatus } from '@/tests/msw/jobs';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { renderWithProviders } from '@/tests/render';

import { JobsScreen } from './jobs-screen';
import { heldJobKinds, mayRunKind } from './model';

const page = (total: number) => ({
  page: 1,
  limit: 25,
  total,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
});

function renderJobs(role: SeededRole) {
  signInAs(account({ role }));
  navigation.reset('/system/jobs');
  return renderWithProviders(
    <AuthGate>
      <JobsScreen />
    </AuthGate>,
  );
}

describe('JobsScreen', () => {
  fakePolling();

  it('lists the jobs of the kinds this admin holds, newest first, and reads them again only while one runs', async () => {
    const rebuild = jobStatus({
      id: 'ajb_3',
      kind: 'search.reindex',
      status: 'RUNNING',
      options: { entityType: 'PRODUCT', full: true },
      progress: { processed: 20, total: 40 },
    });
    let rows: JobStatusDto[] = [
      rebuild,
      jobStatus({
        id: 'ajb_2',
        kind: 'catalog.import.commit',
        status: 'SUCCEEDED',
        options: { importJobId: 'imp_1' },
        result: {
          id: 'imp_1',
          fileName: 'teak-range.csv',
          successRows: 12,
          errorRows: 0,
          errors: [],
        },
      }),
      jobStatus({
        id: 'ajb_1',
        kind: 'collections.evaluate-all',
        status: 'FAILED',
        error: {
          code: 'JOB_WORKER_LOST',
          message:
            'The worker running this job stopped 3 times, so it was given up. Start it again.',
        },
      }),
    ];
    const asked: URLSearchParams[] = [];
    server.use(
      http.get(
        `${API}/admin/jobs`,
        guarded((_account, request) => {
          asked.push(new URL(request.url).searchParams);
          return ok(rows, 200, page(rows.length));
        }),
      ),
    );
    const user = userEvent.setup();
    renderJobs('CATALOG_MANAGER');

    const table = await screen.findByRole('table', { name: 'Background jobs' });
    expect(within(table).getByText('Products, every entry rewritten')).toBeInTheDocument();
    expect(within(table).getByText('20 of 40 search entries indexed')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'teak-range.csv' })).toHaveAttribute(
      'href',
      '/catalog/import-export?job=imp_1',
    );
    expect(within(table).getByText('12 rows written')).toBeInTheDocument();
    expect(
      within(table).getByText(
        'The worker running this job stopped 3 times, so it was given up. Start it again.',
      ),
    ).toBeInTheDocument();
    expect(asked[0]!.get('sort')).toBe('queuedAt');
    expect(asked[0]!.get('order')).toBe('desc');
    expect(asked[0]!.has('kind')).toBe(false);

    // Only the kinds this role holds are offered: no retention purge for a catalogue manager.
    const kind = screen.getByRole('combobox', { name: 'Kind' });
    expect(within(kind).queryByRole('option', { name: 'Retention purge' })).toBeNull();
    await user.selectOptions(kind, 'catalog.import.commit');
    await waitFor(() => expect(asked.at(-1)!.get('kind')).toBe('catalog.import.commit'));

    // A job on the list runs: the list is read again, and no more once none does.
    rows = rows.map((job) => (job.id === rebuild.id ? { ...job, status: 'SUCCEEDED' } : job));
    const reads = asked.length;
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    await waitFor(() => expect(asked.length).toBe(reads + 1));
    await act(async () => {
      vi.advanceTimersByTime(15_000);
    });
    expect(asked.length).toBe(reads + 1);
  });

  it('tells an admin who holds no kind what it needs, and asks the API for nothing', async () => {
    // Every seeded role holds a kind since backend Parts E and F; a role the shop made may not.
    signInAs(
      account({ role: 'ORDER_MANAGER', permissions: ['order.order.read', 'cms.page.read'] }),
    );
    navigation.reset('/system/jobs');
    renderWithProviders(
      <AuthGate>
        <JobsScreen />
      </AuthGate>,
    );
    expect(
      await screen.findByRole('heading', { name: "You don't have access to background jobs" }),
    ).toBeInTheDocument();
    expect(callsTo('/api/v1/admin/jobs', 'GET')).toHaveLength(0);
  });
});

describe('who sees which jobs', () => {
  it('shows Background jobs in the navigation to exactly the seeded roles that hold a kind', () => {
    const entry = NAVIGATION.flatMap((group) => group.items).find(
      (item) => item.id === 'background-jobs',
    )!;
    for (const [role, granted] of Object.entries(ROLE_PERMISSIONS)) {
      const held = new Set<Permission>(granted);
      expect(satisfies(entry.requires, held), role).toBe(heldJobKinds(held).length > 0);
    }
  });

  it("counts the price-rule pair alone as holding an import's commit, and neither half alone", () => {
    const pair = new Set<Permission>(['pricing.adjustment.create', 'pricing.adjustment.update']);
    expect(mayRunKind('catalog.import.commit', pair)).toBe(true);
    expect(
      mayRunKind('catalog.import.commit', new Set<Permission>(['pricing.adjustment.update'])),
    ).toBe(false);
    expect(heldJobKinds(new Set<Permission>(['catalog.collection.update']))).toEqual([
      'collections.evaluate-all',
    ]);
  });
});
