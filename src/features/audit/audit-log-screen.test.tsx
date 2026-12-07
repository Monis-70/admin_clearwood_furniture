import { screen, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import type { AuditLogDto } from '@shared/types/auth';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, guarded, ok, signInAs } from '@/tests/msw/backend';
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
});
