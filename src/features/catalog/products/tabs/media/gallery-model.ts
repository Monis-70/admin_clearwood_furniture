import type { AdminVariantDto } from '@shared/types/catalogAdmin';
import type { DeviceTarget, MediaKind, MediaRole } from '@shared/enums';
import type { MediaUpdateInput, ProductMediaUpdateInput } from '@shared/schemas/media';
import type { FocalPoint, MediaAssetDto, ProductMediaItemDto } from '@shared/types/media';

import type { AttachItem } from '@/features/media/api';

/** What an added image is attached with, besides its file and role. */
type AttachFields = Omit<AttachItem, 'mediaId' | 'role' | 'position'>;

/**
 * The gallery editor keeps local edits (images added and removed, order, primary, role, alt text,
 * device, where an image is shown, the file's title and focal point) until the admin saves, then
 * sends only what changed (UX-49, lead decision L1). Nothing here decides what customers see: the
 * API's gallery resolver does.
 */

/** Mirrors MEDIA_ROLES (pinned by a test) without importing the shared enum module at runtime. */
export const ROLE_LABELS: Readonly<Record<MediaRole, string>> = {
  PRIMARY: 'Primary',
  HOVER: 'Hover',
  GALLERY: 'Gallery',
  LIFESTYLE: 'Lifestyle',
  DIMENSION_SHEET: 'Dimension sheet',
  THREE_SIXTY: '360°',
  VIDEO: 'Video',
};

/** Mirrors DEVICE_TARGETS (pinned by a test). */
export const DEVICE_LABELS: Readonly<Record<DeviceTarget, string>> = {
  ALL: 'All devices',
  MOBILE: 'Phones only',
  DESKTOP: 'Desktop only',
};

/**
 * 281913a: the roles each kind of file can fill, the backend's ROLES_BY_KIND
 * (product-media.service.ts; not in `shared`, an ask). A document is a dimension sheet, a video
 * plays as a video or a 360° view, an image fills every slot that shows a picture.
 */
export const ROLES_BY_KIND: Readonly<Record<MediaKind, readonly MediaRole[]>> = {
  IMAGE: ['PRIMARY', 'HOVER', 'GALLERY', 'LIFESTYLE', 'DIMENSION_SHEET', 'THREE_SIXTY'],
  VIDEO: ['VIDEO', 'THREE_SIXTY'],
  DOCUMENT: ['DIMENSION_SHEET'],
};

/** The role a file joins a gallery with: Primary for a gallery's first image, else its kind's. */
function firstRole(kind: MediaKind, hasPrimary: boolean): MediaRole {
  if (kind === 'DOCUMENT') return 'DIMENSION_SHEET';
  if (kind === 'VIDEO') return 'VIDEO';
  return hasPrimary ? 'GALLERY' : 'PRIMARY';
}

export interface DraftItem {
  /** The stored row's id, or `new:<mediaId>` for an image added in this draft. */
  id: string;
  mediaId: string;
  role: MediaRole;
  /** '' when the image has no product-specific alt text. */
  altText: string;
  deviceTarget: DeviceTarget;
  /** '' for every variant, `variant:<id>` or `value:<attributeValueId>`. */
  scope: string;
  /** The file's own title and focal point: shared by everything that uses the file. */
  title: string;
  focalPoint: FocalPoint | null;
  /** Added in this draft: the library file, attached on Save. */
  added?: MediaAssetDto;
  /** A stored image leaving on Save: it keeps its place, dimmed, and can be put back. */
  removed?: boolean;
}

export type Draft = readonly DraftItem[];

const NEW = 'new:';
export const isNewId = (id: string) => id.startsWith(NEW);

export function byPosition(items: readonly ProductMediaItemDto[]): ProductMediaItemDto[] {
  return [...items].sort((a, b) => a.position - b.position);
}

export function scopeOf(item: Pick<ProductMediaItemDto, 'variantId' | 'attributeValueId'>) {
  if (item.variantId) return `variant:${item.variantId}`;
  if (item.attributeValueId) return `value:${item.attributeValueId}`;
  return '';
}

export function scopeFields(scope: string): {
  variantId: string | null;
  attributeValueId: string | null;
} {
  if (scope.startsWith('variant:')) return { variantId: scope.slice(8), attributeValueId: null };
  if (scope.startsWith('value:')) return { variantId: null, attributeValueId: scope.slice(6) };
  return { variantId: null, attributeValueId: null };
}

