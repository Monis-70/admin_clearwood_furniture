'use client';

import {
  autoUpdate,
  flip,
  offset,
  shift,
  useFloating,
  type Placement,
} from '@floating-ui/react-dom';
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { cn } from '@/lib/utils';

/** The positioned part of `<TooltipContent>`; `overlay.tsx` loads it on first use (ADM-57). */
export function TooltipBubble({
  reference,
  side,
  sideOffset,
  className,
  onPointerEnter,
  onPointerLeave,
  children,
}: {
  reference: HTMLElement;
  side: Placement;
  sideOffset: number;
  className?: string;
  onPointerEnter(): void;
  onPointerLeave(): void;
  children: ReactNode;
}) {
  const [floating, setFloating] = useState<HTMLDivElement | null>(null);
  const { floatingStyles } = useFloating({
    open: true,
    placement: side,
    elements: { reference, floating },
    middleware: [offset(sideOffset), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  return createPortal(
    <div
      ref={setFloating}
      aria-hidden
      data-slot="tooltip-content"
      style={floatingStyles}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      className={cn(
        'z-50 w-max max-w-xs animate-in rounded-md bg-foreground px-3 py-1.5 text-xs leading-snug text-background fade-in-0',
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}
