'use client';

import { useQuery } from '@tanstack/react-query';
import { Check, ImageOff } from 'lucide-react';
import { useState } from 'react';

import type { MediaAssetDto } from '@shared/types/media';

import { EmptyState, ErrorState } from '@/components/patterns/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/surface';
import { useDebouncedValue } from '@/hooks/use-browser';
import { cachePolicy } from '@/lib/query/policies';
import { cn } from '@/lib/utils';

import { mediaApi, mediaKeys } from './api';
import { MediaThumb } from './media-thumb';
import { MEDIA_STATUS } from './model';
import { MEASURED_IMAGE_TYPES as MEASURED } from './upload-queue';

/**
 * Choose images that are already in the media library (loaded only while the picker is open).
 * Choosing links the existing file; nothing is copied or uploaded again. Images that are not ready
 * (UX-52: the publish gate refuses them, and the storefront could not show them), already used by
 * the caller (`attachedIds`) or smaller than `minSide` on their shortest side are shown, with the
 * reason, but cannot be chosen.
 */
export function MediaPicker({
  title = 'Choose images',
  kinds = 'image',
  multiple = true,
  attachedIds,
  minSide = 0,
  onClose,
  onChoose,
  busy,
}: {
  title?: string;
  /**
   * 281913a: an image slot (a category, collection, banner, page or SEO image) lists IMAGE media
   * only; a product gallery lists every kind (a PDF as a dimension sheet, a video as a video).
   */
  kinds?: 'image' | 'any';
  multiple?: boolean;
  attachedIds?: ReadonlySet<string>;
  /** The API's `minProductImageDimension` when choosing for a product gallery. */
  minSide?: number;
  onClose(): void;
  onChoose(assets: MediaAssetDto[]): void | Promise<void>;
  busy?: boolean;
}) {
  const [search, setSearch] = useState('');
  const term = useDebouncedValue(search.trim(), 300);
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState<MediaAssetDto[]>([]);
  const images = kinds === 'image';
  const noun = images ? 'image' : 'file';
  const query = {
    page,
    limit: 24,
    ...(images ? { kind: 'IMAGE' } : {}),
    ...(term ? { search: term } : {}),
  };
  const library = useQuery({
    queryKey: mediaKeys.list(query),
    queryFn: ({ signal }) => mediaApi.list(query, signal),
    ...cachePolicy.list,
  });

  const toggle = (asset: MediaAssetDto) =>
    setChosen((current) =>
      current.some((a) => a.id === asset.id)
        ? current.filter((a) => a.id !== asset.id)
        : multiple
          ? [...current, asset]
          : [asset],
    );

  return (
    <Dialog open onOpenChange={(open) => (open || busy ? undefined : onClose())}>
      <DialogContent className="flex max-h-[92dvh] flex-col sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {multiple
              ? images
                ? 'Select one or more images from the media library.'
                : 'Select one or more files from the media library: images, PDFs (a dimension sheet) and videos.'
              : 'Click the image to use.'}{' '}
            The existing files are linked, not copied.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="search"
            aria-label={`Search ${noun}s by name, title or alt text`}
            placeholder={`Search ${noun}s…`}
            value={search}
            onChange={(event) => {
              setPage(1);
              setSearch(event.target.value);
            }}
            className="min-w-48 flex-1"
          />
        </div>
        {/* Focusable so the list scrolls from the keyboard even when every image is disabled. */}
        <div
          tabIndex={0}
          role="group"
          aria-label={images ? 'Library images' : 'Library files'}
          className="min-h-0 flex-1 overflow-y-auto rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {library.isPending ? (
            <div
              className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6"
              role="status"
              aria-label="Loading images"
            >
              {Array.from({ length: 12 }, (_, i) => (
                <Skeleton key={i} className="aspect-square" />
              ))}
            </div>
          ) : library.error ? (
            <ErrorState error={library.error} onRetry={() => void library.refetch()} compact />
          ) : library.data.items.length === 0 ? (
            <EmptyState
              icon={ImageOff}
              title={term ? `No ${noun} matches` : 'The library is empty'}
              description={term ? 'Try another word.' : `Upload ${noun}s first.`}
              compact
            />
          ) : (
            <ul
              className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6"
              aria-label={images ? 'Images' : 'Files'}
            >
              {library.data.items.map((asset) => {
                const on = chosen.some((a) => a.id === asset.id);
                const unready = asset.status !== 'READY';
                const attached = attachedIds?.has(asset.id) ?? false;
                const tooSmall =
                  minSide > 0 &&
                  MEASURED.has(asset.mimeType) &&
                  asset.width !== null &&
                  asset.height !== null &&
                  Math.min(asset.width, asset.height) < minSide;
                return (
                  <li key={asset.id}>
                    <button
                      type="button"
                      aria-pressed={multiple ? on : undefined}
                      disabled={unready || attached || tooSmall}
                      // UX-57: one image is chosen by clicking it; no separate "Use image" step.
                      onClick={() => (multiple ? toggle(asset) : void onChoose([asset]))}
                      className={cn(
                        'group relative block w-full overflow-hidden rounded-md border-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60',
                        on ? 'border-primary' : 'border-transparent hover:border-input',
                      )}
                    >
                      <MediaThumb
                        media={asset}
                        width={200}
                        loading="lazy"
                        className="aspect-square w-full bg-muted object-cover"
                      />
                      <span className="block truncate px-1 py-0.5 text-left text-xs">
                        {unready
                          ? `${(MEDIA_STATUS[asset.status] ?? { label: asset.status }).label} · `
                          : attached
                            ? 'Already added · '
                            : tooSmall
                              ? `Too small (${asset.width} × ${asset.height}) · `
                              : ''}
                        {asset.title ?? asset.originalName}
                      </span>
                      {on ? (
                        <span className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                          <Check aria-hidden className="size-3.5" />
                        </span>
                      ) : null}
                      <span className="sr-only">{asset.altText ?? asset.originalName}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {library.data?.items.some((asset) => asset.status !== 'READY') ? (
          <p className="text-xs text-muted-foreground">
            Only ready images can be chosen: one still uploading or processing is ready in a moment;
            a failed or quarantined one needs a new upload.
          </p>
        ) : null}
        {library.data && library.data.meta.totalPages > 1 ? (
          <div className="flex items-center justify-between text-sm">
            <Button
              variant="ghost"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <span>
              Page {page} of {library.data.meta.totalPages}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={!library.data.meta.hasNext}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        ) : null}
        <DialogFooter className="items-center">
          {multiple ? (
            <span role="status" className="mr-auto text-sm text-muted-foreground">
              {chosen.length} selected
            </span>
          ) : null}
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          {multiple ? (
            <Button
              type="button"
              disabled={chosen.length === 0}
              loading={busy}
              onClick={() => void onChoose(chosen)}
            >
              {`Use ${chosen.length || ''} ${noun}${chosen.length === 1 ? '' : 's'}`}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
