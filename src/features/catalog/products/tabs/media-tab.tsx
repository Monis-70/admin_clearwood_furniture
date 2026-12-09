'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, ImagePlus, Images, TriangleAlert } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, type DragEvent } from 'react';

import type { AdminProductDetailDto } from '@shared/types/catalogAdmin';
import type { MediaAssetDto, ProductMediaItemDto } from '@shared/types/media';

import { useRefusalFocus } from '@/components/patterns/form/field-refusal';
import { FormAlert } from '@/components/patterns/form/form-alert';
import { useUnsavedChangesGuard } from '@/components/patterns/form/use-unsaved-changes-guard';
import { EmptyState, ErrorState } from '@/components/patterns/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/surface';
import { mediaRoutes } from '@/lib/api/routes/media';
import { isApiError } from '@/lib/api/errors';
import { formatCount } from '@/lib/format/datetime';
import { notifyError, notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';
import { mapServerErrors } from '@/lib/validation/server-errors';

import { mediaApi, mediaKeys, renditionUrl } from '@/features/media/api';
import { FileGlyph } from '@/features/media/media-thumb';
import { UploadDropzone, UploadPanel } from '@/features/media/upload-panel';
import {
  describeTypes,
  fileProblem,
  productImageProblem,
  type UploadItem,
} from '@/features/media/upload-queue';

import { catalogKeys } from '../../api';
import { useAttributeOptions } from '../../lookups';
import { productKeys } from '../api';

import { CustomerView } from './media/customer-view';
import { GALLERY_DRAG_TYPE, GalleryCard } from './media/gallery-card';
import {
  ROLE_LABELS,
  addImages,
  changeCount,
  isNewId,
  moveItem,
  patchItem,
  planSave,
  reconcile,
  removeImage,
  restoreImage,
  scopeLabel,
  scopeOptions,
  shownItem,
  type Draft,
  type DraftItem,
} from './media/gallery-model';
import { useProductUploads, type PlaceState } from './media/use-product-uploads';

const MediaPicker = dynamic(
  () => import('@/features/media/media-picker').then((m) => m.MediaPicker),
  { ssr: false },
);
const ImagePreviewDialog = dynamic(
  () => import('./media/image-preview-dialog').then((m) => m.ImagePreviewDialog),
  { ssr: false },
);
const ImageDetailsSheet = dynamic(
  () => import('./media/image-details-sheet').then((m) => m.ImageDetailsSheet),
  { ssr: false },
);
const DeleteFileDialog = dynamic(
  () => import('./media/delete-file-dialog').then((m) => m.DeleteFileDialog),
  { ssr: false },
);

/** Media & Gallery: the images customers see, their order, the primary image and per-variant use. */
export function MediaTab({ product }: { product: AdminProductDetailDto }) {
  const { canCall } = usePermissions();
  const canManage = canCall(mediaRoutes.productMedia) && !product.deletedAt;
  if (!canManage) return <ReadOnlyGallery product={product} />;
  return <ManagedGallery product={product} />;
}

function Intro() {
  return (
    <div>
      <h2 id="gallery-heading" className="text-base font-semibold">
        Media &amp; Gallery
      </h2>
      <p className="text-sm text-muted-foreground">
        These are the images customers will see. The primary image appears on product cards and in
        search; images can be limited to one variant or option value.
      </p>
    </div>
  );
}

function ReadOnlyGallery({ product }: { product: AdminProductDetailDto }) {
  const items = [...product.media].sort((a, b) => a.position - b.position);
  return (
    <section aria-labelledby="gallery-heading" className="flex flex-col gap-4">
      <Intro />
      {items.length === 0 ? (
        <EmptyState
          icon={ImagePlus}
          title="No images yet"
          description="Your role can view the gallery but not change it."
        />
      ) : (
        <ul
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
          aria-label="Product images"
        >
          {items.map((item) => (
            <li key={item.id} className="overflow-hidden rounded-md border">
              <ReadOnlyThumb url={item.url} role={item.role} />
              <p className="px-2 py-1 text-xs">
                {ROLE_LABELS[item.role as keyof typeof ROLE_LABELS] ?? item.role}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The read-only gallery's rows carry no file kind (an ask), so a VIDEO row shows the video glyph
 * (only a video fills it) and any other file the browser cannot show as an image falls back to a
 * glyph (0272fea): never a broken image.
 */
function ReadOnlyThumb({ url, role }: { url: string; role: string }) {
  const [file, setFile] = useState(role === 'VIDEO');
  if (file) {
    return (
      <FileGlyph
        kind={role === 'VIDEO' || role === 'THREE_SIXTY' ? 'VIDEO' : 'DOCUMENT'}
        label={role === 'VIDEO' || role === 'THREE_SIXTY' ? 'Video' : 'Document'}
        className="aspect-square w-full"
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/no-noninteractive-element-interactions -- static export (no image optimiser); onError is the load failure, not an interaction
    <img
      src={url}
      alt=""
      className="aspect-square w-full bg-muted object-cover"
      loading="lazy"
      onError={() => setFile(true)}
    />
  );
}

type Dialog =
  | { kind: 'picker' }
  | { kind: 'preview'; index: number }
  | { kind: 'details'; id: string }
  | { kind: 'delete-file'; id: string }
  | null;

function ManagedGallery({ product }: { product: AdminProductDetailDto }) {
  const queryClient = useQueryClient();
  const { canCall } = usePermissions();
  const canUpload = canCall(mediaRoutes.upload);
  const canBrowse = canCall(mediaRoutes.list);
  const canEditFile = canCall(mediaRoutes.update);
  const canDeleteFile = canCall(mediaRoutes.remove);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // 281913a: the file being saved when a refusal came, so a refused role shows on its card.
  const saving = useRef<string | null>(null);
  const [refusedId, setRefusedId] = useState<string | null>(null);

  const gallery = useQuery({
    queryKey: mediaKeys.product(product.id),
    queryFn: ({ signal }) => mediaApi.productMedia(product.id, signal),
    ...cachePolicy.detail,
  });
  const config = useQuery({
    queryKey: mediaKeys.config(),
    queryFn: ({ signal }) => mediaApi.config(signal),
    enabled: canCall(mediaRoutes.config),
    ...cachePolicy.config,
  });
  const attributes = useAttributeOptions();

  const server = gallery.data ?? [];
  const view = reconcile(draft, server);
  const byId = new Map(server.map((item) => [item.id, item]));
  const plan = planSave(server, view);
  const changes = changeCount(plan);
  const dirty = changes > 0;
  const scopes = scopeOptions(product.variants, attributes.data ?? []);
  // Uploads finish between renders: they join the draft as it is then, never a stale copy.
  const latest = useRef({ view, server });
  useEffect(() => {
    latest.current = { view, server };
  });

  /** Everything that shows this product's images reloads from the API; nothing is patched by hand. */
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: mediaKeys.all }),
      queryClient.invalidateQueries({ queryKey: productKeys.detail(product.id) }),
      queryClient.invalidateQueries({ queryKey: catalogKeys.all }),
    ]);

  const limits = config.data;
  const allowedMime = limits?.allowedImageMime ?? [];
  const minSide = limits?.minProductImageDimension ?? 0;
  const uploads = useProductUploads({
    validate: (file) =>
      limits ? fileProblem(file, { allowedMime, maxUploadSizeMb: limits.maxUploadSizeMb }) : null,
    inspect: (file) => productImageProblem(file, minSide),
    onReady: (asset) => {
      if (latest.current.view.some((item) => item.mediaId === asset.id && !item.removed)) {
        return 'already';
      }
      setDraft((current) => addImages(reconcile(current, latest.current.server), [asset]).draft);
      return 'added';
    },
  });

  useUnsavedChangesGuard(
    dirty || uploads.busy,
    dirty
      ? 'The gallery has unsaved changes. Leave this page and lose them?'
      : 'Images are still uploading. Leave this page and stop them?',
  );

  const addFiles = (files: File[]) => {
    const max = limits?.maxUploadFiles ?? files.length;
    const taken = files.slice(0, max);
    const { duplicates } = uploads.queue.add(taken);
    const messages = [
      files.length > max
        ? `Only the first ${max} files were added: up to ${max} can be chosen at a time.`
        : null,
      duplicates.length > 0
        ? `${formatCount(duplicates.length, 'file was', 'files were')} already in the upload list.`
        : null,
    ].filter(Boolean);
    setNotice(messages.length > 0 ? messages.join(' ') : null);
  };

  const edit = (id: string, change: Partial<Omit<DraftItem, 'id'>>) =>
    setDraft(patchItem(view, id, change));
  const move = (from: number, to: number) => setDraft(moveItem(view, from, to));

  const save = useMutation({
    // In the API's order: attach, detach, the files' own fields, the rows' fields (a promotion to
    // Primary last), then the order. A refusal stops there; what came before it is stored.
    mutationFn: async () => {
      for (const entry of plan.attach) {
        saving.current = entry.id;
        try {
          await mediaApi.attach(product.id, [
            { mediaId: entry.mediaId, role: entry.role, ...entry.fields },
          ]);
        } catch (error) {
          // Attached meanwhile (another admin): it is in the gallery already.
          if (!(isApiError(error) && error.status === 409)) throw error;
        }
      }
      saving.current = null;
      for (const id of plan.detach) await mediaApi.detach(product.id, id);
      for (const asset of plan.assets) await mediaApi.update(asset.mediaId, asset.patch);
      for (const item of plan.items) {
        saving.current = item.id;
        await mediaApi.updateItem(product.id, item.id, item.patch);
      }
      saving.current = null;
      if (!plan.reorder) return;
      // Added images have ids only now: read them back by their file.
      const stored = await mediaApi.productMedia(product.id);
      const byMedia = new Map(stored.map((item) => [item.mediaId, item.id]));
      const ids = plan.reorder.flatMap(
        (id) => (isNewId(id) ? byMedia.get(id.slice('new:'.length)) : id) ?? [],
      );
      await mediaApi.reorder(
        product.id,
        ids.map((id, position) => ({ id, position })),
      );
    },
    onSuccess: async () => {
      await refresh();
      setDraft(null);
      notifySuccess('Gallery saved');
    },
    // What was applied before a refusal is saved; the rest stays as unsaved changes.
    onError: () => {
      setRefusedId(saving.current);
      void refresh();
    },
  });
  // MEDIA_KIND_NOT_ALLOWED names the role (`items.0.role` attaching, `role` editing): its words
  // show on that file's card and in its details, and focus goes to its details button.
  const roleWords = (() => {
    const fields = mapServerErrors(save.error)?.fields;
    return fields?.['items.0.role'] ?? fields?.role ?? null;
  })();
  const roleRefusal = roleWords && refusedId ? { id: refusedId, words: roleWords } : null;
  useRefusalFocus(save.error, roleRefusal ? `gallery-details-${roleRefusal.id}` : null);

  /** Library files join the draft; they are attached when the gallery is saved. */
  const choose = (assets: MediaAssetDto[]) => {
    const result = addImages(view, assets);
    setDraft(result.draft);
    setDialog(null);
    setNotice(
      [
        result.added > 0
          ? `${formatCount(result.added, 'image')} added: save the gallery to keep ${result.added === 1 ? 'it' : 'them'}.`
          : null,
        result.already > 0
          ? `${formatCount(result.already, 'image was', 'images were')} already in this gallery.`
          : null,
      ]
        .filter(Boolean)
        .join(' '),
    );
  };

  const restoreFile = useMutation({
    mutationFn: (item: ProductMediaItemDto) => mediaApi.restore(item.mediaId),
    onSuccess: async () => {
      await refresh();
      notifySuccess('File restored', 'Customers see it again.');
    },
    onError: (error) => notifyError(error, 'Could not restore the file'),
  });

  const onDragStart = (index: number) => (event: DragEvent) => {
    event.dataTransfer.setData(GALLERY_DRAG_TYPE, String(index));
    event.dataTransfer.effectAllowed = 'move';
    const card = (event.currentTarget as HTMLElement).closest('li');
    if (card) event.dataTransfer.setDragImage(card, 24, 24);
    setDragFrom(index);
  };
  const onDragOver = (index: number) => (event: DragEvent) => {
    if (!event.dataTransfer.types.includes(GALLERY_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dropAt !== index) setDropAt(index);
  };
  const onDrop = (index: number) => (event: DragEvent) => {
    if (!event.dataTransfer.types.includes(GALLERY_DRAG_TYPE)) return;
    event.preventDefault();
    const from = Number(event.dataTransfer.getData(GALLERY_DRAG_TYPE));
    if (Number.isInteger(from)) move(from, index);
    setDragFrom(null);
    setDropAt(null);
  };
  const onDragEnd = () => {
    setDragFrom(null);
    setDropAt(null);
  };

  const uploadExtra = (item: UploadItem) =>
    item.status === 'done' ? (
      <PlaceStatus
        item={item}
        state={uploads.placed[item.id]}
        onUseExisting={() => uploads.addExisting(item)}
      />
    ) : null;

  const entries = view.flatMap((draftItem) => {
    const item = shownItem(draftItem, byId.get(draftItem.id));
    return item ? [{ item, draft: draftItem, scope: scopeLabel(draftItem.scope, scopes) }] : [];
  });
  const staying = entries.filter((entry) => !entry.draft.removed);
  const dialogItem =
    dialog && 'id' in dialog ? entries.find((entry) => entry.item.id === dialog.id) : undefined;
  const changedIds = new Set([
    ...plan.items.map((entry) => entry.id),
    ...plan.assets.flatMap((asset) =>
      server.filter((item) => item.mediaId === asset.mediaId).map((item) => item.id),
    ),
  ]);
  const primaryMissing = !staying.some((entry) => entry.draft.role === 'PRIMARY');

  return (
    <section aria-labelledby="gallery-heading" className="flex flex-col gap-4">
      <Intro />

      <GallerySummary
        count={staying.length}
        primaryMissing={primaryMissing}
        scoped={staying.filter((entry) => entry.draft.scope !== '').length}
        notReady={
          staying.filter(({ item }) => item.media.deletedAt || item.media.status !== 'READY').length
        }
      />

      <div
        role="group"
        aria-label="Add images"
        className="flex flex-col gap-3 sm:flex-row sm:items-stretch"
      >
        {canUpload ? (
          <UploadDropzone
            className="flex-1"
            accept={allowedMime.length > 0 ? allowedMime.join(',') : 'image/*'}
            onFiles={addFiles}
            hint={
              limits
                ? [
                    describeTypes(allowedMime),
                    `up to ${limits.maxUploadSizeMb} MB each`,
                    `${limits.maxUploadFiles} at a time`,
                    minSide > 0 ? `at least ${minSide} px on the shortest side` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : undefined
            }
          />
        ) : null}
        {canBrowse ? (
          <div className="flex items-center justify-center rounded-lg border p-4 sm:w-56">
            <Button type="button" variant="outline" onClick={() => setDialog({ kind: 'picker' })}>
              <Images aria-hidden />
              Select from media library
            </Button>
          </div>
        ) : null}
      </div>
      {notice ? (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      ) : null}

      <UploadPanel state={uploads.state} queue={uploads.queue} extra={uploadExtra} />

      {gallery.isPending ? (
        <div
          className="grid grid-cols-2 gap-3 sm:grid-cols-3"
          role="status"
          aria-label="Loading gallery"
        >
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="aspect-square" />
          ))}
        </div>
      ) : gallery.error ? (
        <ErrorState error={gallery.error} onRetry={() => void gallery.refetch()} />
      ) : view.length === 0 ? (
        uploads.state.items.length === 0 ? (
          <EmptyState
            icon={ImagePlus}
            title="No images yet"
            description="A product needs a primary image before it can be published. The first image you add becomes the primary image."
          />
        ) : null
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            <span className="hidden sm:inline">
              Drag an image by its handle to reorder, or use the arrows.{' '}
            </span>
            <span className="sm:hidden">Use the arrows to reorder. </span>
            Changes stay unsaved until you choose Save gallery.
          </p>
          <ol
            className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-3"
            aria-label="Product images in display order"
          >
            {entries.map(({ item, draft: draftItem, scope }, index) => (
              <GalleryCard
                key={item.id}
                item={item}
                draft={draftItem}
                index={index}
                total={entries.length}
                scope={scope}
                changed={changedIds.has(item.id)}
                added={Boolean(draftItem.added)}
                removed={Boolean(draftItem.removed)}
                dragging={dragFrom === index}
                dropTarget={dropAt === index && dragFrom !== null && dragFrom !== index}
                canDeleteFile={canDeleteFile && !draftItem.added}
                roleRefusal={roleRefusal?.id === item.id ? roleRefusal.words : null}
                onChange={(change) => edit(item.id, change)}
                onMove={(to) => move(index, to)}
                onPreview={() => setDialog({ kind: 'preview', index })}
                onDetails={() => setDialog({ kind: 'details', id: item.id })}
                onRemove={() => {
                  setDraft(removeImage(view, item.id));
                  setNotice(
                    draftItem.added
                      ? `${item.media.originalName} taken out of the gallery again.`
                      : `${item.media.originalName} leaves this product when the gallery is saved.`,
                  );
                }}
                onRestore={() => {
                  setDraft(restoreImage(view, item.id));
                  setNotice(`${item.media.originalName} stays in the gallery.`);
                }}
                onDeleteFile={() => setDialog({ kind: 'delete-file', id: item.id })}
                onRestoreFile={() => restoreFile.mutate(item)}
                onDragStart={onDragStart(index)}
                onDragEnd={onDragEnd}
                onDragOver={onDragOver(index)}
                onDrop={onDrop(index)}
              />
            ))}
          </ol>
        </>
      )}

      {dirty || save.isPending || save.error ? (
        <div className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-2 border-t bg-background px-1 py-3">
          <FormAlert error={roleRefusal ? null : save.error} />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span role="status" className="mr-auto text-sm text-muted-foreground">
              {dirty
                ? `${formatCount(changes, 'unsaved gallery change')}`
                : 'All gallery changes saved'}
            </span>
            <Button
              type="button"
              variant="ghost"
              disabled={!dirty || save.isPending}
              onClick={() => {
                setDraft(null);
                save.reset();
              }}
            >
              Discard
            </Button>
            <Button
              type="button"
              loading={save.isPending}
              disabled={!dirty}
              onClick={() => save.mutate()}
            >
              Save gallery
            </Button>
          </div>
        </div>
      ) : null}

      <CustomerView product={product} scopes={scopes} unsaved={dirty} />

      {dialog?.kind === 'picker' ? (
        <MediaPicker
          title={`Select files for ${product.name}`}
          // 281913a: a PDF can be a dimension sheet and a video a video, so every kind is listed.
          kinds="any"
          attachedIds={new Set(staying.map((entry) => entry.item.mediaId))}
          minSide={minSide}
          onClose={() => setDialog(null)}
          busy={false}
          onChoose={choose}
        />
      ) : null}
      {dialog?.kind === 'preview' ? (
        <ImagePreviewDialog
          entries={entries}
          index={Math.min(dialog.index, entries.length - 1)}
          onIndexChange={(index) => setDialog({ kind: 'preview', index })}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'details' && dialogItem ? (
        <ImageDetailsSheet
          item={dialogItem.item}
          draft={dialogItem.draft}
          index={entries.indexOf(dialogItem)}
          scopes={scopes}
          canEditFile={canEditFile}
          roleRefusal={roleRefusal?.id === dialogItem.item.id ? roleRefusal.words : null}
          onChange={(change) => edit(dialogItem.item.id, change)}
          onClose={() => setDialog(null)}
        />
      ) : null}

      {dialog?.kind === 'delete-file' && dialogItem ? (
        <DeleteFileDialog
          item={dialogItem.item}
          productId={product.id}
          variantIds={new Set(product.variants.map((variant) => variant.id))}
          onDone={() => void refresh()}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </section>
  );
}

function GallerySummary({
  count,
  primaryMissing,
  scoped,
  notReady,
}: {
  count: number;
  primaryMissing: boolean;
  scoped: number;
  notReady: number;
}) {
  return (
    <ul aria-label="Gallery status" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      <li className="flex items-center gap-1.5">
        {primaryMissing ? (
          <TriangleAlert aria-hidden className="size-4 text-warning" />
        ) : (
          <CircleCheck aria-hidden className="size-4 text-success" />
        )}
        {primaryMissing ? 'No primary image' : 'Primary image set'}
      </li>
      <li className="flex items-center gap-1.5">
        {count >= 3 ? (
          <CircleCheck aria-hidden className="size-4 text-success" />
        ) : (
          <TriangleAlert aria-hidden className="size-4 text-warning" />
        )}
        {formatCount(count, 'image')}
        {count < 3 ? ' (3 or more recommended)' : ''}
      </li>
      {scoped > 0 ? <li>{formatCount(scoped, 'image')} for one variant or option</li> : null}
      {notReady > 0 ? (
        <li className="flex items-center gap-1.5 text-warning">
          <TriangleAlert aria-hidden className="size-4" />
          {formatCount(notReady, 'image')} processing or in the trash
        </li>
      ) : null}
    </ul>
  );
}

function PlaceStatus({
  item,
  state,
  onUseExisting,
}: {
  item: UploadItem;
  state: PlaceState | undefined;
  onUseExisting(): void;
}) {
  if (state === 'added') {
    return (
      <p className="flex items-center gap-1 text-xs text-success">
        <CircleCheck aria-hidden className="size-3.5" />
        In the media library; joins this product when the gallery is saved
      </p>
    );
  }
  if (state === 'already') {
    return <p className="text-xs text-muted-foreground">Already in this gallery.</p>;
  }
  if (!item.deduplicated || !item.asset) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- static export: no image optimiser */}
      <img
        src={renditionUrl(item.asset, 120)}
        alt=""
        className="size-8 rounded bg-muted object-cover"
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={`Use existing image for ${item.file.name}`}
        onClick={onUseExisting}
      >
        Use existing image
      </Button>
    </div>
  );
}
