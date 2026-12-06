import { describe, expect, it } from 'vitest';

import type { AdminCollectionProductDto } from '@shared/types/catalogAdmin';

import { REORDER_BATCH, reorderBatches, withDraft } from './member-order';

const member = (productId: string, position: number): AdminCollectionProductDto => ({
  productId,
  sku: productId.toUpperCase(),
  name: productId,
  slug: productId,
  status: 'ACTIVE',
  visibility: 'VISIBLE',
  publication: 'LIVE',
  position,
});

describe('collection member order', () => {
  it('sends only the products whose stored position differs from the place shown', () => {
    const list = [member('c', 5), member('a', 1), member('b', 2)];
    expect(reorderBatches(list)).toEqual([[{ id: 'c', position: 0 }]]);
    expect(reorderBatches([member('a', 0), member('b', 1)])).toEqual([]);
  });

  it('splits a large reorder into batches the API accepts', () => {
    const reversed = Array.from({ length: 1_000 }, (_, i) => member(`p${i}`, 999 - i));
    const batches = reorderBatches(reversed);
    expect(batches.map((batch) => batch.length)).toEqual([REORDER_BATCH, REORDER_BATCH]);
    expect(batches[1]![REORDER_BATCH - 1]).toEqual({ id: 'p999', position: 999 });
  });

  it('keeps an unsaved order over a fresh read: removed products drop out, new ones follow at the end', () => {
    const read = [member('a', 0), member('c', 2), member('d', 3)];
    expect(withDraft(['c', 'b', 'a'], read).map((m) => m.productId)).toEqual(['c', 'a', 'd']);
    expect(withDraft(null, read)).toBe(read);
  });
});
