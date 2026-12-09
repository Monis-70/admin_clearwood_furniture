'use client';

import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

export interface TabNavItem<T extends string> {
  id: T;
  label: string;
}

const KEY_MOVES: Readonly<Record<string, (at: number, last: number) => number>> = {
  ArrowRight: (at, last) => (at === last ? 0 : at + 1),
  ArrowLeft: (at, last) => (at === 0 ? last : at - 1),
  Home: () => 0,
  End: (_at, last) => last,
};

/**
 * Tabs whose choice lives in the URL (UX-55): the WAI-ARIA tabs pattern with manual activation.
 * Every tab controls the one panel, which the selected tab names; only the selected tab is in the
 * Tab order; Left and Right (wrapping), Home and End move between tabs and Enter or Space opens
 * one. Panels load data, so moving never opens a tab by itself.
 */
export function TabNav<T extends string>({
  label,
  tabs,
  value,
  onSelect,
  children,
  className,
}: {
  label: string;
  tabs: readonly TabNavItem<T>[];
  value: T;
  onSelect(id: T): void;
  children: ReactNode;
  className?: string;
}) {
  const base = useId();
  const list = useRef<HTMLDivElement>(null);
  const panelId = `${base}-panel`;
  const tabId = (id: T) => `${base}-tab-${id}`;

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const moveTo = KEY_MOVES[event.key];
    if (!moveTo) return;
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [])];
    const at = buttons.indexOf(event.currentTarget);
    if (at < 0) return;
    event.preventDefault();
    buttons[moveTo(at, buttons.length - 1)]?.focus();
  };

  return (
    <>
      <div
        ref={list}
        role="tablist"
        aria-label={label}
        className={cn('mb-4 flex flex-wrap gap-1 border-b', className)}
      >
        {tabs.map((tab) => {
          const selected = tab.id === value;
          return (
            <button
              key={tab.id}
              id={tabId(tab.id)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              className={cn(
                '-mb-px min-h-11 border-b-2 px-3 py-2 text-sm lg:min-h-0',
                selected
                  ? 'border-primary font-medium text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
              onKeyDown={onKeyDown}
              onClick={() => onSelect(tab.id)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id={panelId} aria-labelledby={tabId(value)}>
        {children}
      </div>
    </>
  );
}
