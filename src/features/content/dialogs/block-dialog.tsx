'use client';

import { useState } from 'react';

import { BLOCK_REGISTRY } from '@shared/cms/blockRegistry';
import type { BlockType } from '@shared/enums';

import {
  FieldRefusal,
  refusedControl,
  useRefusalFocus,
} from '@/components/patterns/form/field-refusal';
import { FormAlert } from '@/components/patterns/form/form-alert';
import { Alert } from '@/components/ui/alert';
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
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { blockCreateLimits } from '@/config/limits/cms';
import { notifySuccess } from '@/lib/notify';
import { mapServerErrors } from '@/lib/validation/server-errors';

import { contentApi, type BlockTypeInfo, type CmsPage, type PageBlock } from '../api';
import { DEVICE_LABELS } from '../model';

import { ConfigEditor, labelOf, startingConfig } from './config-editor';
import { dateTimeLocal, fromDateTimeLocal } from './datetime';
import { BLOCK_GUIDANCE } from './block-guidance';

type Obj = Record<string, unknown>;

const clone = (value: unknown): Obj =>
  value && typeof value === 'object' ? (JSON.parse(JSON.stringify(value)) as Obj) : {};

/** Add or edit one block: its settings (generated from the shared schema) and when it shows. */
/** The fields this dialog shows itself; everything else it lists at the top. */
const BOXES: ReadonlySet<string> = new Set(['startsAt', 'endsAt', 'anchorId', 'cssClass']);

/** A config path in the words the dialog's own checks use: "Items › 2 › Title". */
const pathWords = (segments: readonly string[]) =>
  segments.map((p) => (/^\d+$/.test(p) ? String(Number(p) + 1) : labelOf(p))).join(' › ');

