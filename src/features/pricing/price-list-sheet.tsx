'use client';

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

import { PriceListItems } from './price-list-dialogs';

/** One price list's prices, in a sheet loaded only when a list is opened (L11). */
export function PriceListSheet({
  id,
  title,
  description,
  onClose,
}: {
  id: string;
  title: string;
  description: string;
  onClose(): void;
}) {
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent className="w-full overflow-y-auto p-4 sm:max-w-2xl sm:p-6">
        <SheetHeader className="p-0 pr-10">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <PriceListItems id={id} />
      </SheetContent>
    </Sheet>
  );
}
