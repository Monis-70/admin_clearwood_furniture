'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { KeyValueList } from '@/components/patterns/key-value-list';
import { EntityHistory } from '@/features/audit/entity-history';
import { ErrorState, SectionLoader } from '@/components/patterns/states';
import { StatusBadge } from '@/components/patterns/status-badge';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { formatDateTime, formatNumber } from '@/lib/format/datetime';
import { useRecentItems } from '@/lib/local-history';
import { cachePolicy } from '@/lib/query/policies';

import { formatRupees } from '../catalog/model';

import { enquiriesApi, enquiryKeys } from './api';
import { assigneeName, useAssignees } from './assignees';
import { EnquiryActions } from './enquiry-actions';
import { ENQUIRY_STATUS, answerText, formLabel, inWords, sourceLabel } from './model';

function EnquiryDetail({ id }: { id: string }) {
  const assignees = useAssignees();
  const enquiry = useQuery({
    queryKey: enquiryKeys.detail(id),
    queryFn: ({ signal }) => enquiriesApi.get(id, signal),
    ...cachePolicy.detail,
  });
  const { record } = useRecentItems();
  const recorded = useRef<string | null>(null);
  useEffect(() => {
    if (!enquiry.data || recorded.current === enquiry.data.id) return;
    recorded.current = enquiry.data.id;
    // No customer name here: this label is kept in browser storage.
    record({
      key: `enquiry:${enquiry.data.id}`,
      kind: 'Enquiry',
      label: `${formLabel(enquiry.data.formKey)} enquiry, ${formatDateTime(enquiry.data.createdAt)}`,
      href: `/enquiries?id=${encodeURIComponent(enquiry.data.id)}`,
    });
  }, [enquiry.data, record]);

  if (enquiry.isPending || enquiry.error) {
    return (
      <div className="p-4">
        <SheetTitle className="sr-only">Enquiry</SheetTitle>
        <SheetDescription className="sr-only">Details of one enquiry</SheetDescription>
        {enquiry.isPending ? (
          <SectionLoader label="Loading enquiry…" />
        ) : (
          <ErrorState error={enquiry.error} onRetry={() => void enquiry.refetch()} compact />
        )}
      </div>
    );
  }
  const e = enquiry.data;
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className="flex flex-wrap items-center gap-2">
          {e.name}
          <StatusBadge status={e.status} registry={ENQUIRY_STATUS} />
        </SheetTitle>
        <SheetDescription>
          {formLabel(e.formKey)} · received {formatDateTime(e.createdAt)}
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-4 p-4">
        <KeyValueList
          items={[
            {
              label: 'Email',
              value: e.email ? (
                <a className="text-primary hover:underline" href={`mailto:${e.email}`}>
                  {e.email}
                </a>
              ) : (
                '—'
              ),
            },
            {
              label: 'Phone',
              value: e.phone ? (
                <a
                  className="text-primary hover:underline"
                  href={`tel:${e.phone.replace(/\s/g, '')}`}
                >
                  {e.phone}
                </a>
              ) : (
                '—'
              ),
            },
            { label: 'City', value: [e.city, e.pincode].filter(Boolean).join(' · ') || '—' },
            { label: 'Company', value: e.companyName ?? '—' },
            { label: 'About', value: e.productName ?? e.categoryName ?? '—' },
            { label: 'Quantity', value: formatNumber(e.quantity) },
            { label: 'Budget', value: e.budgetPaise === null ? '—' : formatRupees(e.budgetPaise) },
            { label: 'Assigned', value: assigneeName(e.assignedToId, assignees.data) },
            { label: 'Source', value: sourceLabel(e.source) },
          ]}
        />
        <div className="flex flex-col gap-1.5">
          <h3 className="text-sm font-semibold">Message</h3>
          <p className="rounded-md bg-muted/50 p-3 text-sm whitespace-pre-wrap">
            {e.message ?? 'No message.'}
          </p>
        </div>
        {Object.keys(e.details).length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <h3 className="text-sm font-semibold">Form answers</h3>
            <KeyValueList
              items={Object.entries(e.details).map(([key, value]) => ({
                label: inWords(key),
                value: answerText(value),
              }))}
            />
          </div>
        ) : null}
        {e.adminNote ? (
          <div className="flex flex-col gap-1.5">
            <h3 className="text-sm font-semibold">Internal note</h3>
            <p className="text-sm whitespace-pre-wrap">{e.adminNote}</p>
          </div>
        ) : null}
        <EnquiryActions enquiry={e} />
        <details>
          <summary className="cursor-pointer text-sm font-semibold">Change history</summary>
          <div className="mt-2">
            <EntityHistory entity="Enquiry" entityId={e.id} />
          </div>
        </details>
        <p className="text-xs text-muted-foreground">
          An enquiry is never an order: prices, quotes and any order are handled outside it. The API
          keeps status, assignment and one internal note; it has no quote or conversation history.
        </p>
      </div>
    </>
  );
}

export function EnquiryDetailSheet({ id, onClose }: { id: string; onClose(): void }) {
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto sm:max-w-xl">
        <EnquiryDetail id={id} />
      </SheetContent>
    </Sheet>
  );
}
