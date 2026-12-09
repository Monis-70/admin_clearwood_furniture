import '@testing-library/jest-dom/vitest';

import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';

import { resetJobsForTests } from '@/features/jobs/use-job';
import { resetSessionRenewalForTests } from '@/lib/api/session-renewal';

import { resetAdminData } from './msw/admin-data';
import { resetBackend } from './msw/backend';
import { server } from './msw/server';
import { navigation, nextNavigationMock } from './navigation';

// The 1 s default flakes when the whole suite runs in parallel workers on a busy machine.
configure({ asyncUtilTimeout: 5_000 });

vi.mock('next/navigation', () => nextNavigationMock);

// Radix primitives expect a few browser APIs jsdom does not implement.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function scrollIntoView() {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => undefined;
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  addListener: () => undefined,
  removeListener: () => undefined,
  dispatchEvent: () => false,
})) as typeof window.matchMedia;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  resetBackend();
  resetAdminData();
  resetSessionRenewalForTests();
  resetJobsForTests();
  navigation.reset();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());
