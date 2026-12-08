'use client';

import { useEffect } from 'react';

import { APP_NAME } from '@/config/env';

/**
 * Names the record in the browser tab (UX-83): "Order CW/2026-27/000002 · ClearWood Admin". A
 * static-export page carries a fixed title; this replaces it once the record is read. Leaving the
 * screen puts the earlier title back unless the next page has already set its own.
 *
 * Browser history keeps tab titles, so a title never carries a customer's name or email (the same
 * rule as recently viewed items).
 */
export function useDocumentTitle(title: string | null | undefined): void {
  useEffect(() => {
    if (!title) return;
    const previous = document.title;
    const mine = `${title} · ${APP_NAME}`;
    document.title = mine;
    return () => {
      if (document.title === mine) document.title = previous;
    };
  }, [title]);
}
