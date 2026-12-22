'use client';

import { useState, type ReactNode } from 'react';

import type { NdrAction } from '@shared/enums';
import { istDateString } from '@shared/time';
import type { NdrRecordDto, ShipmentDto } from '@shared/types/fulfilment';

import {
  FieldRefusal,
  refusedControl,
  useRefusalFocus,
} from '@/components/patterns/form/field-refusal';
import { FormAlert } from '@/components/patterns/form/form-alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import {
  assignAwbLimits,
  ndrActionLimits,
  shipmentCancelLimits,
  shipmentStatusLimits,
} from '@/config/limits/fulfilment';
import { useIdempotencyKey } from '@/lib/api/idempotency';
import { notifySuccess } from '@/lib/notify';
import { splitRefusal } from '@/lib/validation/server-errors';

import { shipmentsApi } from './api';

/** a8942e3, 0a08785: staff words stay with the team; the customer reads the standard sentence. */
const TEAM_ONLY = 'What you write here is for the team. Customers see our standard words.';
import { NDR_ACTION_LABELS, SHIPMENT_STATUS, allowedFrom, shipmentStatusChoices } from './model';

function Frame({
  title,
  description,
  busy,
  onClose,
  children,
  footer,
}: {
  title: string;
  description: ReactNode;
  busy: boolean;
  onClose(): void;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => (open || busy ? undefined : onClose())}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function useAction() {
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, run };
}

