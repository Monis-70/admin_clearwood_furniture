'use client';

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { z } from 'zod';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { ImagePicker } from '@/features/media/image-field';

import { ProductPicker } from '../../pricing/product-picker';
import {
  liveOptions,
  pageProductRefusal,
  useBrandChoices,
  useCategoryChoices,
  useCollectionChoices,
  useFaqChoices,
  useStoreChoices,
  useTestimonialChoices,
  type Choice,
} from '../lookups';

import { dateTimeLocal, instantFromDateTimeLocal } from './datetime';

/*
 * A block's settings form, generated from its shared Zod config schema (the same registry the API
 * validates with). The API remains the judge: this only shapes the input and pre-checks it.
 */

const LABELS: Record<string, string> = {
  title: 'Title',
  subtitle: 'Subtitle',
  headline: 'Headline',
  subheadline: 'Subheading',
  ctaLabel: 'Button text',
  ctaUrl: 'Button link',
  mediaId: 'Image',
  mobileMediaId: 'Phone image',
  iconMediaId: 'Icon',
  posterMediaId: 'Poster image',
  altText: 'Image description',
  fallbackAltText: 'Fallback image description',
  textHex: 'Text colour',
  autoplayMs: 'Autoplay every (ms)',
  showDots: 'Show dots',
  categoryIds: 'Categories',
  categoryId: 'Category',
  collectionId: 'Collection',
  productIds: 'Products',
  limit: 'How many',
  columns: 'Columns',
  showViewAll: 'Show "View all"',
  panels: 'Panels',
  slides: 'Slides',
  items: 'Items',
  html: 'HTML',
  align: 'Alignment',
  maxWidthPx: 'Maximum width (px)',
  imagePosition: 'Image side',
  body: 'Text',
  url: 'Video address',
  caption: 'Caption',
  autoplay: 'Play automatically',
  testimonialIds: 'Testimonials',
  featuredOnly: 'Featured quotes only',
  faqIds: 'Questions',
  visibility: 'Questions shown on',
  label: 'Label',
  storeIds: 'Stores',
  showMap: 'Show map',
  buttonLabel: 'Button text',
  leadFormKey: 'Enquiry form key',
  handle: 'Instagram handle',
  linkUrl: 'Link',
  brandIds: 'Brands',
  heightPx: 'Height (px)',
  showDivider: 'Show a divider line',
  endsAt: 'Ends at',
  showLabels: 'Show names',
};

const HINTS: Record<string, string> = {
  ctaUrl: 'A path like /sale, or an https:// address.',
  linkUrl: 'A path like /sale, or an https:// address.',
  url: 'An embed address from an allowed video host (see Site settings).',
  html: 'Sanitised when saved: scripts and unsafe attributes are removed.',
  productIds: 'Or leave empty and choose a collection or category below.',
  leadFormKey: 'e.g. bulk-order or home-interiors.',
  fallbackAltText:
    "Used only while the image has no description of its own (above). Clear it to rely on the image's.",
};

export const labelOf = (key: string) =>
  LABELS[key] ??
  key
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (c) => c.toUpperCase())
    .trim();

/** Strip Optional / Nullable / Default / Effects wrappers. */
function unwrap(schema: z.ZodTypeAny): { inner: z.ZodTypeAny; optional: boolean } {
  let inner = schema;
  let optional = false;
  for (let i = 0; i < 8; i += 1) {
    if (inner instanceof z.ZodOptional || inner instanceof z.ZodNullable) {
      optional = true;
      inner = inner._def.innerType as z.ZodTypeAny;
    } else if (inner instanceof z.ZodDefault) {
      inner = inner._def.innerType as z.ZodTypeAny;
    } else if (inner instanceof z.ZodEffects) {
      inner = inner._def.schema as z.ZodTypeAny;
    } else break;
  }
  return { inner, optional };
}

const maxOf = (schema: z.ZodString | z.ZodArray<z.ZodTypeAny>): number | null => {
  if (schema instanceof z.ZodArray) return schema._def.maxLength?.value ?? null;
  const check = schema._def.checks.find((c) => c.kind === 'max') as { value: number } | undefined;
  return check?.value ?? null;
};

