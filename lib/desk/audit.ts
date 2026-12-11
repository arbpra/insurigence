import type { Prisma, PrismaClient } from '@prisma/client';

/**
 * The Desk's security trail. Every create, change, view, download and refused
 * attempt is recorded here (client requirement, 27 Oct 2026).
 *
 * Fails closed: recordAudit throws if the entry cannot be written, so callers
 * must write the audit entry before (or in the same transaction as) the action
 * — an action that cannot be logged does not happen.
 */

/** Known actions. Kept as strings in the database so new ones need no migration. */
export const AUDIT_ACTIONS = [
  'task.created', 'task.viewed', 'task.updated', 'task.status_changed', 'task.assigned', 'task.reclassified',
  'task.authorisation_requested', 'agency.overage_settings_changed',
  'task.routed', 'task.restricted', 'task.escalated', 'task.alerted', 'task.note_added', 'task.billing_classified',
  'document.uploaded', 'document.viewed', 'document.downloaded', 'document.removed', 'document.restored', 'document.purged',
  'insured.created', 'insured.viewed', 'insured.updated', 'insured.assigned', 'insured.classified',
  'classification.flagged', 'classification.flag_dismissed',
  'policy.created', 'policy.updated', 'policy.removed',
  'import.staged', 'import.rejected', 'import.viewed', 'import.header_changed', 'import.mapped', 'import.previewed', 'import.discarded', 'import.expired', 'import.committed', 'import.undone',
  'agency.desk_updated', 'agency.viewed', 'permission.changed',
  'message.sent', 'message.viewed',
  'staff.invited', 'staff.invite_resent', 'staff.updated', 'staff.deactivated', 'staff.reactivated', 'staff.reporting_line_changed',
  'coverage.arranged', 'coverage.ended', 'agency.am_reassigned',
  'pod.created', 'pod.updated', 'pod.member_added', 'pod.member_removed', 'pod.access_changed', 'pod.lead_changed',
  'position.created', 'position.updated', 'position.holder_added', 'position.holder_removed',
  'routing.changed', 'service_level.changed', 'follow_up_rule.changed',
  'calendar.changed', 'holiday.added', 'holiday.removed', 'agency_calendar.changed', 'agency_holiday.added', 'agency_holiday.removed', 'retention.changed',
  'retention.exception_set', 'retention.exception_removed', 'legal_hold.placed', 'legal_hold.lifted',
  'task.purged', 'import.purged', 'audit.purged', 'notification.purged',
  'plan.created', 'plan.changed',
  'price.created', 'price.changed',
  'credits.adjusted',
  'charge.flagged', 'charge.verified', 'charge.reviewed', 'charge.approved', 'charge.waived',
  'document_category.changed', 'escalation_step.changed',
  'usage.viewed', 'audit.viewed', 'audit.exported',
  'access.denied',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEntry {
  actor: { id: string; role: string } | null;
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  agencyId?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
  userAgent?: string | null;
}

const SECRET_KEY = /pass(word|wd|code)?|secret|token|api[_-]?key|credential|pin$/i;

/** Copies metadata with any value under a secret-looking key replaced. */
export function redactMetadata(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redactMetadata(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_KEY.test(k) ? '[redacted]' : redactMetadata(v, depth + 1);
  }
  return out;
}

/** Caller IP (first hop of x-forwarded-for) and user agent from a request. */
export function auditRequestContext(request: Request): { ip: string | null; userAgent: string | null } {
  const fwd = request.headers.get('x-forwarded-for');
  return {
    ip: (fwd ? fwd.split(',')[0].trim() : request.headers.get('x-real-ip')) || null,
    userAgent: request.headers.get('user-agent'),
  };
}

type AuditClient = Pick<PrismaClient, 'deskAuditLog'> | Prisma.TransactionClient;

/** Writes one audit entry. Throws on failure (fail closed). */
export async function recordAudit(db: AuditClient, entry: AuditEntry): Promise<void> {
  await db.deskAuditLog.create({
    data: {
      actorId: entry.actor?.id ?? null,
      actorRole: entry.actor?.role ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      agencyId: entry.agencyId ?? null,
      metadata: entry.metadata ? (redactMetadata(entry.metadata) as Prisma.InputJsonValue) : undefined,
      ipAddress: entry.ip ?? null,
      userAgent: entry.userAgent ?? null,
    },
  });
}
