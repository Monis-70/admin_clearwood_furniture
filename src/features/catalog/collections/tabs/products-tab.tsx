'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, GripVertical, Undo2, X } from 'lucide-react';
import Link from 'next/link';
import { useState, type DragEvent, type ReactNode } from 'react';

import type { AdminCollectionProductDto } from '@shared/types/catalogAdmin';

import { DataTablePagination } from '@/components/patterns/data-table/data-table-pagination';
import { PAGE_SIZES } from '@/components/patterns/data-table/use-list-params';
import { FieldRefusal, useRefusalFocus } from '@/components/patterns/form/field-refusal';
import { FormAlert } from '@/components/patterns/form/form-alert';
import { useUnsavedChangesGuard } from '@/components/patterns/form/use-unsaved-changes-guard';
import { EmptyState, ErrorState, SectionLoader } from '@/components/patterns/states';
import { StatusBadge } from '@/components/patterns/status-badge';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { collectionsRoutes } from '@/lib/api/routes/collections';
import { formatCount, formatNumber } from '@/lib/format/datetime';
import { notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';
import { cn } from '@/lib/utils';
import { refusedRow, splitRefusal } from '@/lib/validation/server-errors';

import { catalogKeys } from '../../api';
import { PUBLICATION } from '../../model';
import { ProductSearch } from '../../product-search';
import { productHref } from '../../products/href';
import { collectionKeys, collectionsApi, type CollectionDetail } from '../api';

import {
  addMember,
  draftMember,
  memberChanges,
  memberRows,
  moveMember,
  reconcileMembers,
  removeMember,
  restoreMember,
  type MemberChanges,
  type MembersDraft,
} from './collection-draft';
import { MEMBER_DRAG_TYPE, reorderBatches, withDraft } from './member-order';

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

function MemberCells({
  member,
  number,
  removed = false,
}: {
  member: AdminCollectionProductDto;
  /** Its place once saved; none for a product leaving on Save. */
  number: number | null;
  removed?: boolean;
}) {
  return (
    <>
      <span className="tabular w-8 shrink-0 text-right text-muted-foreground">
        {number === null ? '' : formatNumber(number)}
      </span>
      <Link
        href={productHref(member.productId)}
        className={cn(
          'min-w-0 flex-1 truncate font-medium hover:underline',
          removed && 'text-muted-foreground line-through',
        )}
      >
        {member.name}
      </Link>
      <span className="hidden font-mono text-xs text-muted-foreground sm:inline">{member.sku}</span>
      <StatusBadge status={member.publication} registry={PUBLICATION} />
    </>
  );
}

/**
 * A hand-picked collection (UX-49, L1): adding, removing and reordering change a draft; Save sends
 * it in the API's order (who is in, then where), and a refused step leaves the rest unsaved.
 */
function ManualProducts({ collection }: { collection: CollectionDetail }) {
  const { canCall } = usePermissions();
  const queryClient = useQueryClient();
  const members = useQuery({
    queryKey: membersKey(collection.id),
    queryFn: ({ signal }) => wholeList(collection.id, signal),
    ...cachePolicy.list,
  });
  const [draft, setDraft] = useState<MembersDraft | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  // The membership the last PUT sent: a refusal's `productIds.N` counts its products.
  const [sent, setSent] = useState<string[]>([]);

  const server = members.data?.items ?? [];
  const view = reconcileMembers(draft, server);
  const rows = memberRows(view, server);
  const changes = memberChanges(view, server);
  const dirty = changes.count > 0;
  useUnsavedChangesGuard(
    dirty,
    'This collection has unsaved product changes. Leave this page and lose them?',
  );

  /** Every write is followed by a fresh read, so the list shows what is stored. */
  const reread = async () => {
    void queryClient.invalidateQueries({ queryKey: catalogKeys.all });
    await queryClient.invalidateQueries({ queryKey: collectionKeys.all });
  };
  const freshMembers = () =>
    queryClient.fetchQuery({
      queryKey: membersKey(collection.id),
      queryFn: ({ signal }) => wholeList(collection.id, signal),
      staleTime: 0,
    });
  const save = useMutation({
    mutationFn: async (plan: MemberChanges) => {
      if (plan.added.length > 0 || plan.removed.length > 0) {
        // The PUT replaces the whole membership, so it is built on a read made for this write: a
        // product added elsewhere meanwhile (the bulk "Add to a collection", another admin) stays.
        const fresh = await freshMembers();
        // Grown past one saved list meanwhile: the tab now says so and saves nothing.
        if (!fresh.complete) return false;
        const current = fresh.items.map((member) => member.productId);
        const leaving = new Set(plan.removed);
        const membership = [
          ...current.filter((id) => !leaving.has(id)),
          ...plan.added.filter((id) => !current.includes(id)),
        ];
        setSent(membership);
        await collectionsApi.setProducts(collection.id, membership);
      }
      if (plan.moved) {
        // Positions are sent from a read of where the API put every product.
        const placed = await freshMembers();
        for (const items of reorderBatches(withDraft(plan.desired, placed.items))) {
          await collectionsApi.reorderProducts(collection.id, items);
        }
      }
      return true;
    },
    onSuccess: async (saved, plan) => {
      await reread();
      if (!saved) return;
      setDraft(null);
      notifySuccess('Collection products saved', `${formatCount(plan.count, 'change')} saved.`);
    },
    // What was applied before a refusal is stored; the rest stays as unsaved changes.
    onError: () => void reread(),
  });
  // 0ea0960: a member the API refuses names `productIds.N`; it shows on that product's row.
  const refusal = splitRefusal(
    save.error,
    sent.map((_, i) => `productIds.${i}`),
  );
  const named = refusedRow(refusal.fields, 'productIds', sent);
  useRefusalFocus(save.error, named ? `member-${named.row}` : null);

  if (members.isPending) return <SectionLoader label="Loading products…" />;
  if (members.error)
    return <ErrorState error={members.error} onRetry={() => void members.refetch()} compact />;

  const { items, total, complete } = members.data;
  const open = !collection.deletedAt && complete;
  const canEdit = open && canCall(collectionsRoutes.setProducts);
  const canReorder = open && canCall(collectionsRoutes.reorderProducts);
  const busy = save.isPending;
  const listed = new Set(rows.filter((row) => !row.removed).map((row) => row.member.productId));
  const keptIds = rows.filter((row) => !row.removed).map((row) => row.member.productId);
  const kept = keptIds.length;
  const numbered = rows.map((row) => ({
    ...row,
    number: row.removed ? null : keptIds.indexOf(row.member.productId) + 1,
  }));

  const edit = (next: MembersDraft, message: string) => {
    setDraft(next);
    setNotice(message);
  };
  const keptIndexes = numbered.flatMap((row, index) => (row.removed ? [] : [index]));
  /** The nearest row above or below that stays: a row leaving on save is stepped over. */
  const neighbour = (index: number, step: -1 | 1) =>
    keptIndexes[keptIndexes.indexOf(index) + step] ?? -1;
  const move = (from: number, to: number) => {
    const row = numbered[from];
    if (!row || row.removed || from === to || to < 0) return;
    const next = moveMember(view, from, to);
    const position =
      next.order.filter((id) => !next.removed.has(id)).indexOf(row.member.productId) + 1;
    edit(next, `${row.member.name} moved to position ${position} of ${kept}. Not saved yet.`);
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
          Add, remove and reorder, then choose Save products: nothing changes on the storefront
          before that. New products go at the end; drag or use the arrows to change the order.
        </Alert>
      ) : null}
      {canEdit ? (
        <ProductSearch
          label="Add a product"
          actionLabel="Add"
          exclude={listed}
          onPick={(product) => {
            if (!busy)
              edit(addMember(view, draftMember(product)), `${product.name} added. Not saved yet.`);
          }}
        />
      ) : null}
      {rows.length === 0 ? (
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
          {numbered.map(({ member, added, removed, number }, index) => (
            // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- a drop target for pointer drags; the move buttons do the same by keyboard and touch
            <li
              key={member.productId}
              id={`member-${member.productId}`}
              tabIndex={named?.row === member.productId ? -1 : undefined}
              aria-describedby={
                named?.row === member.productId ? `member-${member.productId}-refusal` : undefined
              }
              onDragOver={canReorder ? onDragOver(index) : undefined}
              onDrop={canReorder ? onDrop(index) : undefined}
              className={cn(
                'flex flex-wrap items-center gap-2 px-3 py-2 text-sm',
                removed && 'bg-muted/40',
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
                  draggable={!busy && !removed}
                  onDragStart={onDragStart(index)}
                  onDragEnd={endDrag}
                  title={removed ? undefined : 'Drag to change the order'}
                  data-testid={`drag-handle-${index + 1}`}
                  className={cn(
                    'hidden text-muted-foreground sm:inline-flex',
                    removed ? 'invisible' : 'cursor-grab active:cursor-grabbing',
                  )}
                >
                  <GripVertical aria-hidden className="size-4" />
                </span>
              ) : null}
              <MemberCells member={member} number={number} removed={removed} />
              {added ? <Badge tone="info">Added</Badge> : null}
              {removed ? <Badge tone="neutral">Leaves on save</Badge> : null}
              {canReorder && !removed ? (
                <span className="flex">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Move ${member.name} up`}
                    disabled={neighbour(index, -1) < 0 || busy}
                    onClick={() => move(index, neighbour(index, -1))}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Move ${member.name} down`}
                    disabled={neighbour(index, 1) < 0 || busy}
                    onClick={() => move(index, neighbour(index, 1))}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                </span>
              ) : null}
              {canEdit && removed ? (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Undo removing ${member.name}`}
                  disabled={busy}
                  onClick={() =>
                    edit(restoreMember(view, member.productId), `${member.name} stays in.`)
                  }
                >
                  <Undo2 aria-hidden />
                  Undo
                </Button>
              ) : canEdit ? (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove ${member.name} from the collection`}
                  disabled={busy}
                  onClick={() =>
                    edit(
                      removeMember(view, member.productId),
                      added
                        ? `${member.name} taken out again.`
                        : `${member.name} leaves the collection on save.`,
                    )
                  }
                >
                  <X aria-hidden />
                </Button>
              ) : null}
              <FieldRefusal
                id={`member-${member.productId}-refusal`}
                message={named?.row === member.productId ? named.message : null}
                className="basis-full"
              />
            </li>
          ))}
        </ol>
      )}
      <p className="sr-only" aria-live="polite">
        {notice}
      </p>
      {dirty || save.isPending || save.error ? (
        <div className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-2 border-t bg-background px-1 py-3">
          <FormAlert error={refusal.top} messages={refusal.messages} />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span role="status" className="mr-auto text-sm text-muted-foreground">
              {dirty ? formatCount(changes.count, 'unsaved change') : 'All changes saved'}
            </span>
            <Button
              variant="ghost"
              disabled={!dirty || busy}
              onClick={() => {
                setDraft(null);
                save.reset();
                setNotice('Changes discarded.');
              }}
            >
              Discard
            </Button>
            <Button loading={busy} disabled={!dirty || !open} onClick={() => save.mutate(changes)}>
              Save products
            </Button>
          </div>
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
