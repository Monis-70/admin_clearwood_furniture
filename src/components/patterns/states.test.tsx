import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ApiError } from '@/lib/api/errors';
import { renderWithProviders } from '@/tests/render';

import { PermissionNotice } from './permission-notice';
import { DetailErrorState } from './states';

const failure = (status: number, code: string) =>
  new ApiError({
    status,
    code,
    message: 'Server sentence.',
    requestId: 'req-1',
    method: 'GET',
    path: '/admin/orders/{id}',
  });

describe('DetailErrorState', () => {
  it('says a record that is gone no longer exists, as the page heading, with a way back', () => {
    renderWithProviders(
      <DetailErrorState
        error={failure(404, 'NOT_FOUND')}
        notFoundTitle="Order not found"
        backHref="/orders"
        backLabel="Back to orders"
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Order not found' })).toBeVisible();
    expect(
      screen.getByText('This item no longer exists, or the link to it is wrong.'),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to orders' })).toHaveAttribute('href', '/orders');
  });

  it('shows a failed read as the page heading, with a retry and the same way back', () => {
    renderWithProviders(
      <DetailErrorState
        error={failure(503, 'SERVICE_UNAVAILABLE')}
        onRetry={() => undefined}
        notFoundTitle="Order not found"
        backHref="/orders"
        backLabel="Back to orders"
      />,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Service unavailable');
    // 774208c: the 503 sentence.
    expect(
      screen.getByText('The service is briefly unavailable. Try again in a moment.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to orders' })).toHaveAttribute('href', '/orders');
  });
});

describe('PermissionNotice', () => {
  it('is the page heading when it is the whole page, and a section heading inside one', () => {
    const { unmount } = renderWithProviders(
      <PermissionNotice area="the audit log" all={['system.audit.read']} />,
    );
    expect(
      screen.getByRole('heading', { level: 1, name: "You don't have access to the audit log" }),
    ).toBeVisible();
    unmount();

    renderWithProviders(<PermissionNotice area="page history" all={['cms.page.read']} compact />);
    expect(
      screen.getByRole('heading', { level: 2, name: "You don't have access to page history" }),
    ).toBeVisible();
  });
});
