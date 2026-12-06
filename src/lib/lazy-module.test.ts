import { describe, expect, it, vi } from 'vitest';

import { lazyModule } from './lazy-module';

describe('lazyModule', () => {
  it('fetches once, shares the module, and tries again after a failed fetch', async () => {
    const importer = vi
      .fn<() => Promise<{ answer: number }>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ answer: 42 });
    const code = lazyModule(importer);

    await expect(code.load()).rejects.toThrow('offline');
    expect(code.current).toBeUndefined();

    const [first, second] = await Promise.all([code.load(), code.load()]);
    expect(first).toBe(second);
    expect(code.current).toEqual({ answer: 42 });
    expect(importer).toHaveBeenCalledTimes(2);
  });
});
