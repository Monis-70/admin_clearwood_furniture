'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldOff } from 'lucide-react';

import type { AuthRealm } from '@shared/enums';
import type { SignInThrottleDto, SignInThrottlesClearedDto } from '@shared/types/auth';

import { FormAlert } from '@/components/patterns/form/form-alert';
import { EmptyState, ErrorState, SectionLoader } from '@/components/patterns/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { apiPage, apiRequest, type Page } from '@/lib/api/client';
import { customersRoutes } from '@/lib/api/routes/customers';
import { usersRoutes } from '@/lib/api/routes/users';
import { useCurrentAdmin } from '@/lib/auth/session';
import { formatCount, formatDateTime } from '@/lib/format/datetime';
import { notifySuccess } from '@/lib/notify';
import { usePermissions } from '@/lib/permissions/use-permissions';
import { cachePolicy } from '@/lib/query/policies';

/*
 * A-020 (ADM-45, 77be6e0): an account's sign-in blocks. A failed sign-in never locks an account:
 * each browser or network that keeps failing waits on its own, longer each time. Staff see each
 * one; a SUPER_ADMIN may clear them all (the API checks the role, not a permission).
 */

const listRoute = (realm: AuthRealm) =>
  realm === 'ADMIN' ? usersRoutes.signInThrottles : customersRoutes.signInThrottles;

export const signInBlockKeys = {
  all: ['sign-in-blocks'] as const,
  of: (realm: AuthRealm, id: string) => ['sign-in-blocks', realm, id] as const,
};

export const signInBlocksApi = {
  async list(realm: AuthRealm, id: string, signal?: AbortSignal) {
    const page =
      realm === 'ADMIN'
        ? await apiPage(usersRoutes.signInThrottles, {
            params: { id },
            query: { page: 1, limit: 50 },
            signal,
          })
        : await apiPage(customersRoutes.signInThrottles, {
            params: { id },
            query: { page: 1, limit: 50 },
            signal,
          });
    return page as Page<SignInThrottleDto>;
  },
  async clear(realm: AuthRealm, id: string): Promise<SignInThrottlesClearedDto> {
    const answer =
      realm === 'ADMIN'
        ? await apiRequest(usersRoutes.clearSignInThrottles, { params: { id } })
        : await apiRequest(customersRoutes.clearSignInThrottles, { params: { id } });
    return answer.data as SignInThrottlesClearedDto;
  },
};

/** The words the handoff gives the answer to a clear. */
export const clearedWords = ({ cleared }: SignInThrottlesClearedDto) =>
  `Sign-in blocks cleared: ${cleared}. They can try again now.`;

/** Whether the signed-in admin may clear sign-in blocks: a SUPER_ADMIN only. */
export function useMayClearSignInBlocks(): boolean {
  return useCurrentAdmin().roles.includes('SUPER_ADMIN');
}

/** "Clear sign-in blocks" for one account, with the handoff's words after it. */
export function useClearSignInBlocks(realm: AuthRealm, id: string, onCleared?: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => signInBlocksApi.clear(realm, id),
    onSuccess: (answer) => {
      notifySuccess(clearedWords(answer));
      void queryClient.invalidateQueries({ queryKey: signInBlockKeys.of(realm, id) });
      onCleared?.();
    },
  });
}

/** "Clear sign-in blocks" for one account, for a SUPER_ADMIN only (a Needs attention entry). */
export function ClearSignInBlocksButton({
  realm,
  accountId,
  onCleared,
}: {
  realm: AuthRealm;
  accountId: string;
  onCleared?(): void;
}) {
  const mayClear = useMayClearSignInBlocks();
  const clear = useClearSignInBlocks(realm, accountId, onCleared);
  if (!mayClear) return null;
  return (
    <span className="flex flex-col items-start gap-1">
      <Button size="sm" variant="outline" loading={clear.isPending} onClick={() => clear.mutate()}>
        {clear.isPending ? null : <ShieldOff aria-hidden />}
        Clear sign-in blocks
      </Button>
      <FormAlert error={clear.error} />
    </span>
  );
}

/** One account's sign-in blocks: each browser or network, its failures and until when it waits. */
export function SignInBlocks({ realm, accountId }: { realm: AuthRealm; accountId: string }) {
  const { canCall } = usePermissions();
  const mayRead = canCall(listRoute(realm));
  const mayClear = useMayClearSignInBlocks();
  const blocks = useQuery({
    queryKey: signInBlockKeys.of(realm, accountId),
    queryFn: ({ signal }) => signInBlocksApi.list(realm, accountId, signal),
    enabled: mayRead,
    ...cachePolicy.list,
  });
  const clear = useClearSignInBlocks(realm, accountId);
  if (!mayRead) return null;
  const rows = blocks.data?.items ?? [];
  return (
    <section aria-labelledby={`sign-in-blocks-${accountId}`} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`sign-in-blocks-${accountId}`} className="text-sm font-semibold">
          Sign-in blocks
        </h3>
        {mayClear && rows.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            loading={clear.isPending}
            onClick={() => clear.mutate()}
          >
            {clear.isPending ? null : <ShieldOff aria-hidden />}
            Clear sign-in blocks
          </Button>
        ) : null}
      </div>
      <FormAlert error={clear.error} />
      {blocks.isPending ? (
        <SectionLoader label="Loading sign-in blocks…" />
      ) : blocks.error ? (
        <ErrorState error={blocks.error} onRetry={() => void blocks.refetch()} compact />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No sign-in blocks"
          description="Sign-in blocks are forgotten after 24 hours without a failure."
          compact
        />
      ) : (
        <ul
          aria-label="Sign-in blocks"
          className="flex flex-col divide-y rounded-md border text-sm"
        >
          {rows.map((row) => (
            <li key={row.id} className="flex flex-col gap-0.5 px-3 py-2">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs">{row.client}</span>
                {row.cooldownUntil ? (
                  <Badge tone="warning">Waits until {formatDateTime(row.cooldownUntil)}</Badge>
                ) : (
                  <Badge tone="neutral">Not waiting now</Badge>
                )}
              </span>
              <span className="text-xs text-muted-foreground">
                {formatCount(row.failures, 'failed attempt')}
                {row.lastFailureAt ? ` · last ${formatDateTime(row.lastFailureAt)}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
