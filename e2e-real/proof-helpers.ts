import type { APIRequestContext } from '@playwright/test';

/**
 * Shared by the alignment proofs: how long a public read may lag an admin write. The API keeps
 * public catalogue answers up to 120 s and public settings 60 s (backend docs/SYSTEM_DESIGN.md §2;
 * admin writes drop them sooner). The storefront caches on top of that (product 120 s, collection
 * 60 s, settings 300 s; the backend's revalidation webhook expires them early), so a storefront
 * page gets the longer window.
 */
export const API_FRESHNESS = 150_000;
export const STOREFRONT_FRESHNESS = 300_000;

/** The storefront's dev server, checked only when the local stack runs it. */
export const STOREFRONT = 'http://localhost:3001';

export async function storefrontAnswers(request: APIRequestContext): Promise<boolean> {
  try {
    return (await request.get(`${STOREFRONT}/`, { timeout: 20_000 })).ok();
  } catch {
    return false;
  }
}

/** Seconds since `start`, one decimal, for a proof's annotation. */
export const since = (start: number) => Math.round((Date.now() - start) / 100) / 10;
