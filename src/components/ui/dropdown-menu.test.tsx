import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { expectNoA11yViolations } from '@/tests/render';

import type * as Menu from './dropdown-menu';

const menuCode = { fetched: 0 };
let ui: typeof Menu;

/** A fresh copy of the facade, so a test starts with the menu code not yet fetched. */
async function loadFacade(arrival?: Promise<void>) {
  vi.resetModules();
  menuCode.fetched = 0;
  vi.doMock('./dropdown-menu-impl', async (importOriginal) => {
    menuCode.fetched += 1;
    await arrival;
    return importOriginal();
  });
  ui = await import('./dropdown-menu');
}

/** The menu code arrives only when the test says so. */
async function loadFacadeHeldBack() {
  let arrive = () => {};
  await loadFacade(
    new Promise<void>((resolve) => {
      arrive = resolve;
    }),
  );
  return () => act(async () => arrive());
}

beforeEach(() => loadFacade());

function RowMenu({
  product = 'Oak sofa',
  onEdit = () => undefined,
}: {
  product?: string;
  onEdit?: () => void;
}) {
  const {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
  } = ui;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Actions for ${product}`}>
          …
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onEdit}>Edit</DropdownMenuItem>
        <DropdownMenuItem disabled>Archive</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive">Delete…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** While a menu is open the rest of the page is hidden from assistive technology (modal). */
const trigger = (whileOpen = false) =>
  screen.getByRole('button', { name: 'Actions for Oak sofa', hidden: whileOpen });

describe('DropdownMenu loads on first use (ADM-57)', () => {
  it('renders a closed menu button without fetching the menu code', async () => {
    const { container } = render(<RowMenu />);
    expect(trigger()).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(trigger()).toHaveAttribute('data-state', 'closed');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
    expect(menuCode.fetched).toBe(0);
  });

  it('fetches the code on hover and opens on a press with focus on the menu, not an item', async () => {
    const onEdit = vi.fn();
    const user = userEvent.setup();
    render(<RowMenu onEdit={onEdit} />);
    await user.hover(trigger());
    await waitFor(() => expect(menuCode.fetched).toBe(1));

    await user.click(trigger());
    const menu = await screen.findByRole('menu');
    expect(trigger(true)).toHaveAttribute('aria-expanded', 'true');
    expect(menu).toHaveFocus();

    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(menuCode.fetched).toBe(1);
  });

  it('opens from the keyboard on the first item and gives focus back on Escape', async () => {
    const user = userEvent.setup();
    render(<RowMenu />);
    await user.tab();
    expect(trigger()).toHaveFocus();

    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Edit' })).toHaveFocus());
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Delete…' })).toHaveFocus();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(trigger()).toHaveFocus();

    // From now on it is the Radix menu: the next keyboard open behaves the same.
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Edit' })).toHaveFocus());
  });

  it('shows a menu that starts open as soon as its code arrives', async () => {
    const { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } = ui;
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Options</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Options', hidden: true })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('a press on a menu whose defaultOpen is false opens it', async () => {
    const { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } = ui;
    const user = userEvent.setup();
    render(
      <DropdownMenu defaultOpen={false}>
        <DropdownMenuTrigger>Options</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    await user.click(screen.getByRole('button', { name: 'Options' }));
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument();
  });
});

describe('DropdownMenu pressed while its code is on the way', () => {
  it('never opens once Escape took the press back', async () => {
    const arrive = await loadFacadeHeldBack();
    const user = userEvent.setup();
    render(<RowMenu />);
    await user.click(trigger());
    await user.keyboard('{Escape}');
    await arrive();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('menu', { hidden: true })).not.toBeInTheDocument();
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');

    // The code is here now: the next press opens at once.
    await user.click(trigger());
    expect(await screen.findByRole('menu')).toBeInTheDocument();
  });

  it('opens only the menu pressed last', async () => {
    const arrive = await loadFacadeHeldBack();
    const user = userEvent.setup();
    render(
      <>
        <RowMenu />
        <RowMenu product="Teak bed" />
      </>,
    );
    await user.click(trigger());
    await user.click(screen.getByRole('button', { name: 'Actions for Teak bed' }));
    await arrive();
    await screen.findByRole('menu');
    expect(screen.getAllByRole('menu', { hidden: true })).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: 'Actions for Teak bed', hidden: true }),
    ).toHaveAttribute('aria-expanded', 'true');
    expect(trigger(true)).toHaveAttribute('aria-expanded', 'false');
  });
});