/** A blank value for a new array element, from its schema. */
export function blankFor(schema: z.ZodTypeAny): unknown {
  if (schema instanceof z.ZodDefault) return schema._def.defaultValue();
  const { inner, optional } = unwrap(schema);
  if (optional) return undefined;
  if (inner instanceof z.ZodObject) {
    const shape = inner.shape as Record<string, z.ZodTypeAny>;
    return Object.fromEntries(
      Object.entries(shape)
        .map(([k, s]) => [k, blankFor(s)] as const)
        .filter(([, v]) => v !== undefined),
    );
  }
  if (inner instanceof z.ZodString) return '';
  if (inner instanceof z.ZodNumber) return 0;
  if (inner instanceof z.ZodBoolean) return false;
  if (inner instanceof z.ZodEnum) return (inner.options as string[])[0];
  if (inner instanceof z.ZodArray) return [];
  return undefined;
}

type Obj = Record<string, unknown>;

/**
 * A new block's first settings (UX-57): where publishing needs at least one item in a list (a
 * hero's slides), the list starts with one blank item to fill in rather than empty. Saving still
 * follows the API's rules: a blank item is refused until it is filled in or removed.
 */
export function startingConfig(
  configSchema: z.ZodTypeAny,
  publishSchema: z.ZodTypeAny | undefined,
  base: Obj,
): Obj {
  const draft = unwrap(configSchema).inner;
  const live = publishSchema ? unwrap(publishSchema).inner : null;
  if (!(draft instanceof z.ZodObject) || !(live instanceof z.ZodObject)) return base;
  const editable = draft.shape as Record<string, z.ZodTypeAny>;
  const next = { ...base };
  for (const [key, rule] of Object.entries(live.shape as Record<string, z.ZodTypeAny>)) {
    const needed = unwrap(rule).inner;
    const field = editable[key] ? unwrap(editable[key]).inner : null;
    if (
      needed instanceof z.ZodArray &&
      (needed._def.minLength?.value ?? 0) > 0 &&
      field instanceof z.ZodArray &&
      unwrap(field.element as z.ZodTypeAny).inner instanceof z.ZodObject &&
      Array.isArray(next[key]) &&
      (next[key] as unknown[]).length === 0
    )
      next[key] = [blankFor(field.element as z.ZodTypeAny)];
  }
  return next;
}

export function ConfigEditor({
  schema,
  value,
  onChange,
}: {
  schema: z.ZodTypeAny;
  value: Obj;
  onChange(next: Obj): void;
}) {
  const { inner } = unwrap(schema);
  if (!(inner instanceof z.ZodObject)) return null;
  return (
    <ObjectFields
      shape={inner.shape as Record<string, z.ZodTypeAny>}
      value={value}
      onChange={onChange}
    />
  );
}

function ObjectFields({
  shape,
  value,
  onChange,
}: {
  shape: Record<string, z.ZodTypeAny>;
  value: Obj;
  onChange(next: Obj): void;
}) {
  // UX-57: beside an image, the storefront reads the image's own description first (edited with
  // the image, in the library). The item's own text is only a fallback: shown, labelled as such,
  // while it holds something; never offered as a second field on a new item.
  const withImage = Object.keys(shape).some((key) => /mediaId$/i.test(key));
  return (
    <div className="flex flex-col gap-4">
      {Object.entries(shape)
        .filter(([key]) => !(withImage && key === 'altText' && !value.altText))
        .map(([key, s]) => (
          <Field
            key={key}
            name={withImage && key === 'altText' ? 'fallbackAltText' : key}
            schema={s}
            value={value[key]}
            onChange={(v) => {
              const next = { ...value };
              if (v === undefined) delete next[key];
              else next[key] = v;
              onChange(next);
            }}
          />
        ))}
    </div>
  );
}

function Labelled({
  id,
  name,
  optional,
  children,
}: {
  id: string;
  name: string;
  optional: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>
        {labelOf(name)}
        {optional ? <span className="font-normal text-muted-foreground"> (optional)</span> : null}
      </Label>
      {children}
      {HINTS[name] ? <p className="text-xs text-muted-foreground">{HINTS[name]}</p> : null}
    </div>
  );
}