export function BlockDialog({
  page,
  block,
  type,
  info,
  onClose,
  onSaved,
}: {
  page: CmsPage;
  block: PageBlock | null;
  type: BlockType;
  info?: BlockTypeInfo;
  onClose(): void;
  onSaved(page: CmsPage): void;
}) {
  const definition = BLOCK_REGISTRY[type];
  const guidance = BLOCK_GUIDANCE[type];
  const [config, setConfig] = useState<Obj>(() =>
    block
      ? clone(block.rawConfig ?? block.config)
      : startingConfig(
          definition.configSchema,
          definition.publishSchema,
          clone(info?.defaultConfig ?? definition.defaultConfig),
        ),
  );
  const [isActive, setIsActive] = useState(block?.isActive ?? true);
  const [device, setDevice] = useState(block?.deviceVisibility ?? 'ALL');
  const [startsAt, setStartsAt] = useState(dateTimeLocal(block?.startsAt));
  const [endsAt, setEndsAt] = useState(dateTimeLocal(block?.endsAt));
  const [anchorId, setAnchorId] = useState(block?.anchorId ?? '');
  const [cssClass, setCssClass] = useState(block?.cssClass ?? '');
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const touch =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setDirty(true);
    };

  // 87d80ed: the API names `config.<path>` for a config its schema refuses and `type` for a block
  // over the page's cap. The generated config editor lists every check at the top by the field's
  // label path, its own and the API's alike; the dialog's own boxes show theirs underneath.
  const mapped = mapServerErrors(error);
  const named = mapped?.fields ?? {};
  const atTop = Object.entries(named).flatMap(([path, words]) =>
    BOXES.has(path)
      ? []
      : path.startsWith('config.')
        ? [`${pathWords(path.slice('config.'.length).split('.'))}: ${words}`]
        : [words],
  );
  const onFields = Object.keys(named).length > 0;
  const advancedRefused = Boolean(named.anchorId ?? named.cssClass);
  useRefusalFocus(
    error,
    named.startsAt
      ? 'block-starts'
      : named.endsAt
        ? 'block-ends'
        : named.anchorId
          ? 'block-anchor'
          : named.cssClass
            ? 'block-css'
            : null,
  );

  const save = async () => {
    setError(null);
    setProblems([]);
    const parsed = definition.configSchema.safeParse(config);
    const local: string[] = [];
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        local.push(
          `${issue.path.length ? issue.path.map((p) => (typeof p === 'number' ? p + 1 : labelOf(String(p)))).join(' › ') : 'Settings'}: ${issue.message}`,
        );
    if (anchorId && !/^[a-zA-Z0-9_-]*$/.test(anchorId))
      local.push('Anchor: letters, digits, hyphen and underscore only');
    if (cssClass && !/^[a-zA-Z0-9 _-]*$/.test(cssClass))
      local.push('Style classes: letters, digits, spaces, hyphen and underscore only');
    const start = fromDateTimeLocal(startsAt);
    const end = fromDateTimeLocal(endsAt);
    if (start && end && end <= start) local.push('"Show until" must be after "Show from"');
    if (local.length || !parsed.success) {
      setProblems(local);
      return;
    }
    const body = {
      config: parsed.data as Obj,
      isActive,
      deviceVisibility: device,
      startsAt: start,
      endsAt: end,
      anchorId: anchorId || null,
      cssClass: cssClass || null,
    };
    setSaving(true);
    try {
      const saved = block
        ? await contentApi.updateBlock(page.id, block.id, body)
        : await contentApi.addBlock(page.id, { ...body, type });
      notifySuccess(block ? 'Block saved' : 'Block added');
      onSaved(saved);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open || saving) return;
        if (dirty && !window.confirm('Discard the changes to this block?')) return;
        onClose();
      }}
    >
      <DialogContent className="flex max-h-[92dvh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {block ? 'Edit' : 'Add'} {definition.label.toLowerCase()}
          </DialogTitle>
          <DialogDescription>{definition.description}</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-1 py-1">
          {guidance ? (
            <p className="border-l-2 border-primary/40 pl-3 text-sm text-muted-foreground">
              {guidance}
            </p>
          ) : null}
          {page.status === 'PUBLISHED' && isActive ? (
            <Alert tone="warning" title="This page is live">
              Saved changes show on the storefront within seconds (at most a few minutes). Untick
              &quot;Show on the page&quot; to prepare it first.
            </Alert>
          ) : null}
          <FormAlert
            error={onFields ? null : error}
            messages={onFields ? [...problems, ...atTop, ...(mapped?.form ?? [])] : problems}
          />
          <ConfigEditor
            schema={definition.configSchema}
            value={config}
            onChange={touch(setConfig)}
          />
          <fieldset className="flex flex-col gap-4 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">When and where</legend>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={isActive}
                onChange={(e) => touch(setIsActive)(e.target.checked)}
              />
              Show on the page
            </label>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="block-device">Devices</Label>
                <NativeSelect
                  id="block-device"
                  value={device}
                  onChange={(e) => touch(setDevice)(e.target.value)}
                >
                  {Object.entries(DEVICE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="block-starts">Show from</Label>
                <Input
                  id="block-starts"
                  type="datetime-local"
                  value={startsAt}
                  onChange={(e) => touch(setStartsAt)(e.target.value)}
                  {...refusedControl('block-starts-refusal', named.startsAt)}
                />
                <FieldRefusal id="block-starts-refusal" message={named.startsAt} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="block-ends">Show until</Label>
                <Input
                  id="block-ends"
                  type="datetime-local"
                  value={endsAt}
                  onChange={(e) => touch(setEndsAt)(e.target.value)}
                  {...refusedControl('block-ends-refusal', named.endsAt)}
                />
                <FieldRefusal id="block-ends-refusal" message={named.endsAt} />
              </div>
            </div>
            <details open={advancedRefused || undefined}>
              <summary className="cursor-pointer text-sm text-muted-foreground">Advanced</summary>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="block-anchor">Anchor</Label>
                  <Input
                    id="block-anchor"
                    value={anchorId}
                    maxLength={blockCreateLimits.anchorId}
                    onChange={(e) => touch(setAnchorId)(e.target.value)}
                    {...refusedControl('block-anchor-refusal', named.anchorId, 'block-anchor-help')}
                  />
                  <p id="block-anchor-help" className="text-xs text-muted-foreground">
                    Lets a link jump here, e.g. /page#offers.
                  </p>
                  <FieldRefusal id="block-anchor-refusal" message={named.anchorId} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="block-css">Style classes</Label>
                  <Input
                    id="block-css"
                    value={cssClass}
                    maxLength={blockCreateLimits.cssClass}
                    onChange={(e) => touch(setCssClass)(e.target.value)}
                    {...refusedControl('block-css-refusal', named.cssClass)}
                  />
                  <FieldRefusal id="block-css-refusal" message={named.cssClass} />
                </div>
              </div>
            </details>
          </fieldset>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={saving}>
            {block ? 'Save block' : 'Add block'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
