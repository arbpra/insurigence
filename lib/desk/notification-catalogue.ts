/**
 * Module 61: every kind of Desk notification, who it is for, and how it is
 * sent by default. Pure (no server imports): the preferences screen and the
 * sender (lib/desk/notifications.ts) share it.
 *
 *  - side: STAFF events only ever reach Desk staff, AGENCY events only agency
 *    users, BOTH either. Nothing internal (QA, staffing, internal notes,
 *    reassignments, escalations) is an AGENCY event, and the sender refuses a
 *    person on the wrong side whatever the caller asked.
 *  - financial: AGENCY events only for the agency's authorised users (its
 *    Owner / Admins and the people it named to authorise overages).
 *  - mandatory: critical deadlines, required approvals and security events.
 *    They are always sent by email and in-app; a preference can't turn them off.
 *  - email / inApp: the default when the person hasn't chosen.
 */
import type { DeskNotificationEvent } from '@prisma/client';

export type NotificationSide = 'STAFF' | 'AGENCY' | 'BOTH';
export type MandatoryReason = 'deadline' | 'approval' | 'security';
export type NotificationGroup = 'Requests' | 'Deadlines' | 'Messages' | 'Approvals and billing' | 'Access and security';

export interface NotificationKind {
  label: string;
  /** One line for the preferences screen. */
  description: string;
  group: NotificationGroup;
  side: NotificationSide;
  financial?: boolean;
  mandatory?: MandatoryReason;
  email: boolean;
  inApp: boolean;
}

export const NOTIFICATION_KINDS: Record<DeskNotificationEvent, NotificationKind> = {
  // ── Staff ──
  REQUEST_RECEIVED: { label: 'New request from an agency', description: 'An agency you look after sent a request.', group: 'Requests', side: 'STAFF', email: true, inApp: true },
  TASK_ASSIGNED: { label: 'Assigned to you', description: 'Someone assigned you a request.', group: 'Requests', side: 'STAFF', email: true, inApp: true },
  TASK_REASSIGNED: { label: 'Moved away from you', description: 'A request you had was given to someone else or returned to the queue.', group: 'Requests', side: 'STAFF', email: false, inApp: true },
  AGENCY_REPLIED: { label: 'Agency replied', description: 'An agency added a note on a request you have or look after.', group: 'Requests', side: 'STAFF', email: true, inApp: true },
  INTERNAL_NOTE: { label: 'Internal note', description: 'A colleague added an internal note on a request you have or look after.', group: 'Requests', side: 'STAFF', email: false, inApp: true },
  QA_READY: { label: 'Ready for QA review', description: 'A request you look after was sent to QA review.', group: 'Requests', side: 'STAFF', email: true, inApp: true },
  CORRECTIONS_REQUESTED: { label: 'Corrections requested', description: 'QA review sent your request back for corrections.', group: 'Requests', side: 'STAFF', email: true, inApp: true },
  FOLLOW_UP_DUE: { label: 'Follow-up due', description: 'Time to follow up with the carrier or insured on a request waiting on them.', group: 'Deadlines', side: 'STAFF', email: true, inApp: true },
  TASK_DUE_SOON: { label: 'Due soon', description: 'A request reaches its internal target soon.', group: 'Deadlines', side: 'STAFF', email: true, inApp: true },
  TASK_OVERDUE: { label: 'Overdue', description: 'A request passed its internal target.', group: 'Deadlines', side: 'STAFF', mandatory: 'deadline', email: true, inApp: true },
  TASK_ESCALATED: { label: 'Escalated', description: 'A request was escalated, by hand or by the escalation ladder.', group: 'Deadlines', side: 'STAFF', mandatory: 'deadline', email: true, inApp: true },
  OVERAGE_AUTH_UNANSWERED: { label: 'Authorisation not answered', description: "An agency hasn't answered a request to authorise an overage.", group: 'Approvals and billing', side: 'STAFF', mandatory: 'approval', email: true, inApp: true },
  CHARGE_APPROVAL_NEEDED: { label: 'Charge to approve', description: 'Completed work was charged as an overage and waits for approval.', group: 'Approvals and billing', side: 'STAFF', mandatory: 'approval', email: true, inApp: true },
  // ── Agency ──
  RENEWAL_STARTED: { label: 'Renewal started', description: 'Your Desk team opened a renewal request for a policy nearing expiration.', group: 'Requests', side: 'AGENCY', email: true, inApp: true },
  REQUEST_CONFIRMED: { label: 'Request received', description: 'Confirmation that your Desk team received your request.', group: 'Requests', side: 'AGENCY', email: true, inApp: true },
  REQUEST_UPDATED: { label: 'Request updates', description: 'Your request started, resumed, was cancelled, or has a new note from your Desk team.', group: 'Requests', side: 'AGENCY', email: false, inApp: true },
  NEEDS_ATTENTION: { label: 'Needs your attention', description: 'Your Desk team needs something from you to continue a request.', group: 'Requests', side: 'AGENCY', email: true, inApp: true },
  REQUEST_COMPLETED: { label: 'Request completed', description: 'Your Desk team completed a request.', group: 'Requests', side: 'AGENCY', email: true, inApp: true },
  DOCUMENT_SHARED: { label: 'Document for you', description: 'Your Desk team shared a document on a request.', group: 'Requests', side: 'AGENCY', email: true, inApp: true },
  OVERAGE_AUTH_REQUESTED: { label: 'Overage to authorise', description: 'A request would be charged as an overage and needs your authorisation.', group: 'Approvals and billing', side: 'AGENCY', financial: true, mandatory: 'approval', email: true, inApp: true },
  CREDITS_EXPIRING: { label: 'Credits expiring', description: 'Remarketing credits expire within 30 days.', group: 'Approvals and billing', side: 'AGENCY', financial: true, email: true, inApp: true },
  // ── Both ──
  MESSAGE_RECEIVED: { label: 'New message', description: 'A new message in a conversation you take part in (once until you open it).', group: 'Messages', side: 'BOTH', email: true, inApp: true },
  ACCESS_CHANGED: { label: 'Your access changed', description: 'What you can see or do in The Desk changed.', group: 'Access and security', side: 'BOTH', mandatory: 'security', email: true, inApp: true },
};

