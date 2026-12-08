import type { AdminCollectionProductDto, AdminProductSummaryDto } from '@shared/types/catalogAdmin';

/**
 * The unsaved changes to a hand-picked collection's products (UX-49, lead decision L1): adding,
 * removing and reordering change only the draft until Save. A removed product keeps its place,
 * dimmed, so it can be put back. The server decides what is stored; every save is followed by a
 * read, and the draft is laid over that read again.
 */
export interface MembersDraft {
  /** Every product shown, in the order to save: kept, added and removed ones in place. */
  order: readonly string[];
  /** Products added in this draft, with what the list shows of them. */
  added: Readonly<Record<string, AdminCollectionProductDto>>;
  /** Stored products to take out on Save. */
  removed: ReadonlySet<string>;
}

export interface MemberRow {
  member: AdminCollectionProductDto;
  added: boolean;
  removed: boolean;
}

const EMPTY: ReadonlySet<string> = new Set();

/**
 * The draft over the latest read. What a save (or another admin) already applied drops out of the
 * draft: an added product now stored is simply in the list, a removed one is gone. A product added
 * elsewhere meanwhile joins at the end, where the API put it.
 */
export function reconcileMembers(
  draft: MembersDraft | null,
  server: readonly AdminCollectionProductDto[],
): MembersDraft {
  const stored = server.map((member) => member.productId);
  if (!draft) return { order: stored, added: {}, removed: EMPTY };
  const inServer = new Set(stored);
  const added = Object.fromEntries(Object.entries(draft.added).filter(([id]) => !inServer.has(id)));
  const removed = new Set([...draft.removed].filter((id) => inServer.has(id)));
  const order = draft.order.filter((id) => inServer.has(id) || id in added);
  const listed = new Set(order);
  return { order: [...order, ...stored.filter((id) => !listed.has(id))], added, removed };
}

export function memberRows(
  view: MembersDraft,
  server: readonly AdminCollectionProductDto[],
): MemberRow[] {
  const byId = new Map(server.map((member) => [member.productId, member]));
  return view.order.flatMap((id) => {
    const member = byId.get(id) ?? view.added[id];
    return member ? [{ member, added: id in view.added, removed: view.removed.has(id) }] : [];
  });
}

/** A product picked in the search, shown as a member until it is saved. */
export function draftMember(product: AdminProductSummaryDto): AdminCollectionProductDto {
  return {
    productId: product.id,
    sku: product.sku,
    name: product.name,
    slug: product.slug,
    status: product.status,
    visibility: product.visibility,
    publication: product.publication,
    position: -1,
  };
}

/** Adds at the end; adding a product removed in this draft puts it back where it was. */
export function addMember(view: MembersDraft, member: AdminCollectionProductDto): MembersDraft {
  const id = member.productId;
  if (view.removed.has(id)) return restoreMember(view, id);
  if (view.order.includes(id)) return view;
  return { ...view, order: [...view.order, id], added: { ...view.added, [id]: member } };
}

/** A product added in this draft just leaves it; a stored one is marked for removal. */
export function removeMember(view: MembersDraft, id: string): MembersDraft {
  if (id in view.added) {
    return {
      ...view,
      order: view.order.filter((other) => other !== id),
      added: Object.fromEntries(Object.entries(view.added).filter(([other]) => other !== id)),
    };
  }
  return { ...view, removed: new Set([...view.removed, id]) };
}

export function restoreMember(view: MembersDraft, id: string): MembersDraft {
  return { ...view, removed: new Set([...view.removed].filter((other) => other !== id)) };
}

export function moveMember(view: MembersDraft, from: number, to: number): MembersDraft {
  const { order } = view;
  if (from === to || from < 0 || to < 0 || from >= order.length || to >= order.length) return view;
  const next = [...order];
  const [id] = next.splice(from, 1);
  next.splice(to, 0, id!);
  return { ...view, order: next };
}

export interface MemberChanges {
  added: string[];
  removed: string[];
  /** The order to save once the products are in: kept and added ones, removed ones left out. */
  desired: string[];
  /** Whether that order differs from where the API puts them (kept in place, new at the end). */
  moved: boolean;
  count: number;
}

export function memberChanges(
  view: MembersDraft,
  server: readonly AdminCollectionProductDto[],
): MemberChanges {
  const added = view.order.filter((id) => id in view.added);
  const removed = view.order.filter((id) => view.removed.has(id));
  const desired = view.order.filter((id) => !view.removed.has(id));
  const placed = [
    ...server.map((member) => member.productId).filter((id) => !view.removed.has(id)),
    ...added,
  ];
  const moved = desired.some((id, index) => placed[index] !== id);
  return {
    added,
    removed,
    desired,
    moved,
    count: added.length + removed.length + (moved ? 1 : 0),
  };
}
