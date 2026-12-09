import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import type { JobStatusDto } from '@shared/types/jobs';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, callsTo, errorBody, guarded, ok, signInAs } from '@/tests/msw/backend';
import { fakePolling, jobStatus, nextPoll, serveJobRun } from '@/tests/msw/jobs';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { renderWithProviders } from '@/tests/render';

import type { CollectionDetail } from './api';
import { CollectionsScreen } from './collections-screen';

const collection = (id: string, name: string): CollectionDetail => ({
  id,
  slug: name.toLowerCase().replace(/\s+/g, '-'),
  name,
  type: 'AUTOMATIC',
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

function serveCollections(rows: CollectionDetail[]) {
  server.use(
    http.get(
      `${API}/admin/catalog/collections`,
      guarded(() =>
        ok(rows, 200, {
          page: 1,
          limit: 25,
          total: rows.length,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        }),
      ),
    ),
  );
}

function renderScreen() {
  signInAs(account({ role: 'CATALOG_MANAGER' }));
  navigation.reset('/catalog/collections');
  return renderWithProviders(
    <AuthGate>
      <CollectionsScreen />
    </AuthGate>,
  );
}

async function refreshAll(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole('button', { name: 'Refresh all automatic collections' }),
  );
  const confirm = await screen.findByRole('alertdialog');
  await user.click(within(confirm).getByRole('button', { name: 'Refresh collections' }));
  return confirm;
}

describe('CollectionsScreen: refreshing every automatic collection', () => {
  fakePolling();

  it('runs as a job: a job already under way is that job, and those it could not refresh are named', async () => {
    serveCollections([collection('col_1', 'Summer Sale'), collection('col_2', 'New Arrivals')]);
    // The 202 names the refresh another admin started a moment ago: its progress, not an error.
    const underWay = jobStatus({
      id: 'ajb_3',
      kind: 'collections.evaluate-all',
      status: 'RUNNING',
      startedAt: '2026-12-09T09:30:02.000Z',
      progress: { processed: 3, total: 8 },
    });
    const ended: JobStatusDto = {
      ...underWay,
      status: 'FAILED',
      finishedAt: '2026-12-09T09:30:40.000Z',
      progress: { processed: 8, total: 8 },
      result: {
        evaluated: [
          {
            collectionId: 'col_1',
            slug: 'summer-sale',
            matched: 12,
            added: 4,
            removed: 1,
            kept: 8,
            evaluatedAt: '2026-12-09T09:30:39.000Z',
          },
        ],
        failed: [
          {
            collectionId: 'col_2',
            code: 'VALIDATION_ERROR',
            message: 'A rule refers to an attribute that was deleted',
          },
        ],
      },
      error: {
        code: 'COLLECTIONS_NOT_EVALUATED',
        message: '1 of 2 automatic collections could not be evaluated; the result names them.',
      },
    };
    const run = serveJobRun([underWay, ended]);
    const user = userEvent.setup();
    renderScreen();

    await refreshAll(user);
    const progress = await screen.findByRole('group', { name: 'Automatic collections refresh' });
    expect(within(progress).getByText('Running: 3 of 8')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(run.starts[0]!.body).toEqual({ kind: 'collections.evaluate-all', options: {} });
    expect(callsTo('/api/v1/admin/collections/evaluate-all', 'POST')).toHaveLength(0);
    expect(
      screen.getByRole('button', { name: 'Refresh all automatic collections' }),
    ).toBeDisabled();
    const listReads = callsTo('/api/v1/admin/catalog/collections', 'GET').length;

    await nextPoll();
    expect(
      await within(progress).findByText(
        '1 of 2 automatic collections could not be evaluated; the result names them.',
      ),
    ).toBeInTheDocument();
    expect(
      within(progress).getByText('1 collection refreshed: 4 products added, 1 removed.'),
    ).toBeInTheDocument();
    expect(within(progress).getByRole('link', { name: 'New Arrivals' })).toHaveAttribute(
      'href',
      expect.stringContaining('col_2'),
    );
    expect(within(progress).queryByRole('button', { name: 'Start it again' })).toBeNull();
    // What the refresh changed shows on the list: it is read again.
    await waitFor(() =>
      expect(callsTo('/api/v1/admin/catalog/collections', 'GET').length).toBeGreaterThan(listReads),
    );
  });

  it('says a refresh that is being queued right now in the server’s words', async () => {
    serveCollections([collection('col_1', 'Summer Sale')]);
    serveJobRun([], () =>
      errorBody(409, 'JOB_QUEUE_CONFLICT', 'That job is being queued right now. Try again.'),
    );
    const user = userEvent.setup();
    renderScreen();

    const confirm = await refreshAll(user);
    expect(
      await within(confirm).findByText('That job is being queued right now. Try again.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Automatic collections refresh' })).toBeNull();
  });
});