/** Record the courier's tracking number for a manual shipment. */
export function AwbDialog({
  shipment,
  onClose,
  onDone,
}: {
  shipment: ShipmentDto;
  onClose(): void;
  onDone(): void;
}) {
  const keyFor = useIdempotencyKey();
  const [awb, setAwb] = useState(shipment.awbNumber ?? '');
  const [courier, setCourier] = useState(shipment.providerCourierName ?? '');
  const { error, busy, run } = useAction();
  const valid = awb.trim().length >= 3 && courier.trim().length >= 2;
  return (
    <Frame
      title={`Tracking number for ${shipment.shipmentNumber}`}
      description="Enter the courier and the tracking (AWB) number they gave. Courier booking is on hold, so it is recorded by hand."
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            disabled={!valid}
            loading={busy}
            onClick={() =>
              void run(async () => {
                const body = { manualAwb: awb.trim(), manualCourierName: courier.trim() };
                await shipmentsApi.assignAwb(shipment.shipmentNumber, body, keyFor(body));
                notifySuccess('Tracking number saved');
                onDone();
              })
            }
          >
            Save tracking number
          </Button>
        </>
      }
    >
      <FormAlert error={error} />
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="awb-courier">Courier</Label>
          <Input
            id="awb-courier"
            value={courier}
            maxLength={assignAwbLimits.manualCourierName}
            onChange={(e) => setCourier(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="awb-number">Tracking (AWB) number</Label>
          <Input
            id="awb-number"
            value={awb}
            maxLength={assignAwbLimits.manualAwb}
            onChange={(e) => setAwb(e.target.value)}
          />
        </div>
      </div>
    </Frame>
  );
}

/** Record where a manual shipment is; the server keeps the order in step (e.g. delivered). */
export function ShipmentStatusDialog({
  shipment,
  onClose,
  onDone,
}: {
  shipment: ShipmentDto;
  onClose(): void;
  onDone(): void;
}) {
  const [status, setStatus] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [visible, setVisible] = useState(true);
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [allowed, setAllowed] = useState<string[] | null>(null);
  const { error, busy, run } = useAction();
  // 267959a (A-090): a 422 on `occurredAt` is a moment ahead of now.
  const refusal = splitRefusal(error, ['occurredAt']);
  const whenRefusal = refusal.fields.occurredAt
    ? 'That is later than now. Enter when it actually happened.'
    : null;
  useRefusalFocus(error, whenRefusal ? 'shipment-when-day' : null);
  return (
    <Frame
      title={`Update ${shipment.shipmentNumber}`}
      description={`Now: ${SHIPMENT_STATUS[shipment.status]?.label ?? shipment.status}. Only the steps the server allows now are offered.`}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            disabled={!status}
            loading={busy}
            onClick={() =>
              void run(async () => {
                try {
                  await shipmentsApi.setStatus(shipment.shipmentNumber, {
                    status,
                    ...(description.trim() ? { description: description.trim() } : {}),
                    ...(location.trim() ? { location: location.trim() } : {}),
                    // L5: a day, or a day and a time, as typed: India wall-clock time, no zone.
                    ...(day ? { occurredAt: time ? `${day}T${time}` : day } : {}),
                    isCustomerVisible: visible,
                  });
                } catch (e) {
                  setAllowed(allowedFrom(e));
                  throw e;
                }
                notifySuccess('Shipment updated');
                onDone();
              })
            }
          >
            Save update
          </Button>
        </>
      }
    >
      <FormAlert
        error={whenRefusal ? refusal.top : error}
        messages={whenRefusal ? refusal.messages : []}
      />
      {allowed ? (
        <p className="text-sm">
          Allowed from here:{' '}
          {allowed.length
            ? allowed.map((s) => SHIPMENT_STATUS[s]?.label ?? s).join(', ')
            : 'nothing'}
          .
        </p>
      ) : null}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="shipment-status">New status</Label>
          <NativeSelect
            id="shipment-status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">Choose…</option>
            {/* L6: only the statuses the API allows now (CHANGE_STATUS's toStatuses). */}
            {shipmentStatusChoices(shipment).map((value) => (
              <option key={value} value={value}>
                {SHIPMENT_STATUS[value]?.label ?? value}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="shipment-description">What happened (optional)</Label>
          <Textarea
            id="shipment-description"
            rows={2}
            maxLength={shipmentStatusLimits.description}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            aria-describedby="shipment-team"
          />
          <p id="shipment-team" className="text-xs text-muted-foreground">
            {TEAM_ONLY}
          </p>
        </div>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium">When did this happen? (India time)</legend>
          <div className="flex flex-wrap gap-2">
            <Input
              id="shipment-when-day"
              type="date"
              aria-label="Day"
              max={istDateString(new Date())}
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className="w-44"
              {...refusedControl('shipment-when-refusal', whenRefusal, 'shipment-when-help')}
            />
            <Input
              id="shipment-when-time"
              type="time"
              aria-label="Time (optional)"
              value={time}
              disabled={!day}
              onChange={(e) => setTime(e.target.value)}
              className="w-32"
            />
          </div>
          <p id="shipment-when-help" className="text-xs text-muted-foreground">
            Leave it empty if it happened just now.
          </p>
          <FieldRefusal id="shipment-when-refusal" message={whenRefusal} />
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="shipment-location">Where (optional)</Label>
          <Input
            id="shipment-location"
            maxLength={shipmentStatusLimits.location}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={visible}
            onChange={(e) => setVisible(e.target.checked)}
          />
          Show this update to the customer
        </label>
      </div>
    </Frame>
  );
}

export function CancelShipmentDialog({
  shipment,
  onClose,
  onDone,
}: {
  shipment: ShipmentDto;
  onClose(): void;
  onDone(): void;
}) {
  const [reason, setReason] = useState('');
  const [force, setForce] = useState(false);
  const { error, busy, run } = useAction();
  return (
    <Frame
      title={`Cancel ${shipment.shipmentNumber}?`}
      description="Its items go back to “still to ship” on the order. After pickup, cancelling only records a request."
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Keep the shipment
          </Button>
          <Button
            variant="destructive"
            disabled={reason.trim().length < 3}
            loading={busy}
            onClick={() =>
              void run(async () => {
                const answer = await shipmentsApi.cancel(shipment.shipmentNumber, {
                  reason: reason.trim(),
                  force,
                });
                // 8cc3cc2: a collected parcel's cancel is a request to the courier.
                notifySuccess(
                  answer.status === 'CANCELLATION_REQUESTED'
                    ? 'Cancellation requested from the courier. The parcel stays with them until they confirm it.'
                    : 'Shipment cancelled',
                );
                onDone();
              })
            }
          >
            Cancel shipment
          </Button>
        </>
      }
    >
      <FormAlert error={error} />
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="cancel-shipment-reason">Reason</Label>
          <Textarea
            id="cancel-shipment-reason"
            rows={2}
            maxLength={shipmentCancelLimits.reason}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-describedby="cancel-shipment-team"
          />
          <p id="cancel-shipment-team" className="text-xs text-muted-foreground">
            {TEAM_ONLY}
          </p>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-primary"
            checked={force}
            onChange={(e) => setForce(e.target.checked)}
          />
          <span>
            Cancel here even if the courier does not confirm
            <span className="block text-xs text-muted-foreground">
              Only when you have arranged it with the courier yourself.
            </span>
          </span>
        </label>
      </div>
    </Frame>
  );
}

const NDR_ACTIONS: Record<NdrAction, { label: string; note: string }> = {
  CONTACT_BUYER: {
    label: NDR_ACTION_LABELS.CONTACT_BUYER,
    note: 'Records that the team will call the customer.',
  },
  FAKE_ATTEMPT: {
    label: NDR_ACTION_LABELS.FAKE_ATTEMPT,
    note: 'The courier claimed an attempt that did not happen.',
  },
  REATTEMPT: {
    label: NDR_ACTION_LABELS.REATTEMPT,
    note: 'Needs the courier integration for courier-booked shipments.',
  },
  RETURN: {
    label: NDR_ACTION_LABELS.RETURN,
    note: 'Needs the courier integration for courier-booked shipments.',
  },
};

export function NdrActionDialog({
  ndr,
  onClose,
  onDone,
}: {
  ndr: NdrRecordDto;
  onClose(): void;
  onDone(): void;
}) {
  // A-210: only the decisions the record lists; none means it no longer waits for one.
  const offered = Object.entries(NDR_ACTIONS).filter(([value]) =>
    ndr.allowedActions?.some((entry) => entry.action === value),
  );
  const [action, setAction] = useState(offered[0]?.[0] ?? '');
  const [note, setNote] = useState('');
  const [date, setDate] = useState('');
  const { error, busy, run } = useAction();
  const refusal = splitRefusal(error, ['reattemptDate']);
  // dd2149b: a refused day says what to pick.
  const dateRefusal = refusal.fields.reattemptDate
    ? 'Pick the day the courier should try again.'
    : null;
  useRefusalFocus(error, dateRefusal ? 'ndr-date' : null);
  return (
    <Frame
      title={`Delivery problem on ${ndr.shipmentNumber}`}
      description={`${ndr.reason} (attempt ${ndr.attemptCount}).`}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={!action}
            onClick={() =>
              void run(async () => {
                await shipmentsApi.ndrAction(ndr.id, {
                  action,
                  ...(note.trim() ? { note: note.trim() } : {}),
                  // c6becc1 (L5): the picked day as YYYY-MM-DD, read in India time.
                  ...(action === 'REATTEMPT' && date ? { reattemptDate: date } : {}),
                });
                notifySuccess('Action recorded');
                onDone();
              })
            }
          >
            Record action
          </Button>
        </>
      }
    >
      <FormAlert
        error={dateRefusal ? refusal.top : error}
        messages={dateRefusal ? refusal.messages : []}
      />
      {offered.length === 0 ? (
        <p className="text-sm">
          This parcel is no longer waiting for a decision: it is out for delivery again or on its
          way back.
        </p>
      ) : null}
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">What to do</legend>
        {offered.map(([value, def]) => (
          <label key={value} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="ndr-action"
              className="mt-0.5 size-4 accent-primary"
              checked={action === value}
              onChange={() => setAction(value)}
            />
            <span>
              {def.label}
              <span className="block text-xs text-muted-foreground">{def.note}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {action === 'REATTEMPT' ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="ndr-date">Try again on</Label>
          <Input
            id="ndr-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-48"
            {...refusedControl('ndr-date-refusal', dateRefusal)}
          />
          <FieldRefusal id="ndr-date-refusal" message={dateRefusal} />
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="ndr-note">Note (optional)</Label>
        <Textarea
          id="ndr-note"
          rows={2}
          maxLength={ndrActionLimits.note}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          aria-describedby="ndr-note-team"
        />
        <p id="ndr-note-team" className="text-xs text-muted-foreground">
          {TEAM_ONLY}
        </p>
      </div>
    </Frame>
  );
}
