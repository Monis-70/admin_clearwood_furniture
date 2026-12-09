'use client';

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

import { Members } from './customer-group-dialogs';

/** A customer group's members, in a sheet loaded only when a group is opened (L11). */
export function CustomerGroupSheet({
  id,
  title,
  canManage,
  onClose,
}: {
  id: string;
  title: string;
  canManage: boolean;
  onClose(): void;
}) {
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent className="w-full overflow-y-auto p-4 sm:max-w-xl sm:p-6">
        <SheetHeader className="p-0 pr-10">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>Members of this group</SheetDescription>
        </SheetHeader>
        <Members id={id} canManage={canManage} />
      </SheetContent>
    </Sheet>
  );
}