export function toDraftItem(item: ProductMediaItemDto): DraftItem {
  return {
    id: item.id,
    mediaId: item.mediaId,
    role: item.role,
    altText: item.altText ?? '',
    deviceTarget: item.deviceTarget,
    scope: scopeOf(item),
    title: item.media.title ?? '',
    focalPoint: item.media.focalPoint,
  };
}

/**
 * The API's rows with the local edits applied. A row attached meanwhile (another admin, or this
 * draft's own save) joins at the end with its saved values, or takes the place of the added image
 * it is; a row removed meanwhile disappears.
 */
export function reconcile(draft: Draft | null, server: readonly ProductMediaItemDto[]): Draft {
  const ordered = byPosition(server);
  if (!draft) return ordered.map(toDraftItem);
  const known = new Set(ordered.map((item) => item.id));
  const byMedia = new Map(ordered.map((item) => [item.mediaId, item]));
  const kept = draft.flatMap((item): DraftItem[] => {
    if (!item.added) return known.has(item.id) ? [item] : [];
    const stored = byMedia.get(item.mediaId);
    if (!stored) return [item];
    // Attached: from now on it is the stored row, still with this draft's edits.
    return [{ ...item, id: stored.id, added: undefined }];
  });
  const keptIds = new Set(kept.map((item) => item.id));
  return [...kept, ...ordered.filter((item) => !keptIds.has(item.id)).map(toDraftItem)];
}

/** A library file as a draft image: the first image of a gallery without a primary becomes it. */
export function addImages(
  draft: Draft,
  assets: readonly MediaAssetDto[],
): { draft: Draft; added: number; already: number } {
  let next = [...draft];
  let added = 0;
  let already = 0;
  for (const asset of assets) {
    const present = next.find((item) => item.mediaId === asset.id);
    if (present?.removed) {
      next = next.map((item) => (item === present ? { ...item, removed: false } : item));
      added += 1;
      continue;
    }
    if (present) {
      already += 1;
      continue;
    }
    const primary = next.some((item) => item.role === 'PRIMARY' && !item.removed);
    next.push({
      id: `${NEW}${asset.id}`,
      mediaId: asset.id,
      role: firstRole(asset.kind, primary),
      altText: '',
      deviceTarget: 'ALL',
      scope: '',
      title: asset.title ?? '',
      focalPoint: asset.focalPoint,
      added: asset,
    });
    added += 1;
  }
  return { draft: next, added, already };
}

/** An image added in this draft just leaves it; a stored one is marked to leave on Save. */
export function removeImage(draft: Draft, id: string): Draft {
  return draft.flatMap((item) => {
    if (item.id !== id) return [item];
    return item.added ? [] : [{ ...item, removed: true }];
  });
}

export function restoreImage(draft: Draft, id: string): Draft {
  return draft.map((item) => (item.id === id ? { ...item, removed: false } : item));
}

/** The row an added image will be, for the screens that show stored rows. */
export function shownItem(
  item: DraftItem,
  stored: ProductMediaItemDto | undefined,
): ProductMediaItemDto | undefined {
  if (stored) return stored;
  if (!item.added) return undefined;
  return {
    id: item.id,
    mediaId: item.mediaId,
    role: item.role,
    position: -1,
    altText: null,
    deviceTarget: 'ALL',
    attributeValueId: null,
    variantId: null,
    media: item.added,
  };
}

export function moveItem(draft: Draft, from: number, to: number): Draft {
  if (from === to || from < 0 || to < 0 || from >= draft.length || to >= draft.length) return draft;
  const next = [...draft];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** Only one primary: the API demotes the previous one to Gallery, and so does the draft. */
export function patchItem(draft: Draft, id: string, change: Partial<Omit<DraftItem, 'id'>>): Draft {
  return draft.map((item) => {
    if (item.id === id) return { ...item, ...change };
    if (change.role === 'PRIMARY' && item.role === 'PRIMARY') return { ...item, role: 'GALLERY' };
    return item;
  });
}

export interface SavePlan {
  /** Images added in the draft, in its order, attached with the role and fields they have here. */
  attach: { id: string; mediaId: string; role: MediaRole; fields: AttachFields }[];
  /** Stored rows leaving the gallery. */
  detach: string[];
  /** Item changes; a promotion to Primary is sent last so the API's demotion cannot undo it. */
  items: { id: string; patch: ProductMediaUpdateInput }[];
  assets: { mediaId: string; patch: MediaUpdateInput }[];
  /**
   * The draft ids in the order to save (`new:` ids resolve once attached), or null when it is where
   * the API puts them anyway: stored rows in place, added ones at the end.
   */
  reorder: string[] | null;
}

const sameFocal = (a: FocalPoint | null, b: FocalPoint | null) =>
  a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y);

