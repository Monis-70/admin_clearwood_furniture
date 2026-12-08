import type { AdminCollectionProductDto } from '@shared/types/catalogAdmin';

/** `reorderSchema` takes at most 500 items in one call. */
export const REORDER_BATCH = 500;

/** Custom drag type, so a dragged file or link is never taken for a product. */
export const MEMBER_DRAG_TYPE = 'application/x-clearwood-collection-product';

/**
 * The unsaved order laid over the latest read: products still in keep their place in the draft,
 * and any added since then follow at the end, where the API appended them.
 */
export function withDraft(
  draft: readonly string[] | null,
  members: readonly AdminCollectionProductDto[],
): readonly AdminCollectionProductDto[] {
  if (!draft) return members;
  const byId = new Map(members.map((member) => [member.productId, member]));
  const drafted = new Set(draft);
  return [
    ...draft.flatMap((id) => byId.get(id) ?? []),
    ...members.filter((member) => !drafted.has(member.productId)),
  ];
}

/**
 * The order shown, as positions 0, 1, 2…: only products whose stored position differs are sent,
 * in batches the API accepts. Products left out already hold the position they are shown at.
 */
export function reorderBatches(
  list: readonly AdminCollectionProductDto[],
): { id: string; position: number }[][] {
  const changed = list.flatMap((member, position) =>
    member.position === position ? [] : [{ id: member.productId, position }],
  );
  const batches: { id: string; position: number }[][] = [];
  for (let start = 0; start < changed.length; start += REORDER_BATCH) {
    batches.push(changed.slice(start, start + REORDER_BATCH));
  }
  return batches;
}
