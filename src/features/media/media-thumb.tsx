'use client';

import { FileText, Film } from 'lucide-react';
import type { ImgHTMLAttributes } from 'react';

import type { MediaKind } from '@shared/enums';
import type { MediaAssetDto } from '@shared/types/media';

import { cn } from '@/lib/utils';

import { renditionUrl } from './api';
import { fileTypeLabel } from './model';

/** 0272fea: the staff words for documents and videos, stored as uploaded. */
export const STORED_AS_UPLOADED =
  'PDFs and videos now upload. They are stored as they are, without thumbnails or sizes.';

/** A document's or a video's stand-in: its icon and its type, never a broken image. */
export function FileGlyph({
  kind,
  label,
  className,
}: {
  kind: MediaKind;
  label: string;
  className?: string;
}) {
  const Icon = kind === 'VIDEO' ? Film : FileText;
  return (
    <span
      className={cn(
        'flex flex-col items-center justify-center gap-1 bg-muted p-2 text-center text-xs text-muted-foreground',
        className,
      )}
    >
      <Icon aria-hidden className="size-6 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

type Thumbable = Pick<MediaAssetDto, 'kind' | 'mimeType' | 'url' | 'variants'>;

/**
 * An image's rendition, or a document's or a video's glyph (0272fea: they have no renditions,
 * sizes or thumbnails). `className` sizes either.
 */
export function MediaThumb({
  media,
  width,
  className,
  alt = '',
  ...img
}: { media: Thumbable; width: number; className?: string; alt?: string } & Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  'src' | 'alt' | 'className'
>) {
  if (media.kind !== 'IMAGE') {
    return <FileGlyph kind={media.kind} label={fileTypeLabel(media)} className={className} />;
  }
  // eslint-disable-next-line @next/next/no-img-element -- static export: renditions come from the API
  return <img src={renditionUrl(media, width)} alt={alt} className={className} {...img} />;
}
