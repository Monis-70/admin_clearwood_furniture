import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { expectNoA11yViolations } from '@/tests/render';

import { TabNav } from './tab-nav';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'payments', label: 'Payments' },
  { id: 'history', label: 'History' },
] as const;
type Tab = (typeof TABS)[number]['id'];

function Harness({ onSelect }: { onSelect(id: Tab): void }) {
  const [tab, setTab] = useState<Tab>('overview');
  return (
    <>
      <button type="button">Before</button>
      <TabNav
        label="Order"
        tabs={TABS}
        value={tab}
        onSelect={(id) => {
          onSelect(id);
          setTab(id);
        }}
      >
        <p>{tab} panel</p>
      </TabNav>
      <button type="button">After</button>
    </>
  );
}

describe('TabNav (UX-55)', () => {
  it('is one Tab stop; arrows, Home and End move between tabs; Enter or Space opens one', async () => {
    const onSelect = vi.fn();
    const { container } = render(<Harness onSelect={onSelect} />);
    const user = userEvent.setup();
    const tab = (name: string) => screen.getByRole('tab', { name });

    const panel = screen.getByRole('tabpanel', { name: 'Overview' });
    for (const name of ['Overview', 'Payments', 'History'])
      expect(tab(name)).toHaveAttribute('aria-controls', panel.id);

    await user.click(screen.getByRole('button', { name: 'Before' }));
    await user.tab();
    expect(tab('Overview')).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();

    await user.tab({ shift: true });
    await user.keyboard('{ArrowLeft}');
    expect(tab('History')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(tab('Overview')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(tab('Payments')).toHaveFocus();
    // Moving never opens a tab: its panel would load data.
    expect(onSelect).not.toHaveBeenCalled();
    expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');

    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenLastCalledWith('payments');
    expect(screen.getByRole('tabpanel', { name: 'Payments' })).toHaveTextContent('payments panel');
    expect(tab('Payments')).toHaveAttribute('tabindex', '0');
    expect(tab('Overview')).toHaveAttribute('tabindex', '-1');

    await user.keyboard('{End}');
    expect(tab('History')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(tab('Overview')).toHaveFocus();
    await user.keyboard(' ');
    expect(onSelect).toHaveBeenLastCalledWith('overview');
    await expectNoA11yViolations(container);
  });
});
