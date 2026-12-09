'use client';

import { useEffect } from 'react';

import { cn } from '@/lib/utils';

/** The words of a refusal under the control it names (L4); nothing when there are none. */
export function FieldRefusal({
  id,
  message,
  className,
}: {
  id: string;
  message: string | null | undefined;
  className?: string;
}) {
  if (!message) return null;
  return (
    <p id={id} className={cn('text-xs font-medium text-destructive', className)}>
      {message}
    </p>
  );
}

/** A control's aria while a refusal names it: invalid, and described by the refusal's words. */
export function refusedControl(
  refusalId: string,
  message: string | null | undefined,
  describedBy?: string,
): { 'aria-invalid': true | undefined; 'aria-describedby': string | undefined } {
  return {
    'aria-invalid': message ? true : undefined,
    'aria-describedby':
      [describedBy, message ? refusalId : undefined].filter(Boolean).join(' ') || undefined,
  };
}

/** Moves focus to the control a new refusal names, as a form does (L4). */
export function useRefusalFocus(error: unknown, controlId: string | null | undefined) {
  useEffect(() => {
    if (error && controlId) document.getElementById(controlId)?.focus();
  }, [error, controlId]);
}
