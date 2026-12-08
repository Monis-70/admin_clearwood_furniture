'use client';

import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { FormAlert } from '@/components/patterns/form/form-alert';
import { Button } from '@/components/ui/button';
import { notifySuccess } from '@/lib/notify';
import { cn } from '@/lib/utils';

/**
 * Each item's name for its own controls (UX-55): two items with one name are told apart by their
 * order among themselves ("Hero slider 2").
 */
export function distinctNames(names: readonly string[]): string[] {
  const total = new Map<string, number>();
  for (const name of names) total.set(name, (total.get(name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return names.map((name) => {
    if ((total.get(name) ?? 0) < 2) return name;
    const nth = (seen.get(name) ?? 0) + 1;
    seen.set(name, nth);
    return `${name} ${nth}`;
  });
}

/**
 * An ordered list the admin rearranges with Move up / Move down (and, in a list longer than three,
 * Move to the top / bottom: UX-60), then saves in one request. Nothing changes on the storefront
 * until "Save order". Every button names its item ("Move Hero slider up").
 */
export function ReorderList<T extends { id: string }>({
  items,
  label,
  name,
  render,
  onSave,
  canReorder,
  actions,
  empty,
}: {
  items: readonly T[];
  label: string;
  /** The item as its controls name it: a title, question or label. */
  name(item: T): string;
  render(item: T): ReactNode;
  onSave(ids: string[]): Promise<void>;
  canReorder: boolean;
  actions?(item: T): ReactNode;
  empty?: ReactNode;
}) {
  const incoming = items.map((i) => i.id).join('|');
  // A local order is kept only while it rearranges the same rows the server sent.
  const [draft, setDraft] = useState<{ base: string; order: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const order = draft && draft.base === incoming ? draft.order : items.map((i) => i.id);
  const byId = new Map(items.map((i) => [i.id, i]));
  const shown = order.map((id) => byId.get(id)).filter((i): i is T => Boolean(i));
  const names = distinctNames(shown.map(name));
  const dirty = order.join('|') !== incoming;
  const moveTo = (index: number, to: number) => {
    const next = [...order];
    const [moved] = next.splice(index, 1);
    next.splice(to, 0, moved!);
    setDraft({ base: incoming, order: next });
  };
  const move = (index: number, by: number) => moveTo(index, index + by);
  const long = shown.length > 3;

  if (items.length === 0) return <>{empty}</>;
  return (
    <div className="flex flex-col gap-2">
      <FormAlert error={error} />
      <ol className="flex flex-col divide-y rounded-md border bg-card" aria-label={label}>
        {shown.map((item, index) => (
          <li key={item.id} className="flex items-center gap-2 px-3 py-2">
            {canReorder ? (
              <span className={cn('grid', long ? 'grid-cols-2' : 'grid-cols-1')}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                  aria-label={`Move ${names[index]} up`}
                >
                  <ArrowUp aria-hidden />
                </Button>
                {long ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={index === 0}
                    onClick={() => moveTo(index, 0)}
                    aria-label={`Move ${names[index]} to the top`}
                  >
                    <ArrowUpToLine aria-hidden />
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={index === shown.length - 1}
                  onClick={() => move(index, 1)}
                  aria-label={`Move ${names[index]} down`}
                >
                  <ArrowDown aria-hidden />
                </Button>
                {long ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={index === shown.length - 1}
                    onClick={() => moveTo(index, order.length - 1)}
                    aria-label={`Move ${names[index]} to the bottom`}
                  >
                    <ArrowDownToLine aria-hidden />
                  </Button>
                ) : null}
              </span>
            ) : null}
            <div className="min-w-0 flex-1">{render(item)}</div>
            {actions?.(item)}
          </li>
        ))}
      </ol>
      {canReorder && dirty ? (
        <div className={cn('flex items-center justify-end gap-2')}>
          <span role="status" className="mr-auto text-sm text-muted-foreground">
            Order changed — not saved yet.
          </span>
          <Button variant="ghost" onClick={() => setDraft(null)} disabled={saving}>
            Reset
          </Button>
          <Button
            loading={saving}
            onClick={async () => {
              setSaving(true);
              setError(null);
              try {
                await onSave(order);
                notifySuccess('Order saved');
              } catch (e) {
                setError(e);
              } finally {
                setSaving(false);
              }
            }}
          >
            Save order
          </Button>
        </div>
      ) : null}
    </div>
  );
}
