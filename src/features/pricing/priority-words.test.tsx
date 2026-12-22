import { screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { AuthGate } from '@/lib/auth/guards';
import { account, signInAs } from '@/tests/msw/backend';
import { renderWithProviders } from '@/tests/render';

import { GroupDialog } from './customer-group-dialogs';
import { RateDialog, ZoneDialog } from './delivery-dialogs';
import { DiscountRuleDialog } from './discount-rule-dialogs';
import { PriceListDialog } from './price-list-dialogs';
import { PriceRuleDialog } from './price-rule-dialog';

const close = { onClose: vi.fn(), onSaved: vi.fn() };

/** Read from the backend: rules and discounts sort ascending and all apply; one list, group, zone or rate wins. */
const CASES: [kind: string, ui: ReactElement, words: string][] = [
  [
    'a price rule',
    <PriceRuleDialog key="rule" rule={null} initialProductId={null} {...close} />,
    'Every matching rule applies, the lowest number first.',
  ],
  [
    'an automatic discount',
    <DiscountRuleDialog key="discount" rule={null} {...close} />,
    'Every matching rule applies, the lowest number first; a rule can stop the ones after it.',
  ],
  [
    'a price list',
    <PriceListDialog key="list" list={null} groups={[]} {...close} />,
    'One list prices a product: when several could, the highest number wins.',
  ],
  [
    'a customer group',
    <GroupDialog key="group" group={null} {...close} />,
    'A customer in several groups is priced by one: the highest number wins.',
  ],
  [
    'a delivery zone',
    <ZoneDialog key="zone" zone={null} {...close} />,
    // 55c5aa2: the handoff's words for the zone that serves the uncovered pincodes.
    'The active zone with the highest priority serves every pincode no other zone or range covers. Of equal priorities, the oldest zone does.',
  ],
  [
    'a delivery rate',
    <RateDialog key="rate" rate={null} zoneId="z_1" {...close} />,
    'One rate prices the delivery: when several fit the cart, the lowest number wins.',
  ],
];

describe.each(CASES)('the priority of %s (UX-69)', (_kind, ui, words) => {
  it('says which way its numbers go, in the same words as every other priority', async () => {
    signInAs(account({ role: 'SUPER_ADMIN' }));
    renderWithProviders(<AuthGate>{ui}</AuthGate>);
    expect(await screen.findByLabelText(/^Priority/)).toHaveAccessibleDescription(words);
  });
});
