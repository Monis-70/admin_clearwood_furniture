import { screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import type { AuditLogDto } from '@shared/types/auth';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, errorBody, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { navigation } from '@/tests/navigation';
import { renderWithProviders } from '@/tests/render';

import { AuditLogScreen } from './audit-log-screen';

const entry: AuditLogDto = {
  id: 'aud_1',
  actorType: 'ADMIN_USER',
  actorId: 'adm_1',
  actorName: 'Priya Sharma',
  actorEmail: 'priya@clearwood.test',
  realm: 'ADMIN',
  action: 'LOGIN_FAILED',
  entity: 'Admin',
  entityId: 'adm_1',
  entityLabel: null,
  severity: 'WARNING',
  requestId: null,
  ip: null,
  userAgent: null,
  meta: null,
  changes: null,
  createdAt: '2026-11-20T09:15:00.000Z',
};

describe('AuditLogScreen', () => {
  it('shows when each entry happened as a date and time, "how long ago" only beside it', async () => {
    server.use(
      http.get(
        `${API}/admin/audit-logs`,
        guarded(() =>
          ok([entry], 200, {
            page: 1,
            limit: 25,
            total: 1,
            totalPages: 1,
            hasNext: false,
            hasPrev: false,
          }),
        ),
      ),
    );
    signInAs(account({ role: 'SUPER_ADMIN' }));
    navigation.reset('/system/audit-log');
    renderWithProviders(
      <AuthGate>
        <AuditLogScreen />
      </AuthGate>,
    );

    const table = await screen.findByRole('table');
    const when = within(table).getByText('20 Nov 2026, 14:45 IST');
    expect(when).toBeVisible();
    expect(when.closest('time')).toHaveAttribute('dateTime', entry.createdAt);
  });

  it('sends a day range as the days picked: `to=2026-12-31` keeps all of 31 December in India', async () => {
    const asked: URLSearchParams[] = [];
    server.use(
      http.get(
        `${API}/admin/audit-logs`,
        guarded((_account, request) => {
          asked.push(new URL(request.url).searchParams);
          return ok([], 200, {
            page: 1,
            limit: 25,
            total: 0,
            totalPages: 0,
            hasNext: false,
            hasPrev: false,
          });
        }),
      ),
    );
    signInAs(account({ role: 'SUPER_ADMIN' }));
    navigation.reset('/system/audit-log', 'from=2026-12-01&to=2026-12-31');
    renderWithProviders(
      <AuthGate>
        <AuditLogScreen />
      </AuthGate>,
    );

    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    expect(asked.at(-1)!.get('from')).toBe('2026-12-01');
    expect(asked.at(-1)!.get('to')).toBe('2026-12-31');
  });

  it('says a day that does not exist in words', async () => {
    server.use(
      http.get(
        `${API}/admin/audit-logs`,
        guarded(() =>
          errorBody(422, 'VALIDATION_ERROR', 'Request validation failed', [
            { location: 'query', path: 'to', code: 'invalid_date', message: 'Invalid date' },
          ]),
        ),
      ),
    );
    signInAs(account({ role: 'SUPER_ADMIN' }));
    navigation.reset('/system/audit-log', 'to=2027-02-30');
    renderWithProviders(
      <AuthGate>
        <AuditLogScreen />
      </AuthGate>,
    );

    expect(await screen.findByText('Pick a date that exists.')).toBeInTheDocument();
  });
});
