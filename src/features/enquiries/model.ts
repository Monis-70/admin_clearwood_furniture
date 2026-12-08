import type { EnquiryStatus } from '@shared/enums';

import type { StatusRegistry } from '@/components/patterns/status-badge';

/** CLOSED is neutral (UX-64): the API does not record whether a lead was won or lost. */
export const ENQUIRY_STATUS: StatusRegistry<EnquiryStatus> = {
  NEW: { label: 'New', tone: 'info', description: 'Nobody has replied yet.' },
  CONTACTED: { label: 'Contacted', tone: 'warning', description: 'Someone got in touch.' },
  QUOTED: { label: 'Quoted', tone: 'brand', description: 'A quote was sent.' },
  CLOSED: { label: 'Closed', tone: 'neutral', description: 'Finished: won, lost or not needed.' },
  SPAM: { label: 'Spam', tone: 'neutral', description: 'Not a real enquiry.' },
};

export const CONTRACT_WORK_FORM = 'contract-work';

/** The storefront's lead forms (navigation, category and block lead-form keys) in words. */
const FORM_LABELS: Record<string, string> = {
  'contract-work': 'Contract work',
  'home-interiors': 'Home interiors',
  'bulk-order': 'Bulk order',
  'custom-furniture': 'Custom furniture',
  'product-enquiry': 'Product enquiry',
};

const ACRONYMS: Record<string, string> = {
  ac: 'AC',
  bhk: 'BHK',
  gst: 'GST',
  gstin: 'GSTIN',
  id: 'ID',
  ok: 'OK',
  pan: 'PAN',
  sqft: 'sq ft',
  tv: 'TV',
  url: 'URL',
};

/** A key or code as words (UX-64): "carpetAreaSqft", "WITHIN_3_MONTHS" → "Carpet area sq ft", "Within 3 months". */
export function inWords(key: string): string {
  const text = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => ACRONYMS[word.toLowerCase()] ?? word.toLowerCase())
    .join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const formLabel = (key: string) => FORM_LABELS[key] ?? inWords(key);

/** Where an enquiry came from; the public form records WEB. */
export const sourceLabel = (source: string) =>
  source === 'WEB' ? 'Website form' : inWords(source);

/**
 * A form answer as the customer meant it: Yes or No, a code in words, anything typed as typed.
 * Numbers stay as sent: a year or a pincode must not gain thousands separators.
 */
export function answerText(value: string | number | boolean): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  return /^[A-Z][A-Z0-9_]+$/.test(value) ? inWords(value) : value;
}
