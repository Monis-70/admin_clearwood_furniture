import type { MediaKind, MediaStatus } from '@shared/enums';
import type { MediaAssetDto } from '@shared/types/media';

import type { StatusRegistry } from '@/components/patterns/status-badge';

export const formatBytes = (bytes: number) =>
  bytes >= 1_048_576
    ? `${(bytes / 1_048_576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** `MediaAsset.status` (shared MEDIA_STATUSES) in words, with what it means for the file. */
export const MEDIA_STATUS: StatusRegistry<MediaStatus> = {
  UPLOADING: { label: 'Uploading', tone: 'info', description: 'The file is still arriving.' },
  PROCESSING: {
    label: 'Processing',
    tone: 'info',
    description: 'The server is still preparing this file.',
  },
  READY: { label: 'Ready', tone: 'success' },
  FAILED: {
    label: 'Failed',
    tone: 'danger',
    description: 'The server could not prepare this file. Replace it with a new copy.',
  },
  QUARANTINED: {
    label: 'Quarantined',
    tone: 'danger',
    description: 'The virus scan flagged this file, so it is never served. Upload a clean copy.',
  },
};

/** The types the backend accepts (upload.validator) in words; any other reads as its kind. */
const FILE_TYPES: Readonly<Record<string, string>> = {
  'image/jpeg': 'JPEG image',
  'image/png': 'PNG image',
  'image/webp': 'WebP image',
  'image/avif': 'AVIF image',
  'image/gif': 'GIF image',
  'image/svg+xml': 'SVG image',
  'video/mp4': 'MP4 video',
  'video/webm': 'WebM video',
  'application/pdf': 'PDF document',
};
const KIND_WORDS: Readonly<Record<MediaKind, string>> = {
  IMAGE: 'Image',
  VIDEO: 'Video',
  DOCUMENT: 'Document',
};

export const fileTypeLabel = (asset: Pick<MediaAssetDto, 'mimeType' | 'kind'>): string =>
  FILE_TYPES[asset.mimeType] ?? KIND_WORDS[asset.kind] ?? asset.mimeType;

/** Where a file is used (`MediaUsage.usageType`), in words. */
export const USAGE_LABELS: Readonly<Record<string, string>> = {
  PRODUCT: 'Product image',
  PRODUCT_VARIANT: 'Variant image',
  CATEGORY_ICON: 'Category icon',
  CATEGORY_BANNER: 'Category banner',
  CATEGORY_MOBILE_BANNER: 'Category mobile banner',
  COLLECTION_BANNER: 'Collection banner',
  COLLECTION_IMAGE: 'Collection image',
  BRAND_LOGO: 'Brand logo',
  ATTRIBUTE_SWATCH: 'Option swatch',
  CMS_BANNER: 'Banner',
};

export interface FlatFolder {
  id: string;
  name: string;
  depth: number;
  parentId: string | null;
  isSystem: boolean;
  mediaCount?: number;
}

interface FolderNode extends FlatFolder {
  children?: FolderNode[];
}

/** The folder tree as the API returns it, flattened depth-first for selects and lists. */
export function flattenFolders(folders: readonly FolderNode[]): FlatFolder[] {
  return folders.flatMap(({ children, ...folder }) => [
    {
      id: folder.id,
      name: folder.name,
      depth: folder.depth,
      parentId: folder.parentId,
      isSystem: folder.isSystem,
      mediaCount: folder.mediaCount,
    },
    ...flattenFolders(children ?? []),
  ]);
}
