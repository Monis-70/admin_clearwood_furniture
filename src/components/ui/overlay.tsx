'use client';

import type { Placement } from '@floating-ui/react-dom';
import { Slot } from 'radix-ui';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { lazyModule, preload, useLazyModule } from '@/lib/lazy-module';

const OPEN_DELAY_MS = 300;
const CLOSE_DELAY_MS = 120;

/** The positioned bubble (floating-ui) loads with the first tooltip that opens (ADM-57). */
const bubbleCode = lazyModule(() => import('./tooltip-bubble'));

interface TooltipState {
  open: boolean;
  reference: HTMLElement | null;
  setReference(element: HTMLElement | null): void;
  show(immediately: boolean): void;
  hide(immediately: boolean): void;
}

const TooltipContext = createContext<TooltipState | null>(null);

function useTooltip(): TooltipState {
  const state = useContext(TooltipContext);
  if (!state) throw new Error('Tooltip parts must be inside <Tooltip>');
  return state;
}

/**
 * A visual hint on hover or keyboard focus. It is deliberately `aria-hidden`: every caller already
 * exposes the same text to assistive technology (an aria-label, aria-describedby or sr-only text).
 * Escape dismisses it and the pointer can move onto it (WCAG 1.4.13). The bubble is positioned
 * with floating-ui, fetched when a tooltip first opens (on hover, during the open delay).
 */
function Tooltip({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState<HTMLElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const schedule = useCallback((next: boolean, delay: number) => {
    clearTimeout(timer.current);
    if (delay === 0) setOpen(next);
    else timer.current = setTimeout(() => setOpen(next), delay);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') schedule(false, 0);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, schedule]);

  const state = useMemo<TooltipState>(
    () => ({
      open,
      reference,
      setReference,
      show: (immediately) => schedule(true, immediately ? 0 : OPEN_DELAY_MS),
      hide: (immediately) => schedule(false, immediately ? 0 : CLOSE_DELAY_MS),
    }),
    [open, reference, schedule],
  );

  return <TooltipContext.Provider value={state}>{children}</TooltipContext.Provider>;
}

/** Always wraps its single child (the former `asChild` behaviour); the prop is accepted for clarity. */
function TooltipTrigger({ children }: { asChild?: boolean; children: ReactNode }) {
  const { setReference, show, hide } = useTooltip();
  return (
    <Slot.Root
      data-slot="tooltip-trigger"
      ref={setReference}
      onPointerEnter={(event) => {
        if (event.pointerType === 'touch') return;
        preload(bubbleCode);
        show(false);
      }}
      onPointerLeave={() => hide(false)}
      onPointerDown={() => hide(true)}
      onFocus={() => show(true)}
      onBlur={() => hide(true)}
    >
      {children}
    </Slot.Root>
  );
}

function TooltipContent({
  className,
  side = 'top',
  sideOffset = 4,
  children,
}: {
  className?: string;
  side?: Placement;
  sideOffset?: number;
  children: ReactNode;
}) {
  const { open, reference, show, hide } = useTooltip();
  const bubble = useLazyModule(bubbleCode, open);
  if (!open || !reference || !bubble) return null;
  return (
    <bubble.TooltipBubble
      reference={reference}
      side={side}
      sideOffset={sideOffset}
      className={className}
      onPointerEnter={() => show(true)}
      onPointerLeave={() => hide(false)}
    >
      {children}
    </bubble.TooltipBubble>
  );
}

export { Tooltip, TooltipContent, TooltipTrigger };
