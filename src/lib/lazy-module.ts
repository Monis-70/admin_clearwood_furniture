'use client';

import { useEffect, useState } from 'react';

/**
 * Code fetched on first use and shared by every caller afterwards, so a page's first-load
 * JavaScript leaves it out (ADM-57). A failed fetch is forgotten, so the next use tries again.
 */
export interface LazyModule<T> {
  /** The module once it has arrived. */
  readonly current: T | undefined;
  load(): Promise<T>;
}

export function lazyModule<T>(importer: () => Promise<T>): LazyModule<T> {
  let current: T | undefined;
  let pending: Promise<T> | undefined;
  return {
    get current() {
      return current;
    },
    load() {
      pending ??= importer().then(
        (module) => (current = module),
        (error: unknown) => {
          pending = undefined;
          throw error;
        },
      );
      return pending;
    },
  };
}

/** Starts the fetch early (hover, focus) without waiting for it. */
export function preload<T>(code: LazyModule<T>): void {
  code.load().catch(() => undefined);
}

/** The module while `wanted`, fetching it if needed; the caller re-renders when it arrives. */
export function useLazyModule<T>(code: LazyModule<T>, wanted: boolean): T | undefined {
  const [, arrived] = useState(0);
  const current = code.current;
  useEffect(() => {
    if (!wanted || current) return;
    let active = true;
    code.load().then(
      () => {
        if (active) arrived((count) => count + 1);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [code, wanted, current]);
  return wanted ? current : undefined;
}
