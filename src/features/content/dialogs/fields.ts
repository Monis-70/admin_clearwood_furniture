import { z } from 'zod';

/* Form field rules shared by the CMS dialogs (kept apart so list screens don't load zod). */

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const slugField = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'URL slug is required')
  .max(140)
  .regex(SLUG, 'Use lowercase words joined by single dashes, e.g. summer-sale');

/** The API's contentUrlSchema: a relative path (never `//host`), or an https:// address. */
const isContentUrl = (v: string) =>
  (v.startsWith('/') && !v.startsWith('//')) || /^https:\/\/[^\s/]+/i.test(v);

/** The shared rule: a relative path, or an https:// address. '' means not set. */
export const optionalLink = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || isContentUrl(v), 'Use a path starting with / or an https:// address')
  .transform((v) => (v === '' ? null : v));

// Copies of the API's linkUrlSchema patterns (fields.test.ts checks them against the contract).
const TEL_LINK = /^tel:\+?[0-9][0-9-]{5,19}$/;
const MAILTO_LINK = /^mailto:[^\s@?<>"'/\\]+@[^\s@?<>"'/\\]+\.[a-z]{2,}$/i;

/** The API's linkUrlSchema: a content URL, or a tel:/mailto: link the shopper's device opens. */
export const isClickLink = (v: string) =>
  isContentUrl(v) || TEL_LINK.test(v) || MAILTO_LINK.test(v);

/** Phone and email links open the dialler or mail app, never a browser tab. */
export const isDeviceLink = (v: string) => /^(tel|mailto):/i.test(v.trim());

export const CLICK_LINK_HELP =
  'A page on this site (/about-us), an https:// address, tel:+919845011223 or mailto:care@example.com';
export const CLICK_LINK_PROBLEM =
  'Use /path, an https:// address, tel:+91… or mailto:name@example.com';

/** Navigation item `url`, banner `ctaUrl`, announcement `linkUrl`. '' means not set. */
export const optionalClickLink = z
  .string()
  .trim()
  .max(500)
  .refine((v) => v === '' || isClickLink(v), CLICK_LINK_PROBLEM)
  .transform((v) => (v === '' ? null : v));

export const optionalHex = z
  .string()
  .trim()
  .refine((v) => v === '' || /^#[0-9a-fA-F]{6}$/.test(v), 'Use a colour like #1f2937')
  .transform((v) => (v === '' ? null : v));

export const optionalMediaId = z
  .string()
  .trim()
  .max(40)
  .transform((v) => (v === '' ? null : v));
