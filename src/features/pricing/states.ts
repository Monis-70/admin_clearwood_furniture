import { INDIAN_STATES, INDIAN_STATE_CODES } from '@shared/constants';

/**
 * The states by name, valued by the two-letter code the pricing engine compares with the buyer's
 * (`KA`, `MH`), never the numeric GST code printed on a GSTIN (`29`, `27`): a numeric seller code
 * makes every sale look inter-state, so IGST would be charged instead of CGST + SGST (UX-14).
 */
export const STATE_OPTIONS: readonly { value: string; label: string }[] = [...INDIAN_STATES]
  .sort((a, b) => a.name.localeCompare(b.name))
  .map((state) => ({ value: state.code, label: `${state.name} (${state.code})` }));

export const isStateCode = (value: string): boolean => INDIAN_STATE_CODES.includes(value);

/** The options, plus a stored value that is not a state code, so the form shows what is saved. */
export function stateOptions(stored: string | null | undefined) {
  return stored && !isStateCode(stored)
    ? [...STATE_OPTIONS, { value: stored, label: `${stored} (not a state code: choose a state)` }]
    : STATE_OPTIONS;
}
