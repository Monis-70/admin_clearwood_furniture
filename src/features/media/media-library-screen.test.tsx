import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http } from 'msw';
import { File as NodeFile } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MediaAssetDto } from '@shared/types/media';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, callsTo, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { expectNoA11yViolations, renderWithProviders } from '@/tests/render';

import { MediaLibraryScreen } from './media-library-screen';

const uploaded: string[] = [];

function serve() {
  server.use(
    http.get(
      `${API}/admin/media`,
      guarded(() => ok([], 200, { page: 1, limit: 48, total: 0, totalPages: 0, hasNext: false })),
    ),
    http.get(
      `${API}/admin/media/config`,
      guarded(() =>
        ok({
          maxUploadSizeMb: 15,
          maxUploadFiles: 20,
          maxImageDimension: 4000,
          minProductImageDimension: 1024,
          allowedImageMime: ['image/png'],
          allowedVideoMime: [],
          allowedDocMime: ['application/pdf'],
          renditions: [],
          avifEnabled: false,
          driver: 'local',
          presignSupported: false,
        }),
      ),
    ),
    http.get(
      `${API}/admin/media-folders`,
      guarded(() => ok([])),
    ),
    http.post(
      `${API}/admin/media/upload`,
      guarded(
        async (_account, request) => {
          const file = (await request.formData()).get('files') as File;
          uploaded.push(file.name);
          return ok(
            {
              uploaded: [{ media: { id: `med_${file.name}`, variants: [] }, deduplicated: false }],
            },
            201,
          );
        },
        { csrf: true },
      ),
    ),
  );
}

beforeEach(async () => {
  uploaded.length = 0;
  const NodeFormData = (await new Response(new URLSearchParams('a=1')).formData())
    .constructor as typeof FormData;
  vi.stubGlobal('FormData', NodeFormData);
  vi.stubGlobal('File', NodeFile);
  serve();
});
afterEach(() => vi.unstubAllGlobals());

describe('Media library uploads', () => {
  it('uploads files dropped on the page, one request each, and refreshes the library', async () => {
    signInAs(account({ role: 'CATALOG_MANAGER' }));
    const { container } = renderWithProviders(
      <AuthGate>
        <MediaLibraryScreen />
      </AuthGate>,
    );
    const zone = (await screen.findByText(/Drag files here, or/)).closest('div')!;
    // 0272fea: PDFs are accepted here, so the staff sentence says how they are kept.
    expect(
      await within(zone).findByText(
        'PDFs and videos now upload. They are stored as they are, without thumbnails or sizes.',
      ),
    ).toBeInTheDocument();
    const files = [
      new NodeFile([new Uint8Array(32)], 'banner.png', { type: 'image/png' }),
      new NodeFile([new Uint8Array(32)], 'care-guide.pdf', { type: 'application/pdf' }),
    ] as unknown as File[];
    const listCallsBefore = callsTo('/api/v1/admin/media', 'GET').length;

    fireEvent.dragEnter(zone, { dataTransfer: { types: ['Files'], files } });
    fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files } });

    const uploads = await screen.findByRole('region', { name: 'Uploads' });
    expect(await within(uploads).findByText('2 uploaded successfully')).toBeInTheDocument();
    expect(uploaded.sort()).toEqual(['banner.png', 'care-guide.pdf']);
    await waitFor(() =>
      expect(callsTo('/api/v1/admin/media', 'GET').length).toBeGreaterThan(listCallsBefore),
    );
    await expectNoA11yViolations(container);
  });

  it('gives a role without media access no upload area and sends no media request', async () => {
    signInAs(account({ role: 'ORDER_MANAGER' }));
    renderWithProviders(
      <AuthGate>
        <MediaLibraryScreen />
      </AuthGate>,
    );
    expect(await screen.findByText(/media library/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Upload files')).toBeNull();
    expect(screen.queryByText(/Drag files here/)).toBeNull();
    expect(callsTo('/api/v1/admin/media', 'GET')).toHaveLength(0);
    expect(callsTo('/api/v1/admin/media/config', 'GET')).toHaveLength(0);
  });
});

describe('Media library tiles', () => {
  const tile = (over: Partial<MediaAssetDto>): MediaAssetDto =>
    ({
      id: 'med_1',
      kind: 'IMAGE',
      status: 'READY',
      url: 'http://localhost/media/a.jpg',
      mimeType: 'image/jpeg',
      originalName: 'a.jpg',
      title: null,
      altText: null,
      sizeBytes: 204_800,
      width: 1600,
      height: 1600,
      usageCount: 0,
      deletedAt: null,
      variants: [],
      ...over,
    }) as MediaAssetDto;

  it('names statuses and file types in words, and asks for alt text only on a ready image', async () => {
    server.use(
      http.get(
        `${API}/admin/media`,
        guarded(() =>
          ok(
            [
              tile({ id: 'med_up', originalName: 'sofa-front.jpg', status: 'UPLOADING' }),
              tile({ id: 'med_q', originalName: 'scan.png', status: 'QUARANTINED' }),
              tile({
                id: 'med_pdf',
                kind: 'DOCUMENT',
                originalName: 'care-guide.pdf',
                mimeType: 'application/pdf',
              }),
            ],
            200,
            { page: 1, limit: 48, total: 3, totalPages: 1, hasNext: false },
          ),
        ),
      ),
    );
    signInAs(account({ role: 'CATALOG_MANAGER' }));
    renderWithProviders(
      <AuthGate>
        <MediaLibraryScreen />
      </AuthGate>,
    );

    const uploading = (await screen.findByText('sofa-front.jpg')).closest('li')!;
    expect(within(uploading).getByText('Uploading')).toBeInTheDocument();
    expect(within(uploading).queryByText('No alt text')).not.toBeInTheDocument();
    const quarantined = screen.getByText('scan.png').closest('li')!;
    expect(within(quarantined).getAllByText('Quarantined').length).toBeGreaterThan(0);
    const pdf = screen.getByText('care-guide.pdf').closest('li')!;
    expect(within(pdf).getByText('PDF document')).toBeInTheDocument();
    // 0272fea: a file icon, never a broken preview.
    expect(pdf.querySelector('img')).toBeNull();
    for (const code of ['UPLOADING', 'QUARANTINED', 'application/pdf']) {
      expect(screen.queryByText(code)).not.toBeInTheDocument();
    }
  });

  it('pages like every list: the same pagination, from the API meta (UX-79)', async () => {
    const pages: string[] = [];
    server.use(
      http.get(
        `${API}/admin/media`,
        guarded((_a, request) => {
          pages.push(new URL(request.url).searchParams.get('page') ?? '');
          return ok([tile({ id: 'med_1', originalName: 'sofa.jpg' })], 200, {
            page: 1,
            limit: 48,
            total: 60,
            totalPages: 2,
            hasNext: true,
          });
        }),
      ),
    );
    signInAs(account({ role: 'CATALOG_MANAGER' }));
    renderWithProviders(
      <AuthGate>
        <MediaLibraryScreen />
      </AuthGate>,
    );

    const nav = await screen.findByRole('navigation', { name: 'Pagination' });
    expect(within(nav).getByText('Showing 1–48 of 60')).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(pages).toContain('2'));
  });
});
