'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Plus } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';

import { LazyConfirmDialog } from '@/components/patterns/lazy-confirm-dialog';
import { PageHeader } from '@/components/patterns/page-header';
import {
  EmptyState,
  ErrorState,
  PermissionNotice,
  SectionLoader,
} from '@/components/patterns/states';
import { StatusBadge } from '@/components/patterns/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { contentRoutes } from '@/lib/api/routes/content';
import { formatDateTime } from '@/lib/format/datetime';
import { notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

import { contentApi, contentKeys, type AnnouncementRow } from './api';
import { displayOrder, ordinal, showingNow } from './display-order';
import { RowActions } from './row-actions';
import { DEVICE_LABELS, WINDOW_STATE, windowLabel, windowState } from './model';

const AnnouncementDialog = dynamic(
  () => import('./dialogs/announcement-dialog').then((m) => m.AnnouncementDialog),
  { ssr: false },
);

export function AnnouncementsScreen() {
  const { canCall } = usePermissions();
  if (!canCall(contentRoutes.announcements))
    return <PermissionNotice area="announcements" all={['cms.banner.read']} />;
  return <Announcements />;
}

function Announcements() {
  const { canCall } = usePermissions();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<AnnouncementRow | 'new' | null>(null);
  const [removing, setRemoving] = useState<AnnouncementRow | null>(null);
  const rows = useQuery({
    queryKey: contentKeys.announcements(),
    queryFn: ({ signal }) => contentApi.announcements(signal),
    ...cachePolicy.list,
  });
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: contentKeys.announcements() });
  const canEdit = canCall(contentRoutes.updateAnnouncement);
  const canDelete = canCall(contentRoutes.removeAnnouncement);

  return (
    <>
      <PageHeader
        title="Announcements"
        description="Short messages in the bar above the storefront header, e.g. delivery notices or a sale."
        actions={
          canCall(contentRoutes.createAnnouncement) ? (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              New announcement
            </Button>
          ) : null
        }
      />
      {rows.isPending ? (
        <SectionLoader label="Loading announcements…" />
      ) : rows.error ? (
        <ErrorState error={rows.error} onRetry={() => void rows.refetch()} />
      ) : rows.data.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No announcements"
          description="The bar is hidden while there are none."
        />
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            The storefront shows one announcement per device: the live one with the lowest order
            number (the newest wins a tie).
          </p>
          <AnnouncementList
            rows={rows.data}
            onEdit={canEdit ? setEditing : undefined}
            onDelete={canDelete ? setRemoving : undefined}
          />
        </div>
      )}
      {editing ? (
        <AnnouncementDialog
          row={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            refresh();
            setEditing(null);
          }}
        />
      ) : null}
      {removing ? (
        <LazyConfirmDialog
          open
          onOpenChange={(o) => (o ? undefined : setRemoving(null))}
          title="Delete this announcement?"
          description={`"${removing.message}" disappears from the storefront within seconds (at most a few minutes).`}
          confirmLabel="Delete announcement"
          level="destructive"
          onConfirm={async () => {
            await contentApi.removeAnnouncement(removing.id);
            refresh();
            notifySuccess('Announcement deleted');
          }}
        />
      ) : null}
    </>
  );
}

function AnnouncementList({
  rows,
  onEdit,
  onDelete,
}: {
  rows: readonly AnnouncementRow[];
  onEdit?: (row: AnnouncementRow) => void;
  onDelete?: (row: AnnouncementRow) => void;
}) {
  const showing = showingNow(rows);
  return (
    <ul className="flex flex-col divide-y rounded-md border bg-card" aria-label="Announcements">
      {[...rows].sort(displayOrder).map((row, index) => {
        const devices = [
          showing.DESKTOP === row.id ? 'desktop' : null,
          showing.MOBILE === row.id ? 'mobile' : null,
        ].filter(Boolean);
        return (
          <li key={row.id} className="flex items-start gap-3 px-4 py-3">
            <span
              aria-hidden
              className="mt-1 size-4 shrink-0 rounded border"
              style={{ background: row.backgroundHex ?? undefined }}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-medium">{row.message}</span>
              <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <StatusBadge status={windowState(row)} registry={WINDOW_STATE} />
                {devices.length > 0 ? (
                  <Badge tone="info">Showing now: {devices.join(' / ')}</Badge>
                ) : null}
                <span>{windowLabel(row.startsAt, row.endsAt, formatDateTime)}</span>
                <span>{DEVICE_LABELS[row.deviceVisibility] ?? row.deviceVisibility}</span>
                {row.linkUrl ? (
                  <span className="font-mono">
                    {row.linkLabel ? `${row.linkLabel} → ` : ''}
                    {row.linkUrl}
                  </span>
                ) : null}
                {/* UX-59: its place in line, not the raw order number ("Order 0"). */}
                <span>{ordinal(index + 1)} in line</span>
              </span>
            </div>
            <RowActions
              label={row.message}
              onEdit={onEdit ? () => onEdit(row) : undefined}
              onDelete={onDelete ? () => onDelete(row) : undefined}
            />
          </li>
        );
      })}
    </ul>
  );
}
