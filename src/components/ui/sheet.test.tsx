import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { Button } from './button';
import { Tooltip, TooltipContent, TooltipTrigger } from './overlay';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from './sheet';

function ShipmentSheet() {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button>Open the shipment</Button>
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Shipment CWS/2026-27/000006</SheetTitle>
          <SheetDescription>Where the parcel is.</SheetDescription>
        </SheetHeader>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-sm" aria-label="Copy the tracking number">
              C
            </Button>
          </TooltipTrigger>
          <TooltipContent>Copy the tracking number</TooltipContent>
        </Tooltip>
      </SheetContent>
    </Sheet>
  );
}

describe('Sheet (UX-73)', () => {
  it('opens on its title, so no tooltip opens over the actions', async () => {
    const user = userEvent.setup();
    render(<ShipmentSheet />);
    await user.click(screen.getByRole('button', { name: 'Open the shipment' }));

    const title = await screen.findByRole('heading', { name: 'Shipment CWS/2026-27/000006' });
    expect(title).toHaveFocus();
    const copy = screen.getByRole('button', { name: 'Copy the tracking number' });
    expect(copy).not.toHaveFocus();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByText('Copy the tracking number', { ignore: '[aria-label]' })).toBeNull();

    // The keyboard still reaches the actions next.
    await user.tab();
    expect(copy).toHaveFocus();
  });
});