function assetPatch(
  item: DraftItem,
  file: Pick<MediaAssetDto, 'title' | 'focalPoint'>,
): MediaUpdateInput | null {
  const asset: MediaUpdateInput = {};
  const title = item.title.trim();
  if (title !== (file.title ?? '')) asset.title = title || null;
  if (!sameFocal(item.focalPoint, file.focalPoint)) asset.focalPoint = item.focalPoint;
  return Object.keys(asset).length > 0 ? asset : null;
}

export function planSave(server: readonly ProductMediaItemDto[], draft: Draft): SavePlan {
  const saved = new Map(server.map((item) => [item.id, item]));
  const attach: SavePlan['attach'] = [];
  const detach: string[] = [];
  const items: SavePlan['items'] = [];
  const promotions: SavePlan['items'] = [];
  const assets: SavePlan['assets'] = [];
  for (const item of draft) {
    if (item.added) {
      const altText = item.altText.trim();
      attach.push({
        id: item.id,
        mediaId: item.mediaId,
        role: item.role,
        fields: {
          ...(altText ? { altText } : {}),
          deviceTarget: item.deviceTarget,
          ...scopeFields(item.scope),
        },
      });
      const asset = assetPatch(item, item.added);
      if (asset) assets.push({ mediaId: item.mediaId, patch: asset });
      continue;
    }
    const before = saved.get(item.id);
    if (!before) continue;
    if (item.removed) {
      detach.push(item.id);
      continue;
    }
    const patch: ProductMediaUpdateInput = {};
    if (item.role !== before.role) patch.role = item.role;
    const altText = item.altText.trim();
    if (altText !== (before.altText ?? '')) patch.altText = altText || null;
    if (item.deviceTarget !== before.deviceTarget) patch.deviceTarget = item.deviceTarget;
    if (item.scope !== scopeOf(before)) Object.assign(patch, scopeFields(item.scope));
    if (Object.keys(patch).length > 0) {
      (patch.role === 'PRIMARY' ? promotions : items).push({ id: item.id, patch });
    }
    const asset = assetPatch(item, before.media);
    if (asset) assets.push({ mediaId: before.mediaId, patch: asset });
  }
  const staying = draft.filter((item) => !item.removed && (item.added || saved.has(item.id)));
  const desired = staying.map((item) => item.id);
  const placed = [
    ...byPosition(server)
      .filter((item) => desired.includes(item.id))
      .map((item) => item.id),
    ...staying.filter((item) => item.added).map((item) => item.id),
  ];
  const reordered = desired.some((id, index) => placed[index] !== id);
  return {
    attach,
    detach,
    items: [...items, ...promotions],
    assets,
    reorder: reordered ? desired : null,
  };
}

export function changeCount(plan: SavePlan): number {
  return (
    plan.attach.length +
    plan.detach.length +
    plan.items.length +
    plan.assets.length +
    (plan.reorder ? 1 : 0)
  );
}

export interface ScopeOption {
  value: string;
  label: string;
}

/**
 * Where an image can be shown: every variant, one variant of this product, or one option value
 * (such as a colour) that this product's variants use. Nothing from another product is offered.
 */
export function scopeOptions(
  variants: readonly AdminVariantDto[],
  attributes: readonly {
    id: string;
    name: string;
    position: number;
    values: readonly { id: string; label: string }[];
  }[],
): { variants: ScopeOption[]; values: ScopeOption[] } {
  const used = new Map<string, Set<string>>();
  for (const variant of variants) {
    for (const value of variant.attributeValues) {
      const set = used.get(value.attributeId) ?? new Set<string>();
      set.add(value.attributeValueId);
      used.set(value.attributeId, set);
    }
  }
  const values = [...attributes]
    .filter((attribute) => used.has(attribute.id))
    .sort((a, b) => a.position - b.position)
    .flatMap((attribute) =>
      attribute.values
        .filter((value) => used.get(attribute.id)!.has(value.id))
        .map((value) => ({
          value: `value:${value.id}`,
          label: `${attribute.name}: ${value.label}`,
        })),
    );
  return {
    variants: variants.map((variant) => ({
      value: `variant:${variant.id}`,
      label: variant.name ?? variant.sku,
    })),
    values,
  };
}

export function scopeLabel(
  scope: string,
  options: { variants: ScopeOption[]; values: ScopeOption[] },
): string {
  if (!scope) return 'All variants';
  const match = [...options.variants, ...options.values].find((option) => option.value === scope);
  if (match) return scope.startsWith('variant:') ? `Variant: ${match.label}` : match.label;
  return scope.startsWith('variant:') ? 'One variant' : 'One option value';
}