export const NOTIFICATION_EVENTS = Object.keys(NOTIFICATION_KINDS) as DeskNotificationEvent[];

export const MANDATORY_REASONS: Record<MandatoryReason, string> = {
  deadline: 'Always sent: a critical deadline.',
  approval: 'Always sent: an approval is needed.',
  security: 'Always sent: a security notice.',
};

export const GROUP_ORDER: readonly NotificationGroup[] = ['Requests', 'Deadlines', 'Messages', 'Approvals and billing', 'Access and security'];

const AGENCY_ROLES = ['ADMIN', 'AGENT', 'CSR'];
const STAFF_ROLES = ['SUPER_ADMIN', 'DESK_ADMIN', 'ACCOUNT_MANAGER', 'DESK_VA'];

/** Which side a role is on; null for anyone with no part in The Desk. */
export function sideOfRole(role: string): 'STAFF' | 'AGENCY' | null {
  if (AGENCY_ROLES.includes(role)) return 'AGENCY';
  if (STAFF_ROLES.includes(role)) return 'STAFF';
  return null;
}

/** May an event of this kind reach someone on this side? */
export function reachesSide(event: DeskNotificationEvent, side: 'STAFF' | 'AGENCY' | null): boolean {
  if (!side) return false;
  const kind = NOTIFICATION_KINDS[event];
  return kind.side === 'BOTH' || kind.side === side;
}

/** The events a person on this side has, in display order. */
export function eventsForSide(side: 'STAFF' | 'AGENCY'): DeskNotificationEvent[] {
  return GROUP_ORDER.flatMap((g) => NOTIFICATION_EVENTS.filter((e) => NOTIFICATION_KINDS[e].group === g && reachesSide(e, side)));
}

export interface Channels { email: boolean; inApp: boolean }

/** How an event reaches a person: mandatory ones always both ways, otherwise their choice or the default. */
export function channelsFor(event: DeskNotificationEvent, chosen?: Channels | null): Channels {
  const kind = NOTIFICATION_KINDS[event];
  if (kind.mandatory) return { email: true, inApp: true };
  return chosen ? { email: chosen.email, inApp: chosen.inApp } : { email: kind.email, inApp: kind.inApp };
}
