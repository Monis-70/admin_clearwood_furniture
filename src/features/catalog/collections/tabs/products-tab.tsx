'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, GripVertical, X } from 'lucide-react';
import Link from 'next/link';
import { useState, type DragEvent, type ReactNode } from 'react';

import type { AdminCollectionProductDto } from '@shared/types/catalogAdmin';

import { DataTablePagination } from '@/components/patterns/data-table/data-table-pagination';
import { PAGE_SIZES } from '@/components/patterns/data-table/use-list-params';
import { FormAlert } from '@/components/patterns/form/form-alert';
import { EmptyState, ErrorState, SectionLoader } from '@/components/patterns/states';
import { StatusBadge } from '@/components/patterns/status-badge';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { collectionsRoutes } from '@/lib/api/routes/collections';
import { formatNumber } from '@/lib/format/datetime';
import { notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';
import { cn } from '@/lib/utils';

import { catalogKeys } from '../../api';
import { PUBLICATION } from '../../model';
import { ProductSearch } from '../../product-search';
import { productHref } from '../../products/href';
import { collectionKeys, collectionsApi, type CollectionDetail } from '../api';

import { MEMBER_DRAG_TYPE, moveId, reorderBatches, sameOrder, withDraft } from './member-order';

/** Saving products sends the whole list, at most 1,000, so a manual collection is read whole. */
const PAGE_LIMIT = 100;
const MAX_PAGES = 10;

async function wholeList(collectionId: string, signal?: AbortSignal) {
  const items: AdminCollectionProductDto[] = [];
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await collectionsApi.members(collectionId, { page, limit: PAGE_LIMIT }, signal);
    items.push(...result.items);
    total = result.meta.total;
    if (!result.meta.hasNext) return { items, total, complete: true };
  }
  return { items, total, complete: false };
}

const membersKey = (id: string) => [...collectionKeys.detail(id), 'members'] as const;

/** What one click changes. It is applied to a fresh read, never to the list on screen. */
type MemberChange = { add: string } | { remove: string };

function applyChange(current: readonly string[], change: MemberChange): string[] {
  if ('add' in change)
    return current.includes(change.add) ? [...current] : [...current, change.add];
  return current.filter((id) => id !== change.remove);
}

export function ProductsTab({ collection }: { collection: CollectionDetail }) {
  return collection.type === 'MANUAL' ? (
    <ManualProducts collection={collection} />
  ) : (
    <RuleProducts collection={collection} />
  );
}

