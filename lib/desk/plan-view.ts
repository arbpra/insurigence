/**
 * Module 54: plan labels and limits shared by the screens and the service.
 * Pure: no server imports.
 */
import type { ServiceCategory } from '@prisma/client';

/**
 * Services a plan sets a monthly allowance for. Remarketing is counted in
 * credits instead (1 for small commercial, generally 3 for middle-market;
 * the credit ledger is Module 56), so it has no unit allowance.
 */
export const PLAN_CATEGORIES: readonly ServiceCategory[] = ['COI', 'ENDORSEMENT', 'RENEWAL', 'NEW_BUSINESS', 'SERVICE'];

export const PLAN_LIMITS = {
  units: 100_000,
  credits: 10_000,
  /** $1,000,000: anything above is a typing error. */
  priceCents: 100_000_000,
} as const;

/** "$1,500" or "$1,500.50"; null as "—". */
export const dollars = (cents: number | null | undefined): string =>
  cents === null || cents === undefined ? '—'
    : `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** A form's dollar text as whole cents; '' as null; anything else as NaN. */
export const toCents = (text: string): number | null => {
  const t = text.trim().replace(/[$,]/g, '');
  if (!t) return null;
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN;
};

/** A form's whole-number text; '' as null; anything else as NaN. */
export const toWhole = (text: string): number | null => {
  const t = text.trim().replace(/,/g, '');
  if (!t) return null;
  return /^\d+$/.test(t) ? Number(t) : NaN;
};
