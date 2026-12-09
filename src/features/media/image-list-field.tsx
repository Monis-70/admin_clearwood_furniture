'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Images, Trash2, Upload } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useId, useRef, useState } from 'react';
import { useController, useFormContext, type FieldPath, type FieldValues } from 'react-hook-form';

import { GuardedButton } from '@/components/patterns/guarded-button';
import { Button } from '@/components/ui/button';
import { mediaRoutes } from '@/lib/api/routes/media';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { mediaApi, mediaKeys, renditionUrl } from './api';
import { useImageUpload } from './image-field';
import { FileGlyph } from './media-thumb';
import { describeTypes } from './upload-queue';

const MediaPicker = dynamic(() => import('./media-picker').then((m) => m.MediaPicker), {
  ssr: false,
});

/**
 * Several images of a record (store photos, testimonial pictures), kept in order as media ids.
 * Upload new files or choose from the library; nothing is linked until the form is saved.
 */
export function ImageListField<T extends FieldValues>({
  name,
  label,
  description,
  max,
}: {
  name: FieldPath<T>;
  label: string;
  description?: string;
  max: number;
}) {
  const { field } = useController<T>({ name });
  const { getValues } = useFormContext<T>();
  const ids = (field.value as string[] | undefined) ?? [];
  const editable = !field.disabled;
  const base = useId();
  const input = useRef<HTMLInputElement>(null);
  const [picking, setPicking] = useState(false);
  const { types, config, progress, problem, setProblem, upload } = useImageUpload(editable);
  const [note, setNote] = useState<string | null>(null);
  const full = ids.length >= max;
  const busy = progress !== null;

  const add = (more: string[]) => {
    // An upload resolves later: read the list as it is now, not as it was when it started.
    const current = (getValues(name) as string[] | undefined) ?? [];
    const fresh = more.filter((id) => !current.includes(id));
    const room = max - current.length;
    setNote(
      fresh.length > room ? `Only ${max} images fit: the first ${room} chosen were added.` : null,
    );
    field.onChange([...current, ...fresh.slice(0, room)]);
  };
  const move = (index: number, by: -1 | 1) => {
    const next = [...ids];
    const [id] = next.splice(index, 1);
    next.splice(index + by, 0, id!);
    field.onChange(next);
  };

  return (
    <fieldset
      className="flex flex-col gap-2"
      aria-describedby={description ? `${base}-description` : undefined}
    >
      <legend className="text-sm font-medium">
        {label}
        <span className="font-normal text-muted-foreground">
          {' '}
          ({ids.length} of {max})
        </span>
      </legend>
      {description ? (
        <p id={`${base}-description`} className="-mt-1 text-xs text-muted-foreground">
          {description}
        </p>
      ) : null}
      {ids.length === 0 ? (
        <p className="text-sm text-muted-foreground">No images yet.</p>
      ) : (
        <ol aria-label={label} className="flex flex-col divide-y rounded-md border">
          {ids.map((id, index) => (
            <ImageRow
              key={id}
              id={id}
              index={index}
              count={ids.length}
              editable={editable}
              onMove={(by) => move(index, by)}
              onRemove={() => {
                setNote(null);
                field.onChange(ids.filter((other) => other !== id));
              }}
            />
          ))}
        </ol>
      )}
      {editable && !full ? (
        <div className="flex flex-wrap gap-2">
          <GuardedButton
            type="button"
            size="sm"
            variant="outline"
            endpoint={mediaRoutes.upload}
            loading={busy}
            onClick={() => input.current?.click()}
          >
            <Upload aria-hidden />
            Upload image
          </GuardedButton>
          <GuardedButton
            type="button"
            size="sm"
            variant="outline"
            endpoint={mediaRoutes.list}
            disabled={busy}
            onClick={() => setPicking(true)}
          >
            <Images aria-hidden />
            Choose from library
          </GuardedButton>
        </div>
      ) : null}
      {editable && !full ? (
        <p className="text-xs text-muted-foreground">
          {describeTypes(types)}
          {config ? `, up to ${config.maxUploadSizeMb} MB` : ''}.
        </p>
      ) : null}
      {busy ? (
        <p role="status" className="text-xs text-muted-foreground">
          Uploading… {progress}%
        </p>
      ) : null}
      {note ? (
        <p role="status" className="text-xs text-muted-foreground">
          {note}
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="text-xs text-destructive">
          <span className="font-medium">{problem.title}.</span> {problem.message}
        </p>
      ) : null}
      <input
        ref={input}
        type="file"
        accept={types.join(',')}
        aria-label={`Upload to ${label.toLowerCase()}`}
        tabIndex={-1}
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file).then((id) => (id ? add([id]) : undefined));
        }}
      />
      {picking ? (
        <MediaPicker
          title={`Add to ${label.toLowerCase()}`}
          attachedIds={new Set(ids)}
          onClose={() => setPicking(false)}
          onChoose={(assets) => {
            setProblem(null);
            add(assets.map((asset) => asset.id));
            setPicking(false);
          }}
        />
      ) : null}
    </fieldset>
  );
}

/** One image of the list; its buttons name it by its title once read (UX-55). */
function ImageRow({
  id,
  index,
  count,
  editable,
  onMove,
  onRemove,
}: {
  id: string;
  index: number;
  count: number;
  editable: boolean;
  onMove(by: -1 | 1): void;
  onRemove(): void;
}) {
  const { canCall } = usePermissions();
  const asset = useQuery({
    queryKey: mediaKeys.asset(id),
    queryFn: ({ signal }) => mediaApi.get(id, signal),
    enabled: canCall(mediaRoutes.get),
    ...cachePolicy.detail,
  });
  const title = asset.data ? (asset.data.title ?? asset.data.originalName) : null;
  const name = title ?? (asset.error ? 'Image not found' : `Image ${index + 1}`);
  const itemName = title ?? `image ${index + 1}`;
  return (
    <li className="flex items-center gap-3 px-2 py-2">
      <span className="size-12 shrink-0 overflow-hidden rounded border bg-muted/40">
        {asset.data?.kind === 'IMAGE' ? (
          // eslint-disable-next-line @next/next/no-img-element -- static export: no image optimiser
          <img
            src={renditionUrl(asset.data, 200)}
            alt={asset.data.altText ?? ''}
            className="size-full object-cover"
          />
        ) : asset.data ? (
          <FileGlyph kind={asset.data.kind} label="" className="size-full p-0" />
        ) : null}
      </span>
      <span className="min-w-0 flex-1 text-sm">
        <span className="block truncate">{name}</span>
        {asset.data && asset.data.kind !== 'IMAGE' ? (
          // 281913a: a document or a video in an image slot resolves to nothing.
          <span className="block text-xs text-warning">
            Not an image: customers see nothing here. Choose an image.
          </span>
        ) : null}
      </span>
      {editable ? (
        <span className="flex shrink-0">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Move ${itemName} up`}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ArrowUp aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Move ${itemName} down`}
            disabled={index === count - 1}
            onClick={() => onMove(1)}
          >
            <ArrowDown aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Remove ${itemName}`}
            onClick={onRemove}
          >
            <Trash2 aria-hidden />
          </Button>
        </span>
      ) : null}
    </li>
  );
}
