import { SESSION, endpoint } from '../endpoint';

/**
 * A-132 (backend lead decision D12): long admin work runs in the job runner, not in a request. The
 * routes need only a session; the job service checks each kind's own permission, which
 * features/jobs/model.ts mirrors to hide what an admin cannot start.
 */
export const jobsRoutes = {
  /** 202 with the job, or with the same work already queued or running. */
  start: endpoint('POST', '/admin/jobs', { access: SESSION, idempotent: true }),
  /** Newest first; only the kinds the admin holds (a kind not held is 403). */
  list: endpoint('GET', '/admin/jobs', { access: SESSION }),
  get: endpoint('GET', '/admin/jobs/{id}', { access: SESSION }),
} as const;
