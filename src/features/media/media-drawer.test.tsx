import { screen, within } from '@testing-library/react';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';

import type { MediaDetailDto } from '@shared/types/media';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { renderWithProviders } from '@/tests/render';

import { MediaDrawer } from './media-drawer';

const asset = (over: Partial<MediaDetailDto>): MediaDetailDto =>
  ({
    id: 'med_1',
    kind: 'IMAGE',
    status: 'READY',
    url: 'http://localhost/media/a.jpg',
    mimeType: 'image/jpeg',
    originalName: 'a.jpg',
    title: null,
    altText: null,
    tags: [],
    folderId: null,
    sizeBytes: 204_800,
    width: 1600,
    height: 1600,
    focalPoint: null,
    processingError: null,
    usageCount: 0,
    usage: [],
    createdAt: '2026-12-01T04:30:00.000Z',
    updatedAt: '2026-12-01T04:30:00.000Z',
    deletedAt: null,
    variants: [],
    ...over,
  }) as MediaDetailDto;

function renderDrawer(detail: MediaDetailDto) {
  server.use(
    http.get(
      `${API}/admin/media/:id`,
      guarded(() => ok(detail)),
    ),
  );
  signInAs(account({ role: 'CATALOG_MANAGER' }));
  return renderWithProviders(
    <AuthGate>
      <MediaDrawer id={detail.id} folders={[]} onClose={() => undefined} />
    </AuthGate>,
  );
}

describe('MediaDrawer', () => {
  it('names the file type and a held file’s status in words, as a warning to act on', async () => {
    renderDrawer(
      asset({ originalName: 'scan.png', mimeType: 'image/png', status: 'QUARANTINED' }),
    );
    const sheet = await screen.findByRole('dialog', { name: 'scan.png' });
    expect(within(sheet).getByText(/^PNG image · 200 KB/)).toBeInTheDocument();
    const held = within(sheet).getByText('Quarantined').closest('[data-slot="alert"]')!;
    expect(held).toHaveTextContent(
      'The virus scan flagged this file, so it is never served. Upload a clean copy.',
    );
    expect(held.className).toMatch(/bg-danger-bg/);
    expect(within(sheet).queryByText(/image\/png|quarantined/)).not.toBeInTheDocument();
  });
});
