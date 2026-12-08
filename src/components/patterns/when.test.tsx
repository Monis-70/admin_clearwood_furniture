import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { When } from './when';

describe('When (UX-53)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-07T05:00:00.000Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('shows the IST date first, with "how long ago" beneath it while that is days', () => {
    render(<When value="2026-12-04T05:00:00.000Z" time={false} />);
    expect(screen.getByText('04 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('3 days ago')).toBeInTheDocument();
  });

  it('never repeats the date as its own hint', () => {
    const { container } = render(<When value="2026-09-25T09:37:00.000Z" />);
    expect(container).toHaveTextContent(/^25 Sep 2026, 15:07\sIST$/);
  });
});
