'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImageOff, Images, Upload, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useId, useRef, useState } from 'react';
import { useController, type FieldPath, type FieldValues } from 'react-hook-form';

import type { MediaAssetDto } from '@shared/types/media';

import { GuardedButton } from '@/components/patterns/guarded-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/surface';
import { mediaUpdateLimits } from '@/config/limits/media';
import { describeError } from '@/lib/api/error-messages';
import { mediaRoutes } from '@/lib/api/routes/media';
import { notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';
import { cn } from '@/lib/utils';

import { mediaApi, mediaKeys, renditionUrl } from './api';
import { FileGlyph } from './media-thumb';
import { fileTypeLabel } from './model';
import { describeTypes, fileProblem, uploadRefusal } from './upload-queue';

const MediaPicker = dynamic(() => import('./media-picker').then((m) => m.MediaPicker), {
  ssr: false,
});

/** Until `/media/config` answers; the API checks the real limits either way. */
const FALLBACK_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** One image file into the library, checked against `/media/config` first; resolves its id. */
export function useImageUpload(enabled: boolean) {
  const { canCall } = usePermissions();
  const [progress, setProgress] = useState<number | null>(null);
  const [problem, setProblem] = useState<{ title: string; message: string } | null>(null);
  const config = useQuery({
    queryKey: mediaKeys.config(),
    queryFn: ({ signal }) => mediaApi.config(signal),
    enabled: enabled && canCall(mediaRoutes.upload),
    ...cachePolicy.reference,
  });
  const types = config.data?.allowedImageMime ?? FALLBACK_TYPES;

  const upload = async (file: File): Promise<string | null> => {
    setProblem(null);
    const refusal = fileProblem(file, {
      allowedMime: types,
      maxUploadSizeMb: config.data?.maxUploadSizeMb ?? Number.POSITIVE_INFINITY,
    });
    if (refusal) {
      setProblem({ title: 'This file cannot be used', message: refusal });
      return null;
    }
    setProgress(0);
    try {
      const result = await mediaApi.uploadOne(file, {
        onProgress: ({ loaded, total }) =>
          setProgress(total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0),
      });
      return result.media.id;
    } catch (error) {
      setProblem(uploadRefusal(file, error));
      return null;
    } finally {
      setProgress(null);
    }
  };

  return { types, config: config.data, progress, problem, setProblem, upload };
}

/**
 * One image of a record (a category banner, a collection image…), kept as its media id. Upload a
 * new file or choose one from the library: the file joins the library at once, and the record
 * uses it once the form is saved.
 */
export function ImageField<T extends FieldValues>({
  name,
  ...props
}: Omit<ImagePickerProps, 'value' | 'onChange' | 'disabled'> & { name: FieldPath<T> }) {
  const { field } = useController<T>({ name });
  return (
    <ImagePicker
      {...props}
      value={(field.value as string | null | undefined) ?? ''}
      disabled={field.disabled}
      onChange={field.onChange}
    />
  );
}

interface ImagePickerProps {
  value: string;
  onChange(mediaId: string): void;
  disabled?: boolean;
  label: string;
  description?: string;
  shape?: 'square' | 'wide';
  /** Edit the chosen image's description (alt text) in the library, where every user reads it. */
  altText?: boolean;
}

/** `ImageField` outside a form: the caller owns the media id. */
export function ImagePicker({
  value: mediaId,
  onChange,
  disabled,
  label,
  description,
  shape = 'wide',
  altText = false,
}: ImagePickerProps) {
  const { canCall } = usePermissions();
  const editable = !disabled;
  const base = useId();
  const input = useRef<HTMLInputElement>(null);
  const [picking, setPicking] = useState(false);
  const {
    types,
    config,
    progress,
    problem,
    setProblem,
    upload: uploadFile,
  } = useImageUpload(editable);

  const canSee = canCall(mediaRoutes.get);
  const asset = useQuery({
    queryKey: mediaKeys.asset(mediaId),
    queryFn: ({ signal }) => mediaApi.get(mediaId, signal),
    enabled: Boolean(mediaId) && canSee,
    ...cachePolicy.detail,
  });

  const upload = async (file: File) => {
    const id = await uploadFile(file);
    if (id) onChange(id);
  };

  const busy = progress !== null;
  const descriptionId = description ? `${base}-description` : undefined;

  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={descriptionId}>
      <legend className="text-sm font-medium">{label}</legend>
      {description ? (
        <p id={descriptionId} className="-mt-1 text-xs text-muted-foreground">
          {description}
        </p>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div
          className={cn(
            'flex shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/40',
            shape === 'square' ? 'size-24' : 'aspect-[3/1] w-full sm:w-64',
            !mediaId && 'border-dashed',
          )}
        >
          {!mediaId ? (
            <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
              <ImageOff aria-hidden className="size-5" />
              No image
            </span>
          ) : !canSee ? (
            <span className="px-2 text-center text-xs text-muted-foreground">Image chosen</span>
          ) : asset.isPending ? (
            <Skeleton className="size-full" />
          ) : asset.error ? (
            <span className="px-2 text-center text-xs text-destructive">
              {describeError(asset.error).title}
            </span>
          ) : asset.data.kind !== 'IMAGE' ? (
            <FileGlyph
              kind={asset.data.kind}
              label={fileTypeLabel(asset.data)}
              className="size-full"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- static export: no image optimiser
            <img
              src={renditionUrl(asset.data, shape === 'square' ? 200 : 640)}
              alt={asset.data.altText ?? ''}
              className="size-full object-cover"
            />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          {asset.data ? (
            <p className="truncate text-xs text-muted-foreground" title={asset.data.originalName}>
              {asset.data.title ?? asset.data.originalName}
              {asset.data.width && asset.data.height
                ? ` · ${asset.data.width} × ${asset.data.height}`
                : ''}
            </p>
          ) : null}
          {asset.data && asset.data.kind !== 'IMAGE' ? (
            // 281913a: a document or a video in an image slot resolves to nothing.
            <p className="text-xs font-medium text-warning">
              Not an image: customers see nothing here. Choose an image.
            </p>
          ) : null}
          {editable ? (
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
                {mediaId ? 'Upload a new image' : 'Upload image'}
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
              {mediaId ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`Remove ${label.toLowerCase()}`}
                  onClick={() => {
                    setProblem(null);
                    onChange('');
                  }}
                >
                  <X aria-hidden />
                  Remove
                </Button>
              ) : null}
            </div>
          ) : null}
          {editable ? (
            <p className="text-xs text-muted-foreground">
              {describeTypes(types)}
              {config ? `, up to ${config.maxUploadSizeMb} MB` : ''}.
            </p>
          ) : null}
        </div>
      </div>
      {altText && asset.data ? (
        <AltText
          key={`${asset.data.id}:${asset.data.altText ?? ''}`}
          asset={asset.data}
          editable={editable}
        />
      ) : null}
      {busy ? (
        <p role="status" className="text-xs text-muted-foreground">
          Uploading… {progress}%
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
        aria-label={`Upload ${label.toLowerCase()}`}
        tabIndex={-1}
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file);
        }}
      />
      {picking ? (
        <MediaPicker
          title={`Choose the ${label.toLowerCase()}`}
          multiple={false}
          onClose={() => setPicking(false)}
          onChoose={(assets) => {
            if (assets[0]) {
              setProblem(null);
              onChange(assets[0].id);
            }
            setPicking(false);
          }}
        />
      ) : null}
    </fieldset>
  );
}

/** The library's description of the chosen image: one PATCH, shared by every record using it. */
function AltText({ asset, editable }: { asset: MediaAssetDto; editable: boolean }) {
  const { canCall } = usePermissions();
  const queryClient = useQueryClient();
  const id = useId();
  const [text, setText] = useState(asset.altText ?? '');
  const save = useMutation({
    mutationFn: () => mediaApi.update(asset.id, { altText: text.trim() || null }),
    onSuccess: (updated) => {
      queryClient.setQueryData(mediaKeys.asset(asset.id), updated);
      void queryClient.invalidateQueries({ queryKey: [...mediaKeys.all, 'list'] });
      notifySuccess('Image description saved');
    },
  });
  const canEdit = editable && canCall(mediaRoutes.update);
  const changed = text.trim() !== (asset.altText ?? '').trim();
  const missing = !(asset.altText ?? '').trim();

  return (
    <div className="flex flex-col gap-1.5">
      {canEdit ? (
        <>
          <Label htmlFor={id}>Image description (alt text)</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={id}
              value={text}
              maxLength={mediaUpdateLimits.altText}
              aria-describedby={`${id}-help`}
              className="min-w-48 flex-1"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                // Enter would submit the surrounding record form instead.
                if (event.key !== 'Enter') return;
                event.preventDefault();
                if (changed) save.mutate();
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!changed}
              loading={save.isPending}
              onClick={() => save.mutate()}
            >
              Save description
            </Button>
          </div>
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            Read aloud by screen readers. Saved on the image itself, so every page using it gets it.
          </p>
        </>
      ) : null}
      {missing ? (
        <p className="text-xs text-warning">
          This image has no description: screen readers cannot tell customers what it shows.
        </p>
      ) : null}
      {save.error ? (
        <p role="alert" className="text-xs text-destructive">
          {describeError(save.error).message}
        </p>
      ) : null}
    </div>
  );
}
