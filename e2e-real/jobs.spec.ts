import { expect, test } from '@playwright/test';

import { expectAccessible, signInAsSuperAdmin, trackApi } from './stack';

/*
 * The job form (A2, L3) against the REAL local API: a search rebuild queued with
 * `POST /admin/jobs` and followed until it ends. The shared API on :7181 runs the jobs itself
 * (the lead's start-local-api.ps1 sets JOBS_IN_PROCESS; `check-local-api.ps1 -Port 7181
 * -ExpectJobs` says "jobs: hosted"), so this spec runs with the rest of e2e:real and never starts
 * a worker of its own: two runners would serve one queue. An incremental rebuild of the brands
 * only: nothing is cleared, so search keeps answering for everyone else on the stack.
 */

const JOB_READ = /^\/api\/v1\/admin\/jobs\/[^/?]+$/;

test('the job form: a search rebuild queued and finished', async ({ page }) => {
  test.setTimeout(180_000);
  const calls = trackApi(page);
  const jobReads = () => calls.filter((c) => c.method === 'GET' && JOB_READ.test(c.path));
  await signInAsSuperAdmin(page);

  await page.goto('/search/index');
  await page.getByLabel('What to rebuild').selectOption({ label: 'Brands' });
  await expect(page.getByLabel(/^Write every entry again/)).not.toBeChecked();
  await page.getByRole('button', { name: 'Rebuild', exact: true }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Rebuild Brands?' });
  const queuedAt = Date.now();
  await confirm.getByRole('button', { name: 'Rebuild now' }).click();
  await expect(confirm).toBeHidden();

  // The 202 is the queued job (or the same work already under way), never the outcome.
  await expect
    .poll(() =>
      calls
        .filter((c) => c.method === 'POST' && c.path === '/api/v1/admin/jobs')
        .map((c) => c.status),
    )
    .toEqual([202]);
  const progress = page.getByRole('group', { name: 'Search index rebuild' });
  await expect(progress.getByText('Brands', { exact: true })).toBeVisible();
  await expect(
    progress.getByText('Search index rebuilt'),
    'the rebuild never finished: does :7181 host the jobs (check-local-api.ps1 -ExpectJobs)?',
  ).toBeVisible({ timeout: 150_000 });
  const seconds = (Date.now() - queuedAt) / 1_000;
  // G3 (c8ce192): the counts cover search entries of every type, and each type is counted.
  const counted = /[\d,]+ of [\d,]+ search entries indexed/;
  await expect(
    progress.getByText(
      /^[\d,]+ of [\d,]+ search entries indexed(, [\d,]+ removed)?(, [\d,]+ failed)?\.$/,
    ),
  ).toBeVisible();
  await expect(progress.getByText(/^Brands: [\d,]+ of [\d,]+$/)).toBeVisible();
  const latest = page.getByRole('list', { name: 'Recent rebuilds' }).getByRole('listitem').first();
  await expect(latest).toContainText('Rebuilt');
  await expect(latest).toContainText('Brands');
  await expect(latest).toContainText(counted);
  await expect(latest).not.toContainText('products indexed');

  // Read about every 2 s while it ran, and never again once it ended.
  const reads = jobReads().length;
  expect(reads).toBeGreaterThan(0);
  expect(reads, `${reads} reads in ${seconds.toFixed(1)} s`).toBeLessThanOrEqual(
    Math.ceil(seconds / 2) + 2,
  );
  await page.waitForTimeout(5_000);
  expect(jobReads().length, 'the job is not read after it ends').toBe(reads);
  await expectAccessible(page);

  // The same job on Background jobs, newest first.
  await page.goto('/system/jobs');
  const newest = page.getByRole('row').nth(1);
  await expect(newest).toContainText('Search index rebuild');
  await expect(newest).toContainText('Brands');
  await expect(newest).toContainText('Done');
  await expect(newest).toContainText(counted);

  expect(calls.filter((c) => c.path.startsWith('/api/v1/admin/search/reindex'))).toEqual([]);
  expect(calls.filter((c) => c.status >= 500)).toEqual([]);
});
