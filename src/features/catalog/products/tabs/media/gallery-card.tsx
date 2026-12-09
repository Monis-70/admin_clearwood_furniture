'use client';

import {
  ArrowLeft,
  ArrowRight,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Star,
  Undo2,
} from 'lucide-react';
import type { DragEvent } from 'react';

import type { ProductMediaItemDto } from '@shared/types/media';

import { FieldRefusal } from '@/components/patterns/form/field-refusal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { productMediaUpdateLimits } from '@/config/limits/media';
import { cn } from '@/lib/utils';

import { MediaThumb } from '@/features/media/media-thumb';

import { DEVICE_LABELS, ROLE_LABELS, type DraftItem } from './gallery-model';

/** The drag payload type, so files dragged from the desktop never reorder the gallery. */
export const GALLERY_DRAG_TYPE = 'application/x-clearwood-gallery-item';

export interface GalleryCardProps {
  item: ProductMediaItemDto;
  draft: DraftItem;
  index: number;
  total: number;
  scope: string;
  changed: boolean;
  /** Added in the draft: attached when the gallery is saved. */
  added: boolean;
  /** Leaving on save: dimmed, with Undo. */
  removed: boolean;
  dragging: boolean;
  dropTarget: boolean;
  canDeleteFile: boolean;
  /** 281913a: the API refused this file's role (MEDIA_KIND_NOT_ALLOWED), in its words. */
  roleRefusal?: string | null;
  onChange(change: Partial<Omit<DraftItem, 'id'>>): void;
  onMove(to: number): void;
  onPreview(): void;
  onDetails(): void;
  onRemove(): void;
  onRestore(): void;
  onDeleteFile(): void;
  onRestoreFile(): void;
  onDragStart(event: DragEvent): void;
  onDragEnd(): void;
  onDragOver(event: DragEvent): void;
  onDrop(event: DragEvent): void;
}

export function GalleryCard({
  item,
  draft,
  index,
  total,
  scope,
  changed,
  added,
  removed,
  dragging,
  dropTarget,
  canDeleteFile,
  roleRefusal,
  onChange,
  onMove,
  onPreview,
  onDetails,
  onRemove,
  onRestore,
  onDeleteFile,
  onRestoreFile,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: GalleryCardProps) {
  const n = index + 1;
  const trashed = item.media.deletedAt !== null;
  const primary = draft.role === 'PRIMARY';
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- a drop target for pointer drags; the move buttons do the same by keyboard and touch
    <li
      aria-label={`Image ${n}: ${item.media.originalName}`}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={cn(
        'flex flex-col overflow-hidden rounded-lg border bg-card transition-shadow',
        primary && !removed && 'ring-2 ring-primary/60',
        removed && 'opacity-60',
        dragging && 'opacity-50',
        dropTarget && 'ring-2 ring-primary',
      )}
    >
      <div className="relative">
        <button
          type="button"
          onClick={onPreview}
          className="block w-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <MediaThumb
            media={item.media}
            width={480}
            className={cn('aspect-[4/3] w-full bg-muted object-cover', trashed && 'grayscale')}
            loading="lazy"
            decoding="async"
          />
          <span className="sr-only">Preview image {n}</span>
        </button>
        <span className="pointer-events-none absolute top-2 left-2 flex flex-wrap gap-1">
          <Badge tone="outline" className="tabular">
            {n}
          </Badge>
          <Badge tone={primary ? 'brand' : 'neutral'}>
            {ROLE_LABELS[draft.role] ?? draft.role}
          </Badge>
          {trashed ? (
            <Badge tone="danger">In trash</Badge>
          ) : item.media.status !== 'READY' ? (
            <Badge tone="warning">Processing</Badge>
          ) : null}
          {added ? <Badge tone="info">Added</Badge> : null}
          {removed ? <Badge tone="neutral">Leaves on save</Badge> : null}
          {changed && !added && !removed ? <Badge tone="info">Unsaved</Badge> : null}
        </span>
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- a pointer-only drag handle; the move buttons are the keyboard and touch equivalent */}
        <span
          draggable={!removed}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          title="Drag to reorder"
          data-testid={`drag-handle-${n}`}
          className={cn(
            'absolute top-2 right-2 hidden cursor-grab rounded-md bg-card/90 p-1 text-muted-foreground shadow-sm active:cursor-grabbing',
            !removed && 'sm:block',
          )}
        >
          <GripVertical aria-hidden className="size-4" />
        </span>
      </div>
      <div className="flex flex-col gap-2 p-3">
        <FieldRefusal id={`gallery-role-${draft.id}-refusal`} message={roleRefusal} />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium" title={item.media.originalName}>
            {item.media.originalName}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {scope}
            {draft.deviceTarget !== 'ALL' ? ` · ${DEVICE_LABELS[draft.deviceTarget]}` : ''}
          </p>
        </div>
        {removed ? (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-muted-foreground">
              Leaves this product when the gallery is saved; the file stays in the media library.
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={`Undo removing image ${n}`}
              onClick={onRestore}
            >
              <Undo2 aria-hidden />
              Undo
            </Button>
          </div>
        ) : null}
        {trashed && !removed ? (
          <p className="text-xs text-destructive">
            This file is in the media library&apos;s trash: customers do not see it and publishing
            is blocked until it is restored or removed from this product.
          </p>
        ) : null}
        {removed ? null : (
          <>
            <label className="flex flex-col gap-1 text-xs font-medium">
              Alt text
              <Input
                aria-label={`Alt text for image ${n}`}
                placeholder={item.media.altText ?? 'Describe the image for screen readers'}
                maxLength={productMediaUpdateLimits.altText}
                value={draft.altText}
                onChange={(event) => onChange({ altText: event.target.value })}
                className="h-11 text-sm font-normal lg:h-8"
              />
            </label>
            <div className="flex flex-wrap items-center gap-1">
              {/* 281913a: only an image can be the primary. */}
              {primary || item.media.kind !== 'IMAGE' ? null : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Make primary (image ${n})`}
                  onClick={() => onChange({ role: 'PRIMARY' })}
                >
                  <Star aria-hidden />
                  Make primary
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                id={`gallery-details-${draft.id}`}
                aria-label={`Edit details of image ${n}`}
                aria-describedby={roleRefusal ? `gallery-role-${draft.id}-refusal` : undefined}
                onClick={onDetails}
              >
                <Pencil aria-hidden />
                Edit details
              </Button>
              <span className="ml-auto flex gap-0.5">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Move image ${n} earlier`}
                  disabled={index === 0}
                  onClick={() => onMove(index - 1)}
                >
                  <ArrowLeft aria-hidden />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Move image ${n} later`}
                  disabled={index === total - 1}
                  onClick={() => onMove(index + 1)}
                >
                  <ArrowRight aria-hidden />
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`More actions for image ${n}`}
                    >
                      <MoreHorizontal aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={onPreview}>Preview</DropdownMenuItem>
                    <DropdownMenuItem disabled={index === 0} onSelect={() => onMove(0)}>
                      Move to first
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={index === total - 1}
                      onSelect={() => onMove(total - 1)}
                    >
                      Move to last
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={onRemove}>
                      Remove from this product
                    </DropdownMenuItem>
                    {canDeleteFile ? (
                      trashed ? (
                        <DropdownMenuItem onSelect={onRestoreFile}>Restore file</DropdownMenuItem>
                      ) : null
                    ) : null}
                    {canDeleteFile ? (
                      <DropdownMenuItem className="text-destructive" onSelect={onDeleteFile}>
                        Delete media file…
                      </DropdownMenuItem>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            </div>
          </>
        )}
      </div>
    </li>
  );
}
