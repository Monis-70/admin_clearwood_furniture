import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useDocumentTitle } from './use-document-title';

function Titled({ title }: { title: string | null }) {
  useDocumentTitle(title);
  return null;
}

describe('useDocumentTitle (UX-83)', () => {
  it('names the record once it is read and puts the page title back when it leaves', () => {
    document.title = 'Collection · ClearWood Admin';
    const view = render(<Titled title={null} />);
    expect(document.title).toBe('Collection · ClearWood Admin');

    view.rerender(<Titled title="Collection Festive edit" />);
    expect(document.title).toBe('Collection Festive edit · ClearWood Admin');

    view.unmount();
    expect(document.title).toBe('Collection · ClearWood Admin');
  });

  it('never undoes the title the next page has already set', () => {
    document.title = 'Order · ClearWood Admin';
    const view = render(<Titled title="Order CW/2026-27/000002" />);
    document.title = 'Customers · ClearWood Admin';
    view.unmount();
    expect(document.title).toBe('Customers · ClearWood Admin');
  });
});