function Heading({ total, children }: { total: number; children: ReactNode }) {
  return (
    <div>
      <h2 id="members-heading" className="text-base font-semibold">
        Products{' '}
        <span className="text-sm font-normal text-muted-foreground">({formatNumber(total)})</span>
      </h2>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

function MemberCells({ member, number }: { member: AdminCollectionProductDto; number: number }) {
  return (
    <>
      <span className="tabular w-8 shrink-0 text-right text-muted-foreground">
        {formatNumber(number)}
      </span>
      <Link
        href={productHref(member.productId)}
        className="min-w-0 flex-1 truncate font-medium hover:underline"
      >
        {member.name}
      </Link>
      <span className="hidden font-mono text-xs text-muted-foreground sm:inline">{member.sku}</span>
      <StatusBadge status={member.publication} registry={PUBLICATION} />
    </>
  );
}

function ManualProducts({ collection }: { collection: CollectionDetail }) {
  const { canCall } = usePermissions();
  const queryClient = useQueryClient();
  const members = useQuery({
    queryKey: membersKey(collection.id),
    queryFn: ({ signal }) => wholeList(collection.id, signal),
    ...cachePolicy.list,
  });
  const [draft, setDraft] = useState<string[] | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [notice, setNotice] = useState('');

  /** Every write is followed by a fresh read, so the list shows what is stored. */
  const reread = async () => {
    void queryClient.invalidateQueries({ queryKey: catalogKeys.all });
    await queryClient.invalidateQueries({ queryKey: collectionKeys.all });
  };
  const replace = useMutation({
    mutationFn: async (change: MemberChange) => {
      // The PUT replaces the whole membership, so a product added since the list was read (the
      // bulk "Add to a collection", another admin) would be dropped if the list on screen were
      // sent. The ids come from a read made for this write.
      const fresh = await queryClient.fetchQuery({
        queryKey: membersKey(collection.id),
        queryFn: ({ signal }) => wholeList(collection.id, signal),
        staleTime: 0,
      });
      // Grown past one saved list meanwhile: the tab now says so and offers no change.
      if (!fresh.complete) return null;
      const current = fresh.items.map((member) => member.productId);
      const next = applyChange(current, change);
      if (next.length !== current.length) await collectionsApi.setProducts(collection.id, next);
      return next.length;
    },
    onSuccess: async (count) => {
      await reread();
      if (count === null) return;
      notifySuccess(
        'Collection products saved',
        `${count} product${count === 1 ? '' : 's'} in ${collection.name}.`,
      );
    },
  });
  const saveOrder = useMutation({
    mutationFn: async (list: readonly AdminCollectionProductDto[]) => {
      for (const items of reorderBatches(list)) {
        await collectionsApi.reorderProducts(collection.id, items);
      }
    },
    onSuccess: async () => {
      await reread();
      setDraft(null);
      notifySuccess('Order saved');
    },
    // A failed batch may follow a saved one: read the stored positions before a retry.
    onError: () => void reread(),
  });

  if (members.isPending) return <SectionLoader label="Loading products…" />;
  if (members.error)
    return <ErrorState error={members.error} onRetry={() => void members.refetch()} compact />;

  const { items, total, complete } = members.data;
  const open = !collection.deletedAt && complete;
  const canEdit = open && canCall(collectionsRoutes.setProducts);
  const canReorder = open && canCall(collectionsRoutes.reorderProducts);
  const busy = replace.isPending || saveOrder.isPending;
  const ids = items.map((member) => member.productId);
  const list = withDraft(draft, items);
  const dirty = !sameOrder(
    list.map((member) => member.productId),
    items,
  );

  const move = (from: number, to: number) => {
    const moved = list[from];
    if (!moved || from === to || to < 0 || to >= list.length) return;
    const next = moveId(
      list.map((member) => member.productId),
      from,
      to,
    );
    setDraft(sameOrder(next, items) ? null : next);
    setNotice(`${moved.name} moved to position ${to + 1} of ${list.length}.`);
  };
  const endDrag = () => {
    setDragFrom(null);
    setDropAt(null);
  };
  const onDragStart = (index: number) => (event: DragEvent) => {
    event.dataTransfer.setData(MEMBER_DRAG_TYPE, String(index));
    event.dataTransfer.effectAllowed = 'move';
    const row = (event.currentTarget as HTMLElement).closest('li');
    if (row) event.dataTransfer.setDragImage(row, 16, 16);
    setDragFrom(index);
  };
  const onDragOver = (index: number) => (event: DragEvent) => {
    if (!event.dataTransfer.types.includes(MEMBER_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dropAt !== index) setDropAt(index);
  };
  const onDrop = (index: number) => (event: DragEvent) => {
    if (!event.dataTransfer.types.includes(MEMBER_DRAG_TYPE)) return;
    event.preventDefault();
    const from = Number(event.dataTransfer.getData(MEMBER_DRAG_TYPE));
    if (Number.isInteger(from)) move(from, index);
    endDrag();
  };

  return (
    <section aria-labelledby="members-heading" className="flex flex-col gap-4">
      <Heading total={total}>
        Products you picked for this collection, in the order the storefront shows them.
      </Heading>
      {!complete ? (
        <Alert tone="warning" title="Too many products to change here">
          Only the first {formatNumber(items.length)} of {formatNumber(total)} are shown. Adding,
          removing and reordering need a collection of at most 1,000 products.
        </Alert>
      ) : canEdit || canReorder ? (
        <Alert tone="info" live="off">
          Products keep their place. New ones are added at the end; drag to change the order.
        </Alert>
      ) : null}
      <FormAlert error={replace.error ?? saveOrder.error} />
      {canEdit ? (
        <ProductSearch
          label="Add a product"
          actionLabel="Add"
          exclude={new Set(ids)}
          onPick={(product) => {
            if (!busy) replace.mutate({ add: product.id });
          }}
        />
      ) : null}
      {list.length === 0 ? (
        <EmptyState
          title="No products yet"
          description={canEdit ? 'Search above to add the first product.' : undefined}
          compact
        />
      ) : (
        <ol
          className="flex flex-col divide-y rounded-md border"
          aria-label="Products in this collection"
        >
          {list.map((member, index) => (
            // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- a drop target for pointer drags; the move buttons do the same by keyboard and touch
            <li
              key={member.productId}
              onDragOver={canReorder ? onDragOver(index) : undefined}
              onDrop={canReorder ? onDrop(index) : undefined}
              className={cn(
                'flex items-center gap-2 px-3 py-2 text-sm',
                dragFrom === index && 'opacity-50',
                dropAt === index &&
                  dragFrom !== null &&
                  dragFrom !== index &&
                  'bg-accent ring-2 ring-primary ring-inset',
              )}
            >
              {canReorder ? (
                // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- a pointer-only drag handle; the move buttons are the keyboard and touch equivalent
                <span
                  draggable={!busy}
                  onDragStart={onDragStart(index)}
                  onDragEnd={endDrag}
                  title="Drag to change the order"
                  data-testid={`drag-handle-${index + 1}`}
                  className="hidden cursor-grab text-muted-foreground active:cursor-grabbing sm:inline-flex"
                >
                  <GripVertical aria-hidden className="size-4" />
                </span>
              ) : null}
              <MemberCells member={member} number={index + 1} />
              {canReorder ? (
                <span className="flex">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Move ${member.name} up`}
                    disabled={index === 0 || saveOrder.isPending}
                    onClick={() => move(index, index - 1)}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Move ${member.name} down`}
                    disabled={index === list.length - 1 || saveOrder.isPending}
                    onClick={() => move(index, index + 1)}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                </span>
              ) : null}
              {canEdit ? (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove ${member.name} from the collection`}
                  disabled={busy}
                  onClick={() => replace.mutate({ remove: member.productId })}
                >
                  <X aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      <p className="sr-only" aria-live="polite">
        {notice}
      </p>
      {canReorder && dirty ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <p className="mr-auto text-sm text-muted-foreground">The new order is not saved yet.</p>
          <Button variant="ghost" disabled={saveOrder.isPending} onClick={() => setDraft(null)}>
            Discard order
          </Button>
          <Button loading={saveOrder.isPending} onClick={() => saveOrder.mutate(list)}>
            Save this order
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/** An automatic collection can match any number of products, so it is read a page at a time. */
function RuleProducts({ collection }: { collection: CollectionDetail }) {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(PAGE_SIZES[0]);
  const members = useQuery({
    queryKey: [...membersKey(collection.id), { page, limit }],
    queryFn: ({ signal }) => collectionsApi.members(collection.id, { page, limit }, signal),
    ...cachePolicy.list,
  });

  if (members.isPending) return <SectionLoader label="Loading products…" />;
  if (members.error)
    return <ErrorState error={members.error} onRetry={() => void members.refetch()} compact />;
  const { items, meta } = members.data;
  const first = (meta.page - 1) * meta.limit;

  return (
    <section aria-labelledby="members-heading" className="flex flex-col gap-4">
      <Heading total={meta.total}>
        Chosen by the rules and refreshed when products change. Edit the rules to change who is in.
      </Heading>
      {meta.total === 0 ? (
        <EmptyState
          title="No products yet"
          description="No published product matches the rules."
          compact
        />
      ) : (
        <div className="rounded-md border">
          <ol className="flex flex-col divide-y" aria-label="Products in this collection">
            {items.map((member, index) => (
              <li key={member.productId} className="flex items-center gap-2 px-3 py-2 text-sm">
                <MemberCells member={member} number={first + index + 1} />
              </li>
            ))}
          </ol>
          <DataTablePagination
            meta={meta}
            onPageChange={setPage}
            onLimitChange={(next) => {
              setLimit(next);
              setPage(1);
            }}
            busy={members.isFetching}
          />
        </div>
      )}
    </section>
  );
}
