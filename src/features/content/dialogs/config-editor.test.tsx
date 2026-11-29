import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { AuthGate } from '@/lib/auth/guards';
import { API, account, guarded, ok, signInAs } from '@/tests/msw/backend';
import { server } from '@/tests/msw/server';
import { renderWithProviders } from '@/tests/render';

import { ConfigEditor } from './config-editor';

const schema = z.object({ mediaId: z.string().max(40).optional(), headline: z.string().max(80) });

function Harness() {
  const [value, setValue] = useState<Record<string, unknown>>({
    mediaId: 'med_hero',
    headline: 'Monsoon sale',
  });
  return (
    <>
      <ConfigEditor schema={schema} value={value} onChange={setValue} />
      <output aria-label="Config">{JSON.stringify(value)}</output>
    </>
  );
}

describe('ConfigEditor image fields', () => {
  it('shows the chosen image and its description instead of the media id', async () => {
    server.use(
      http.get(
        `${API}/admin/media/:id`,
        guarded(() =>
          ok({
            id: 'med_hero',
            url: 'http://localhost/media/hero.jpg',
            variants: [],
            originalName: 'hero.jpg',
            title: 'Monsoon hero',
            altText: 'A teak sofa by a rainy window',
            width: 2400,
            height: 800,
            mimeType: 'image/jpeg',
            usage: [],
          }),
        ),
      ),
    );
    signInAs(account({ role: 'CONTENT_MANAGER' }));
    const { container } = renderWithProviders(
      <AuthGate>
        <Harness />
      </AuthGate>,
    );

    const field = await screen.findByRole('group', { name: 'Image' });
    expect(await within(field).findByText(/Monsoon hero · 2400 × 800/)).toBeInTheDocument();
    expect(container.querySelector('img')).toHaveAttribute(
      'src',
      'http://localhost/media/hero.jpg',
    );
    expect(within(field).queryByText('med_hero')).toBeNull();
    expect(within(field).getByLabelText('Image description (alt text)')).toHaveValue(
      'A teak sofa by a rainy window',
    );

    await userEvent.click(within(field).getByRole('button', { name: 'Remove image' }));
    expect(screen.getByLabelText('Config')).toHaveTextContent('{"headline":"Monsoon sale"}');
  });
});