const ID_CHOICES: Record<string, () => Choice[]> = {
  categoryIds: useCategoryChoices,
  brandIds: useBrandChoices,
  faqIds: useFaqChoices,
  testimonialIds: useTestimonialChoices,
  storeIds: useStoreChoices,
};

function Field({
  name,
  schema,
  value,
  onChange,
}: {
  name: string;
  schema: z.ZodTypeAny;
  value: unknown;
  onChange(v: unknown): void;
}) {
  const id = useId();
  const { inner, optional } = unwrap(schema);

  if (inner instanceof z.ZodBoolean) {
    return (
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
        />
        {labelOf(name)}
      </label>
    );
  }

  if (inner instanceof z.ZodEnum) {
    const values = inner.options as string[];
    return (
      <Labelled id={id} name={name} optional={optional}>
        <NativeSelect
          id={id}
          value={(value as string | undefined) ?? ''}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        >
          {optional ? <option value="">Any</option> : null}
          {values.map((v) => (
            <option key={v} value={v}>
              {v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ')}
            </option>
          ))}
        </NativeSelect>
      </Labelled>
    );
  }

  if (inner instanceof z.ZodNumber) {
    return (
      <Labelled id={id} name={name} optional={optional}>
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          className="max-w-40"
          value={value === undefined || value === null ? '' : String(value)}
          onChange={(e) =>
            onChange(e.target.value === '' ? (optional ? undefined : 0) : Number(e.target.value))
          }
        />
      </Labelled>
    );
  }

  if (inner instanceof z.ZodString) {
    if (/mediaId$/i.test(name))
      return (
        <ImagePicker
          label={labelOf(name)}
          description={optional ? 'Optional.' : undefined}
          value={(value as string | undefined) ?? ''}
          onChange={(v) => onChange(v || (optional ? undefined : ''))}
          altText
        />
      );
    if (name === 'collectionId' || name === 'categoryId')
      return (
        <ChoiceField id={id} name={name} optional={optional} value={value} onChange={onChange} />
      );
    if (name === 'endsAt')
      return (
        <Labelled id={id} name={name} optional={optional}>
          <Input
            id={id}
            type="datetime-local"
            className="max-w-60"
            value={dateTimeLocal(value as string | undefined)}
            onChange={(e) => onChange(instantFromDateTimeLocal(e.target.value))}
          />
        </Labelled>
      );
    const max = maxOf(inner);
    const long = name === 'html' || name === 'body' || (max !== null && max > 200);
    const text = (value as string | undefined) ?? '';
    const set = (v: string) => onChange(v === '' && optional ? undefined : v);
    return (
      <Labelled id={id} name={name} optional={optional}>
        {long ? (
          <Textarea
            id={id}
            rows={name === 'html' ? 12 : 3}
            className={name === 'html' ? 'font-mono text-xs' : undefined}
            value={text}
            maxLength={max ?? undefined}
            onChange={(e) => set(e.target.value)}
          />
        ) : (
          <Input
            id={id}
            value={text}
            maxLength={max ?? undefined}
            placeholder={/Hex$/.test(name) ? '#rrggbb' : undefined}
            onChange={(e) => set(e.target.value)}
          />
        )}
      </Labelled>
    );
  }

  if (inner instanceof z.ZodArray) {
    const element = unwrap(inner.element as z.ZodTypeAny).inner;
    const list = Array.isArray(value) ? value : [];
    const max = maxOf(inner);
    if (element instanceof z.ZodString) {
      if (name === 'productIds')
        return <ProductList name={name} value={list as string[]} max={max} onChange={onChange} />;
      return <IdList name={name} value={list as string[]} max={max} onChange={onChange} />;
    }
    if (element instanceof z.ZodObject)
      return (
        <ObjectList
          name={name}
          element={inner.element as z.ZodTypeAny}
          value={list as Obj[]}
          max={max}
          onChange={onChange}
        />
      );
  }

  if (inner instanceof z.ZodObject) {
    return (
      <fieldset className="flex flex-col gap-3 rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">{labelOf(name)}</legend>
        <ObjectFields
          shape={inner.shape as Record<string, z.ZodTypeAny>}
          value={(value as Obj | undefined) ?? {}}
          onChange={onChange}
        />
      </fieldset>
    );
  }

  return null;
}

function ChoiceField({
  id,
  name,
  optional,
  value,
  onChange,
}: {
  id: string;
  name: 'collectionId' | 'categoryId';
  optional: boolean;
  value: unknown;
  onChange(v: unknown): void;
}) {
  const categories = useCategoryChoices();
  const collections = useCollectionChoices();
  const choices = name === 'categoryId' ? categories : collections;
  const current = (value as string | undefined) ?? '';
  const chosenOff = choices.find((c) => c.value === current)?.off;
  const noun = name === 'categoryId' ? 'category' : 'collection';
  return (
    <Labelled id={id} name={name} optional={optional}>
      <NativeSelect
        id={id}
        value={current}
        aria-describedby={choices.some((c) => c.off) ? `${id}-live` : undefined}
        onChange={(e) =>
          onChange(e.target.value === '' ? (optional ? undefined : '') : e.target.value)
        }
      >
        <option value="">{optional ? 'None' : 'Choose…'}</option>
        {current && !choices.some((c) => c.value === current) ? (
          <option value={current}>{current} (not in the list)</option>
        ) : null}
        {liveOptions(choices, current).map((c) => (
          <option key={c.value} value={c.value} disabled={c.disabled}>
            {c.label}
          </option>
        ))}
      </NativeSelect>
      {chosenOff ? (
        <p id={`${id}-live`} className="text-xs text-warning">
          This {noun} is {chosenOff}: the page can&apos;t be published with it. Choose another, or
          switch it on first.
        </p>
      ) : choices.some((c) => c.off) ? (
        <p id={`${id}-live`} className="text-xs text-muted-foreground">
          A switched-off {noun} is listed but can&apos;t be chosen: the page would not publish.
        </p>
      ) : null}
    </Labelled>
  );
}

function IdList({
  name,
  value,
  max,
  onChange,
}: {
  name: string;
  value: string[];
  max: number | null;
  onChange(v: unknown): void;
}) {
  const useChoices = ID_CHOICES[name] ?? (() => [] as Choice[]);
  const choices = useChoices();
  const known = new Map(choices.map((c) => [c.value, c.label]));
  const offOf = new Map(choices.map((c) => [c.value, c.off]));
  const addable = choices.filter((c) => !value.includes(c.value));
  const [adding, setAdding] = useState('');
  const full = max !== null && value.length >= max;
  const id = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">
        {labelOf(name)}
        {max ? <span className="font-normal text-muted-foreground"> (up to {max})</span> : null}
      </legend>
      {value.length > 0 ? (
        <ol className="flex flex-col divide-y rounded-md border text-sm">
          {value.map((v, i) => (
            <li key={v} className="flex items-center gap-2 px-2 py-1">
              <span className="flex-1">
                {known.get(v) ?? <span className="font-mono text-xs">{v}</span>}
              </span>
              {offOf.get(v) ? <Badge tone="warning">{capitalise(offOf.get(v)!)}</Badge> : null}
              <MoveButtons
                name={known.get(v) ?? v}
                index={i}
                length={value.length}
                onMove={(to) => onChange(move(value, i, to))}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${known.get(v) ?? v}`}
                onClick={() => onChange(value.filter((x) => x !== v))}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ol>
      ) : null}
      {!full ? (
        choices.length > 0 ? (
          <div className="flex gap-2">
            <label htmlFor={id} className="sr-only">
              Add to {labelOf(name)}
            </label>
            <NativeSelect id={id} value={adding} onChange={(e) => setAdding(e.target.value)}>
              <option value="">Choose…</option>
              {liveOptions(addable).map((c) => (
                <option key={c.value} value={c.value} disabled={c.disabled}>
                  {c.label}
                </option>
              ))}
            </NativeSelect>
            <Button
              type="button"
              variant="outline"
              disabled={!adding}
              onClick={() => {
                onChange([...value, adding]);
                setAdding('');
              }}
            >
              Add
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Input
              aria-label={`ID to add to ${labelOf(name)}`}
              value={adding}
              placeholder="Paste an ID"
              onChange={(e) => setAdding(e.target.value.trim())}
            />
            <Button
              type="button"
              variant="outline"
              disabled={!adding || value.includes(adding)}
              onClick={() => {
                onChange([...value, adding]);
                setAdding('');
              }}
            >
              Add
            </Button>
          </div>
        )
      ) : null}
      {value.some((v) => offOf.get(v)) ? (
        <p className="text-xs text-warning">
          The page can&apos;t be published while it shows something switched off: remove it, or
          switch it on first.
        </p>
      ) : addable.some((c) => c.off) ? (
        <p className="text-xs text-muted-foreground">
          Switched-off ones are listed but can&apos;t be added: the page would not publish.
        </p>
      ) : null}
    </fieldset>
  );
}

function ProductList({
  name,
  value,
  max,
  onChange,
}: {
  name: string;
  value: string[];
  max: number | null;
  onChange(v: unknown): void;
}) {
  const [names, setNames] = useState<Record<string, string>>({});
  const full = max !== null && value.length >= max;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">
        {labelOf(name)}
        {max ? <span className="font-normal text-muted-foreground"> (up to {max})</span> : null}
      </legend>
      <p className="text-xs text-muted-foreground">{HINTS.productIds}</p>
      {value.length > 0 ? (
        <ol className="flex flex-col divide-y rounded-md border text-sm">
          {value.map((v, i) => (
            <li key={v} className="flex items-center gap-2 px-2 py-1">
              <span className="flex-1">
                {names[v] ?? <span className="font-mono text-xs">{v}</span>}
              </span>
              <MoveButtons
                name={names[v] ?? v}
                index={i}
                length={value.length}
                onMove={(to) => onChange(move(value, i, to))}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${names[v] ?? v}`}
                onClick={() => onChange(value.filter((x) => x !== v))}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ol>
      ) : null}
      {!full ? (
        <ProductPicker
          exclude={value}
          actionLabel="Add"
          refusal={pageProductRefusal}
          onPick={(p) => {
            setNames((n) => ({ ...n, [p.id]: p.name }));
            onChange([...value, p.id]);
          }}
        />
      ) : null}
    </fieldset>
  );
}

function ObjectList({
  name,
  element,
  value,
  max,
  onChange,
}: {
  name: string;
  element: z.ZodTypeAny;
  value: Obj[];
  max: number | null;
  onChange(v: unknown): void;
}) {
  const shape = (unwrap(element).inner as z.ZodObject<z.ZodRawShape>).shape as Record<
    string,
    z.ZodTypeAny
  >;
  const singular = labelOf(name).replace(/s$/, '');
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-medium">
        {labelOf(name)}
        {max ? <span className="font-normal text-muted-foreground"> (up to {max})</span> : null}
      </legend>
      {value.map((item, i) => (
        <div key={i} className="flex flex-col gap-3 rounded-md border p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">
              {singular} {i + 1}
            </span>
            <span className="flex items-center">
              <MoveButtons
                name={`${singular.toLowerCase()} ${i + 1}`}
                index={i}
                length={value.length}
                onMove={(to) => onChange(move(value, i, to))}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${singular.toLowerCase()} ${i + 1}`}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              >
                <Trash2 aria-hidden />
              </Button>
            </span>
          </div>
          <ObjectFields
            shape={shape}
            value={item}
            onChange={(next) => onChange(value.map((x, j) => (j === i ? next : x)))}
          />
        </div>
      ))}
      {max === null || value.length < max ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => onChange([...value, blankFor(element) as Obj])}
        >
          <Plus aria-hidden />
          Add {singular.toLowerCase()}
        </Button>
      ) : null}
    </fieldset>
  );
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function move<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** Move up / down for one row, named after its item (UX-55): "Move Diwali offers up". */
function MoveButtons({
  name,
  index,
  length,
  onMove,
}: {
  name: string;
  index: number;
  length: number;
  onMove(to: number): void;
}) {
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={index === 0}
        aria-label={`Move ${name} up`}
        onClick={() => onMove(index - 1)}
      >
        <ArrowUp aria-hidden />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={index === length - 1}
        aria-label={`Move ${name} down`}
        onClick={() => onMove(index + 1)}
      >
        <ArrowDown aria-hidden />
      </Button>
    </>
  );
}
