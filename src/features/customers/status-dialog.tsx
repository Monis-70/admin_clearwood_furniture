'use client';

import { useState } from 'react';

import type { AdminCustomerDto } from '@shared/types/auth';

import { FormAlert } from '@/components/patterns/form/form-alert';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { describeError } from '@/lib/api/error-messages';
import { isApiError } from '@/lib/api/errors';
import { notifySuccess } from '@/lib/notify';

import { customersApi } from './api';
import { STATUS_REFUSALS, customerName } from './model';

/** `customerStatusChangeSchema.reason`. */
const REASON_MIN = 3;
const REASON_MAX = 500;

/**
 * Block or unblock (AG-1). The server decides: it gets the version last read and either answers
 * the changed customer or refuses; nothing is assumed about the outcome.
 */
export function CustomerStatusDialog({
  customer,
  onClose,
  onChanged,
}: {
  customer: AdminCustomerDto;
  onClose(): void;
  /** Saved, or refused because the customer changed: the caller reads the customer again. */
  onChanged(): void;
}) {
  // The customer as the dialog opened them. A refetch while it is open (window focus, reconnect)
  // must not turn Block into Unblock or move the version on: a change made by someone else in the
  // meantime has to come back from the server as 409 STALE_RESOURCE.
  const [target] = useState(customer);
  const blocking = target.status !== 'BLOCKED';
  const name = customerName(target);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const trimmed = reason.trim();
  const valid = trimmed.length >= REASON_MIN && trimmed.length <= REASON_MAX;
  const refusal = isApiError(error) ? STATUS_REFUSALS[error.code] : undefined;

  const run = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await customersApi.setStatus(target.id, {
        status: blocking ? 'BLOCKED' : 'ACTIVE',
        reason: trimmed,
        version: target.version,
      });
      notifySuccess(blocking ? `${name} is blocked` : `${name} is unblocked`);
      onChanged();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => (open || busy ? undefined : onClose())}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{blocking ? `Block ${name}?` : `Unblock ${name}?`}</DialogTitle>
          <DialogDescription>
            {blocking
              ? 'They are signed out everywhere at once and can’t sign in or check out until you unblock them.'
              : 'They can sign in and check out again.'}
          </DialogDescription>
        </DialogHeader>
        {refusal ? (
          <Alert tone="warning" live="assertive" title={describeError(error).title}>
            <p>{refusal}</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={onChanged}>
              Reload customer
            </Button>
          </Alert>
        ) : (
          <FormAlert error={error} />
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="customer-status-reason">Reason</Label>
          <Textarea
            id="customer-status-reason"
            rows={3}
            required
            aria-describedby="customer-status-reason-hint"
            maxLength={REASON_MAX}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            disabled={busy || Boolean(refusal)}
          />
          <p id="customer-status-reason-hint" className="text-xs text-muted-foreground">
            Required: {REASON_MIN} to {REASON_MAX} characters, kept with the change.
          </p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={blocking ? 'destructive' : 'default'}
            onClick={() => void run()}
            loading={busy}
            disabled={!valid || Boolean(refusal)}
          >
            {blocking ? 'Block customer' : 'Unblock customer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
