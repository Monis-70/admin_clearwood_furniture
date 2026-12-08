'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Banknote } from 'lucide-react';
import { useState } from 'react';

import type { AdminOrderDetailDto } from '@shared/types/order';

import { FormAlert } from '@/components/patterns/form/form-alert';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useIdempotencyKey } from '@/lib/api/idempotency';
import { notifySuccess } from '@/lib/notify';

import { formatRupees } from '../catalog/model';

import { orderKeys, ordersApi } from './api';
import { Frame } from './dialog-frame';

/**
 * "Record cash collected" (ADM-13, A-038): the crew or courier brought the cash. The amount is the
 * order's amount due, shown for confirmation and sent with the request, so the server refuses it
 * if the due changed meanwhile. One Idempotency-Key per attempt: a retry of the same input reuses
 * it, so the cash is recorded once.
 */
export function CodCollectedDialog({
  order,
  onClose,
}: {
  order: AdminOrderDetailDto;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const keyFor = useIdempotencyKey();
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [typed, setTyped] = useState('');
  const due = order.order.duePaise;
  const record = useMutation({
    mutationFn: () => {
      const body = {
        amountPaise: due,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      };
      return ordersApi.codCollected(order.id, body, keyFor({ cod: order.id, ...body }));
    },
    onSuccess: (done) => {
      notifySuccess(`${formatRupees(done.amountPaise)} in cash recorded for ${done.orderNumber}`);
      void queryClient.invalidateQueries({ queryKey: orderKeys.all });
      onClose();
    },
  });
  const busy = record.isPending;
  return (
    <Frame
      title={`Record cash collected for ${order.orderNumber}`}
      description="The crew or courier handed over this order's cash. Recording it marks the order as paid; it changes no status or stock, and it cannot be undone here."
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Not now
          </Button>
          <Button
            onClick={() => record.mutate()}
            loading={busy}
            disabled={typed.trim() !== order.orderNumber}
          >
            <Banknote aria-hidden />
            Record {formatRupees(due)} collected
          </Button>
        </>
      }
    >
      <FormAlert error={record.error} />
      <div className="flex flex-col gap-3">
        <p className="flex flex-col rounded-md border px-4 py-3">
          <span className="text-sm text-muted-foreground">Amount due, to be recorded</span>
          <span className="tabular text-2xl font-semibold">{formatRupees(due)}</span>
        </p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cod-reference">Reference (optional)</Label>
          <Input
            id="cod-reference"
            maxLength={64}
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            aria-describedby="cod-reference-help"
            autoComplete="off"
          />
          <p id="cod-reference-help" className="text-xs text-muted-foreground">
            Collection run, receipt or deposit slip number.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cod-note">Note (optional)</Label>
          <Textarea
            id="cod-note"
            rows={2}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cod-confirm">Type {order.orderNumber} to confirm</Label>
          <Input
            id="cod-confirm"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
          />
        </div>
      </div>
    </Frame>
  );
}
