'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { MediaAssetDto } from '@shared/types/media';

import type { UploadItem } from '@/features/media/upload-queue';
import { useUploadQueue } from '@/features/media/use-upload-queue';

/** Where a finished upload went: into the gallery draft, or it was in the gallery already. */
export type PlaceState = 'added' | 'already';

/**
 * Uploads for one product (UX-49, lead decision L1): a file goes to the media library at once, and
 * joins the gallery draft in the order the files were chosen (a file still uploading holds back the
 * ones after it; a failed or cancelled file is skipped). It is attached to the product when the
 * gallery is saved. A file the library already had joins only when the admin says so.
 */
export function useProductUploads({
  validate,
  inspect,
  onReady,
}: {
  validate: (file: File) => string | null;
  inspect?: (file: File) => Promise<string | null>;
  /** Adds the file to the draft; says whether the gallery had it already. */
  onReady(asset: MediaAssetDto): PlaceState;
}) {
  const { queue, state } = useUploadQueue({ validate, inspect });
  const [placed, setPlaced] = useState<Readonly<Record<string, PlaceState>>>({});
  const claimed = useRef(new Set<string>());
  const latest = useRef(onReady);
  useEffect(() => {
    latest.current = onReady;
  });

  const place = useCallback((uploadId: string, asset: MediaAssetDto) => {
    claimed.current.add(uploadId);
    const result = latest.current(asset);
    setPlaced((current) => ({ ...current, [uploadId]: result }));
  }, []);

  useEffect(() => {
    const advance = () => {
      for (const item of queue.getState().items) {
        if (claimed.current.has(item.id)) continue;
        if (item.status === 'done') {
          if (!item.deduplicated && item.asset) place(item.id, item.asset);
          continue;
        }
        if (item.status === 'failed' || item.status === 'cancelled') continue;
        break;
      }
    };
    return queue.subscribe(advance);
  }, [queue, place]);

  const addExisting = (item: UploadItem) => {
    if (item.asset) place(item.id, item.asset);
  };

  const uploading = state.items.some(
    (item) =>
      item.status === 'queued' || item.status === 'uploading' || item.status === 'processing',
  );

  return { queue, state, placed, addExisting, busy: uploading };
}
