'use client';

import { Toaster as Sonner, type ToasterProps } from 'sonner';

/**
 * Success toasts dismiss after 4 s; errors stay until dismissed (see showErrorToast). They open
 * below the 56 px header, so they never cover the account menu, the environment badge or a
 * sheet's Close button.
 */
function Toaster(props: ToasterProps) {
  return (
    <Sonner
      position="top-right"
      offset={{ top: 72 }}
      mobileOffset={{ top: 64 }}
      closeButton
      duration={4000}
      toastOptions={{
        classNames: {
          toast: 'rounded-md border border-border bg-card text-foreground shadow-overlay',
          description: 'text-muted-foreground',
          actionButton: 'bg-primary text-primary-foreground',
          cancelButton: 'bg-secondary text-secondary-foreground',
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
