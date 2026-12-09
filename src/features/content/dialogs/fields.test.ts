import { describe, expect, it } from 'vitest';

import { contentUrlSchema, linkUrlSchema } from '@shared/schemas/cms';

import { bannerCreateLimits, pageUpdateLimits } from '@/config/limits/cms';

import {
  isClickLink,
  isDeviceLink,
  optionalClickLink as clickLink,
  optionalLink as link,
} from './fields';

// The fields as a form builds them, with the schemas' own limits.
const optionalClickLink = clickLink(bannerCreateLimits.ctaUrl);
const optionalLink = link(pageUpdateLimits.canonicalUrl);

/** Inputs on both sides of every rule the API's link schemas apply. */
const SAMPLES = [
  '/about-us',
  '/sale?ref=nav',
  '//evil.example.com',
  'https://www.clearwoodfurnitures.shop/sofas',
  'https://',
  'http://example.com',
  'javascript:alert(1)',
  'data:text/html,x',
  'tel:+919845011223',
  'tel:080-4567-8901',
  'tel:98450',
  'tel:+9198450112231234567890',
  'tel:-9845011223',
  'tel:+91 98450 11223',
  'mailto:care@example.com',
  'mailto:Care.Team@Example.CO.IN',
  'mailto:care@example.com?bcc=x@y.com',
  'mailto:care@example',
  'mailto:<care@example.com>',
  'mailto:care@exa/mple.com',
  'sms:+919845011223',
];

describe('link fields mirror the API', () => {
  it.each(SAMPLES)('accepts %s exactly when linkUrlSchema does', (sample) => {
    expect(isClickLink(sample)).toBe(linkUrlSchema.safeParse(sample).success);
    expect(optionalClickLink.safeParse(sample).success).toBe(
      linkUrlSchema.safeParse(sample).success,
    );
  });

  it.each(SAMPLES)('keeps %s to the stricter contentUrlSchema where the API does', (sample) => {
    expect(optionalLink.safeParse(sample).success).toBe(contentUrlSchema.safeParse(sample).success);
  });

  it('treats an empty link as not set', () => {
    expect(optionalClickLink.parse('  ')).toBeNull();
  });

  it('knows which links open the phone or mail app', () => {
    expect(isDeviceLink(' tel:+919845011223')).toBe(true);
    expect(isDeviceLink('MAILTO:care@example.com')).toBe(true);
    expect(isDeviceLink('/contact')).toBe(false);
  });
});
