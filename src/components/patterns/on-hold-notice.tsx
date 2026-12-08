import { PauseCircle } from 'lucide-react';

import { cn } from '@/lib/utils';

export type OnHoldDomain =
  'payments' | 'refunds' | 'returns' | 'shipping' | 'email' | 'otp' | 'messages';

/** Fixed copy for integrations that are deliberately inactive in this release. */
export const ON_HOLD_COPY: Readonly<
  Record<OnHoldDomain, { title: string; body: string; stillWorks: string }>
> = {
  payments: {
    title: 'Online payment starts later',
    body: 'Until the payment gateway (Razorpay) is switched on, new orders are paid by cash on delivery only. Orders paid online before keep their payments.',
    stillWorks: 'Cash on delivery works normally, its refunds included.',
  },
  refunds: {
    title: 'Online refunds start later',
    body: 'An online payment (UPI, card, net banking) goes back through the payment gateway, which is not switched on yet: its refund is recorded and waits.',
    stillWorks:
      'Cash-on-delivery refunds work: approve them, pay the customer, then record the payout.',
  },
  returns: {
    title: 'Customer returns are not enabled',
    body: 'The returns feature is switched off, so customers cannot request returns and no return appears here.',
    stillWorks: 'Orders, shipments and delivery exceptions work normally.',
  },
  shipping: {
    title: 'Courier integration is not enabled',
    body: 'Shipments are handled manually. Courier booking, pickup and live tracking (Shiprocket) are on hold.',
    stillWorks: 'Manual shipments with tracking numbers work normally.',
  },
  email: {
    title: 'Email delivery is not enabled',
    body: 'Emails are recorded but not sent, so password-reset and invitation emails never arrive.',
    stillWorks: 'Admins receive a temporary password from whoever creates or resets their account.',
  },
  otp: {
    title: 'SMS and WhatsApp codes are not enabled',
    body: 'One-time codes are recorded but not delivered.',
    stillWorks: 'Admin sign-in uses email and password only.',
  },
  messages: {
    title: 'Messages to customers are not sent yet',
    body: 'E-mail, SMS and WhatsApp delivery is on hold, so order and delivery messages are recorded here as skipped and do not reach customers.',
    stillWorks:
      'Orders and shipments work normally; contact customers directly when they need to know.',
  },
};

export function OnHoldNotice({ domain, className }: { domain: OnHoldDomain; className?: string }) {
  const copy = ON_HOLD_COPY[domain];
  return (
    <div
      className={cn(
        'flex gap-3 rounded-md border border-warning/25 bg-warning-bg px-4 py-3 text-sm',
        className,
      )}
    >
      <PauseCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="flex flex-col gap-1">
        <p className="font-semibold text-warning">{copy.title}</p>
        <p className="text-foreground/90">{copy.body}</p>
        <p className="text-muted-foreground">{copy.stillWorks}</p>
      </div>
    </div>
  );
}
