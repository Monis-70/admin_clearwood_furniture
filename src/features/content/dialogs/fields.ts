import { z } from 'zod';

/* Form field rules shared by the CMS dialogs (kept apart so list screens don't load zod). */

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A URL slug of at most `max` characters, the record's schema's limit (src/config/limits). */
export const slugField = (max: number) =>
  z
    .string()
    .trim()
    .toLowerCase()
    .min(1, 'URL slug is required')
    .max(max)
    .regex(SLUG, 'Use lowercase words joined by single dashes, e.g. summer-sale');

/** 41f2e66 (UX-58): SLUG_TAKEN, under the URL slug, in each record's words. */
export const PAGE_SLUG_TAKEN = 'Another page already uses this slug. Choose another one.';
export const STORE_SLUG_TAKEN = 'Another store already uses this slug. Choose another one.';
export const ARTICLE_SLUG_TAKEN = 'Another article already uses this slug. Choose another one.';

/** The API's contentUrlSchema: a relative path (never `//host`), or an https:// address. */
const isContentUrl = (v: string) =>
  (v.startsWith('/') && !v.startsWith('//')) || /^https:\/\/[^\s/]+/i.test(v);

/** The shared rule: a relative path, or an https:// address, of at most `max` characters. */
export const optionalLink = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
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
export const optionalClickLink = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => v === '' || isClickLink(v), CLICK_LINK_PROBLEM)
    .transform((v) => (v === '' ? null : v));

export const optionalHex = z
  .string()
  .trim()
  .refine((v) => v === '' || /^#[0-9a-fA-F]{6}$/.test(v), 'Use a colour like #1f2937')
  .transform((v) => (v === '' ? null : v));

/** A media id, at most `max` characters (the schema's limit). '' means not set. */
export const optionalMediaId = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v));
