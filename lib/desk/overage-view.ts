/**
 * Module 57: labels and form handling for overage authorisation, shared by
 * the screens. Pure: no server imports.
 */
import type { ChargePricing, OverageAuthStatus } from '@prisma/client';
import { dollars, toCents } from './plan-view';

/** The same limit as the service (lib/desk/overage-authorisation.ts AUTH_LIMIT_MAX_CENTS). */
export const OVERAGE_LIMIT_MAX_CENTS = 100_000_000;
export const OVERAGE_NOTE_MAX = 500;

export const AUTH_STATUS_LABELS: Record<OverageAuthStatus, string> = {
  PENDING: 'Waiting for the agency to authorise the overage',
  AUTHORISED: 'Overage authorised',
  DECLINED: 'Overage not authorised',
};

/** What the expected charge is, for those who may see it. */
export function estimateLabel(pricing: ChargePricing | null | undefined, cents: number | null | undefined): string {
  if (pricing === 'LISTED' && cents !== null && cents !== undefined) return dollars(cents);
  if (pricing === 'MINIMUM' && cents !== null && cents !== undefined) return `From ${dollars(cents)}, confirmed when the work is reviewed`;
  if (pricing === 'CUSTOM') return 'Priced individually (Complex / Custom)';
  return 'No listed price: your Account Manager will confirm it';
}

export interface OverageSettingsForm {
  requireApproval: boolean;
  autoStandard: boolean;
  perRequest: string;
  monthly: string;
  authoriserIds: string[];
}

export interface OverageSettingsValues {
  requireApproval: boolean;
  autoStandard: boolean;
  perRequestLimitCents: number | null;
  monthlyLimitCents: number | null;
  authoriserIds: string[];
}

const centsText = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(cents % 100 ? 2 : 0));

export function overageForm(s: OverageSettingsValues): OverageSettingsForm {
  return { requireApproval: s.requireApproval, autoStandard: s.autoStandard, perRequest: centsText(s.perRequestLimitCents), monthly: centsText(s.monthlyLimitCents), authoriserIds: [...s.authoriserIds] };
}

/** The body to send, or the first problem with the form. */
export function overageBody(form: OverageSettingsForm, version: string | null): { body: OverageSettingsValues & { version: string | null } } | { error: string } {
  const perRequest = toCents(form.perRequest);
  const monthly = toCents(form.monthly);
  for (const [value, label] of [[perRequest, 'The per-request limit'], [monthly, 'The monthly limit']] as const) {
    if (value !== null && (Number.isNaN(value) || value > OVERAGE_LIMIT_MAX_CENTS)) return { error: `${label}: enter an amount in dollars up to $1,000,000, or leave it empty for no limit.` };
  }
  return {
    body: {
      requireApproval: form.requireApproval, autoStandard: form.requireApproval && form.autoStandard,
      perRequestLimitCents: perRequest, monthlyLimitCents: monthly, authoriserIds: form.authoriserIds, version,
    },
  };
}

/** One line saying what the settings do. */
export function overageSummary(s: OverageSettingsValues): string {
  if (!s.requireApproval) return 'No approval needed: work beyond the plan goes ahead and is charged as an overage.';
  if (!s.autoStandard) return 'Every overage is authorised before work begins.';
  const limits = [
    s.perRequestLimitCents !== null ? `up to ${dollars(s.perRequestLimitCents)} a request` : null,
    s.monthlyLimitCents !== null ? `${dollars(s.monthlyLimitCents)} a month` : null,
  ].filter(Boolean);
  return `Standard overages are authorised automatically${limits.length ? ` (${limits.join(', ')})` : ''}; anything else is authorised before work begins.`;
}
