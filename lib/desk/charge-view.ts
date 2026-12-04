/**
 * Module 58: labels and form handling for charge approval, shared by the
 * Charges page and the request page. Pure: no server imports.
 */
import type { ChargeApproval, ChargePricing, ChargeStepKind } from '@prisma/client';
import { dollars, toCents } from './plan-view';

/** The same limits as the service (lib/desk/charge-approval.ts). */
export const CHARGE_NOTE_LIMIT = 500;
export const CHARGE_AMOUNT_LIMIT_CENTS = 100_000_000;

export const APPROVAL_LABELS: Record<ChargeApproval, string> = {
  PENDING: 'Waiting for approval',
  APPROVED: 'Approved: eligible for invoicing',
  WAIVED: 'Waived: nothing charged',
};

export const STEP_LABELS: Record<ChargeStepKind, string> = {
  FLAGGED: 'Flagged for a billing review',
  VERIFIED: 'Flag verified by the Pod Leader',
  REVIEWED: 'Reviewed by the Account Manager',
  APPROVED: 'Approved',
  WAIVED: 'Waived',
};

export const TAB_LABELS = { PENDING: 'To approve', FLAGGED: 'Flagged', APPROVED: 'Approved', WAIVED: 'Waived' } as const;

/** The amount line, for those who see prices. */
export function chargeAmountLine(c: { pricing: ChargePricing | null; cents?: number | null; finalCents?: number | null; reductionCents?: number | null; approval: ChargeApproval | null }): string {
  const listed = c.cents !== null && c.cents !== undefined;
  const base = c.pricing === 'LISTED' ? dollars(c.cents) : c.pricing === 'MINIMUM' ? `From ${dollars(c.cents)}` : c.pricing === 'CUSTOM' ? 'Complex / Custom: no list price' : 'No list price';
  if (c.approval === 'APPROVED' && c.finalCents !== null && c.finalCents !== undefined) {
    return c.finalCents === c.cents || !listed ? `${dollars(c.finalCents)} approved${!listed ? ` (${base})` : ''}` : `${dollars(c.finalCents)} approved (${base}, ${dollars(c.reductionCents ?? 0)} taken off)`;
  }
  if (c.approval === 'WAIVED') return `Waived (${base})`;
  return base;
}

/** What is left of a monthly limit, for the approver. */
export function limitLine(limitCents: number | null, usedCents: number, periodLabel: string): string {
  if (limitCents === null) return `No limit on adjusting or waiving. ${dollars(usedCents)} taken off this agency's charges for ${periodLabel} so far.`;
  if (limitCents === 0) return 'Your position does not adjust or waive charges: approve at the price, or ask someone who can.';
  const left = Math.max(0, limitCents - usedCents);
  return `You may take up to ${dollars(left)} more off this agency's charges for ${periodLabel} (limit ${dollars(limitCents)}, ${dollars(usedCents)} used, by everyone).`;
}

/** The approve body from the form's dollar text: empty = the listed amount. */
export function approveBody(amountText: string, note: string): { body: { action: 'APPROVE'; cents?: number; note?: string } } | { error: string } {
  const cents = toCents(amountText);
  if (cents !== null && (Number.isNaN(cents) || cents < 1 || cents > CHARGE_AMOUNT_LIMIT_CENTS)) {
    return { error: 'Enter the amount in dollars, more than $0 and up to $1,000,000; to charge nothing, waive it.' };
  }
  if (note.trim().length > CHARGE_NOTE_LIMIT) return { error: `Keep the note to ${CHARGE_NOTE_LIMIT} characters.` };
  return { body: { action: 'APPROVE', ...(cents !== null ? { cents } : {}), ...(note.trim() ? { note: note.trim() } : {}) } };
}
