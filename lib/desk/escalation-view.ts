/**
 * Module 60: labels for the escalation ladders. Pure — safe for server and browser.
 */
import type { EscalationLadder } from '@prisma/client';

export const LADDER_LABELS: Record<EscalationLadder, string> = {
  STANDARD: 'Standard',
  URGENT: 'Urgent requests',
  EXPIRING: 'Approaching expirations',
};

/** Requests on the expiring ladder: their policy expires within this many days (or already has). */
export const ESCALATION_EXPIRING_DAYS = 30;

export const LADDER_DESCRIPTIONS: Record<EscalationLadder, string> = {
  STANDARD: 'Every open request with a due date, unless it is urgent or its policy expires soon.',
  URGENT: 'Requests with Urgent priority.',
  EXPIRING: `Requests whose policy expires within ${ESCALATION_EXPIRING_DAYS} days (or has expired), unless they are urgent.`,
};

/** Who a step tells, besides positions. */
export const RELATIONAL_RECIPIENTS = ['ASSIGNEE', 'POD_LEADER', 'ACCOUNT_MANAGER'] as const;
export type RelationalRecipient = (typeof RELATIONAL_RECIPIENTS)[number];
export const RELATIONAL_LABELS: Record<RelationalRecipient, string> = {
  ASSIGNEE: 'The VA working it',
  POD_LEADER: 'Its Pod Leader',
  ACCOUNT_MANAGER: 'Its Account Manager',
};
export const POSITION_PREFIX = 'position:';
export const positionKey = (code: string) => `${POSITION_PREFIX}${code}`;

/** Business minutes and hours, at most two decimals: 90 → "1.5". */
const hours = (minutes: number) => String(Math.round((Math.abs(minutes) / 60) * 100) / 100);
const plural = (n: string) => (n === '1' ? 'business hour' : 'business hours');

/** When a step is sent, in words: "2 business hours before it's due", "When it's missed", "4 business hours overdue". */
export function whenLabel(minutes: number): string {
  if (minutes === 0) return "When it's missed";
  const h = hours(minutes);
  return minutes < 0 ? `${h} ${plural(h)} before it's due` : `${h} ${plural(h)} overdue`;
}

/** What kind of alert a step is: before the due time, after it, or at or after the ladder's escalating step. */
export type AlertKind = 'due_soon' | 'overdue' | 'escalated';
export function alertKind(minutes: number, escalatesAt: number | null): AlertKind {
  if (minutes < 0) return 'due_soon';
  return escalatesAt !== null && minutes >= escalatesAt ? 'escalated' : 'overdue';
}

/** The reason recorded when a step escalates a request. */
export function autoEscalationReason(minutes: number): string {
  if (minutes <= 0) return 'Overdue (escalated automatically).';
  const h = hours(minutes);
  return `Overdue by more than ${h} ${plural(h)} (escalated automatically).`;
}

/** The form's "when": hours (up to 2 decimals) before or after → business minutes. Null when it can't be read. */
export function stepMinutes(hoursText: string, side: 'BEFORE' | 'MISSED' | 'AFTER'): number | null {
  if (side === 'MISSED') return 0;
  const text = hoursText.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const minutes = Math.round(Number(text) * 60);
  if (minutes < 1) return null;
  return side === 'BEFORE' ? -minutes : minutes;
}
