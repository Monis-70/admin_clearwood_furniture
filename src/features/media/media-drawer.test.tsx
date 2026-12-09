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
    renderDrawer(asset({ originalName: 'scan.png', mimeType: 'image/png', status: 'QUARANTINED' }));
    const sheet = await screen.findByRole('dialog', { name: 'scan.png' });
    expect(within(sheet).getByText(/^PNG image · 200 KB/)).toBeInTheDocument();
    const held = within(sheet).getByText('Quarantined').closest('[data-slot="alert"]')!;
    expect(held).toHaveTextContent(
      'The virus scan flagged this file, so it is never served. Upload a clean copy.',
    );
    expect(held.className).toMatch(/bg-danger-bg/);
    expect(within(sheet).queryByText(/image\/png|quarantined/)).not.toBeInTheDocument();
  });

  it('offers a document no alt text and no sizes to regenerate; an image keeps both', async () => {
    const { unmount } = renderDrawer(
      asset({
        id: 'med_pdf',
        kind: 'DOCUMENT',
        originalName: 'care-guide.pdf',
        mimeType: 'application/pdf',
        width: null,
        height: null,
      }),
    );
    const pdf = await screen.findByRole('dialog', { name: 'care-guide.pdf' });
    expect(within(pdf).getByLabelText('Title')).toBeInTheDocument();
    expect(within(pdf).queryByLabelText(/Alt text/)).not.toBeInTheDocument();
    expect(within(pdf).queryByRole('button', { name: 'Regenerate sizes' })).not.toBeInTheDocument();
    expect(within(pdf).getByRole('button', { name: 'Replace file…' })).toBeInTheDocument();
    // 0272fea: its icon and the staff sentence, never a broken preview.
    expect(pdf.querySelector('img')).toBeNull();
    expect(within(pdf).getAllByText('PDF document').length).toBeGreaterThan(0);
    expect(
      within(pdf).getByText(
        'PDFs and videos now upload. They are stored as they are, without thumbnails or sizes.',
      ),
    ).toBeVisible();
    expect(within(pdf).getByRole('link', { name: 'Open the file' })).toHaveAttribute(
      'target',
      '_blank',
    );
    unmount();

    renderDrawer(asset({ id: 'med_img', originalName: 'sofa.jpg' }));
    const image = await screen.findByRole('dialog', { name: 'sofa.jpg' });
    expect(within(image).getByLabelText(/Alt text/)).toBeInTheDocument();
    expect(within(image).getByRole('button', { name: 'Regenerate sizes' })).toBeInTheDocument();
  });

  it('says where a file is used once, never "Used in 0 places" beside "Nothing uses this file" (UX-79)', async () => {
    const { unmount } = renderDrawer(asset({ id: 'med_unused', originalName: 'unused.jpg' }));
    const unused = await screen.findByRole('dialog', { name: 'unused.jpg' });
    expect(within(unused).getByRole('heading', { name: 'Where it is used' })).toBeInTheDocument();
    expect(within(unused).getByText('Nothing uses this file.')).toBeInTheDocument();
    expect(within(unused).queryByText(/Used in 0/)).toBeNull();
    unmount();

    renderDrawer(
      asset({
        id: 'med_used',
        originalName: 'used.jpg',
        usageCount: 1,
        usage: [{ id: 'u1', usageType: 'PRODUCT', entityId: 'prd_1', field: 'GALLERY' }],
      } as Partial<MediaDetailDto>),
    );
    const used = await screen.findByRole('dialog', { name: 'used.jpg' });
    expect(within(used).getByRole('heading', { name: 'Used in 1 place' })).toBeInTheDocument();
  });
});
