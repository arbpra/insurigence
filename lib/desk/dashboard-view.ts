/**
 * The manager overview's limits and wording. Pure — safe for server and browser.
 */

/** "Due soon" means due within this many hours (as on the Pod queue). */
export const DUE_SOON_HOURS = 4;
export const RENEWAL_WINDOWS = [30, 60, 90] as const;
export type RenewalWindow = (typeof RENEWAL_WINDOWS)[number];

/** How many rows each list shows; every list also gets its true total. */
export const NEW_LIMIT = 25;
export const REVIEW_LIMIT = 25;
export const OVERDUE_LIMIT = 10;
export const RENEWAL_LIMIT = 50;
export const AGENCY_LIMIT = 100;

export type ReviewReason = 'ESCALATED' | 'QA' | 'UNROUTED';
export const REVIEW_REASON_LABELS: Record<ReviewReason, string> = {
  ESCALATED: 'Escalated',
  QA: 'QA review',
  UNROUTED: 'Not routed to a pod',
};

export const isRenewalWindow = (v: unknown): v is RenewalWindow => (RENEWAL_WINDOWS as readonly unknown[]).includes(v);

/** The overview's tabs, in order. "New requests" is the default. */
export const OVERVIEW_TABS = ['new', 'review', 'overdue', 'agencies', 'renewals'] as const;
export type OverviewTab = (typeof OVERVIEW_TABS)[number];
export const OVERVIEW_TAB_LABELS: Record<OverviewTab, string> = {
  new: 'New requests',
  review: 'To review',
  overdue: 'Overdue',
  agencies: 'Your agencies',
  renewals: 'Renewals',
};

export const isOverviewTab = (v: unknown): v is OverviewTab => (OVERVIEW_TABS as readonly unknown[]).includes(v);

/** The tab from the address; anything else opens New requests. */
export function parseOverviewTab(value: string | string[] | undefined): OverviewTab {
  const v = Array.isArray(value) ? value[0] : value;
  return isOverviewTab(v) ? v : 'new';
}

/** The overview's address for a tab and renewal window, leaving out the defaults. */
export function overviewHref(tab: OverviewTab, days: RenewalWindow): string {
  const q = new URLSearchParams();
  if (tab !== 'new') q.set('tab', tab);
  if (days !== 60) q.set('renewals', String(days));
  const qs = q.toString();
  return qs ? `/desk-ops?${qs}` : '/desk-ops';
}

/** The renewal window from the address; anything else falls back to 60 days. */
export function parseRenewalWindow(value: string | string[] | undefined): RenewalWindow {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return isRenewalWindow(n) ? n : 60;
}

/** "Expires today", "in 1 day", "in 12 days". */
export function daysLeftLabel(days: number): string {
  if (days <= 0) return 'Expires today';
  return days === 1 ? 'Expires tomorrow' : `Expires in ${days} days`;
}

/** How late something is, roughly: "45 min", "3 h", "2 days". */
export function lateBy(dueAt: string | Date, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(dueAt).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

/** How long ago a request was sent: "just now", "25 minutes ago", "3 hours ago", "2 days ago". */
export function sentAgo(at: string | Date, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(at).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, 'hour');
  return plural(Math.floor(hours / 24), 'day');
}
