import { errorDetail, errorDetailText, type ErrorRule } from '@/lib/api/error-messages';

/**
 * The pricing refusals of backend Parts D and F (2ce36e3, 4d3c12b, de9401d, 559eabe; B0, ADM-04),
 * in the handoff's words. The promotions and rules API modules register them.
 */
export const PRICING_ERRORS: Readonly<Record<string, ErrorRule>> = {
  GROUP_IS_DEFAULT: {
    title: 'Default customer group',
    message:
      'This is the default group: customers in no group are priced as it. Make another group the default first.',
    fromDetails: (error) => {
      const name = errorDetailText(error, 'name');
      return name
        ? `${name} is the default group: customers in no group are priced as it. Make another group the default first.`
        : null;
    },
    action: 'fix-input',
    tone: 'warning',
  },
  COUPON_CODES_EXHAUSTED: {
    title: 'Prefix used up',
    message:
      'Too many codes with this prefix are already taken, so none were created. Choose a different prefix and generate again.',
    action: 'fix-input',
    tone: 'warning',
  },
  DISCOUNT_RULE_UNSUPPORTED: {
    title: 'Not for single items',
    useServerMessage: true,
    fromDetails: (error) =>
      errorDetail(error, 'action') === 'FREE_SHIPPING'
        ? 'Free delivery is for the whole order: choose “the whole cart”, or remove the free delivery.'
        : null,
    action: 'fix-input',
    tone: 'warning',
  },
  TAX_CLASS_UNKNOWN: {
    title: 'Unknown tax class',
    useServerMessage: true,
    action: 'fix-input',
  },
};
