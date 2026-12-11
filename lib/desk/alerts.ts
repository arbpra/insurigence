/**
 * The escalation ladder (Module 41; configurable by position since Module 60,
 * lib/desk/escalation-ladder.ts).
 *
 * A scheduled check climbs each open request up its ladder (standard, urgent,
 * or approaching expiration), measured in business time against its working
 * due date. Each step tells the people it names: the VA working it, its Pod
 * Leader, its Account Manager, or holders of a position (Director of Virtual
 * Operations, COO…) who can open the request. The ladder's escalating step
 * also marks the request escalated (unless a manager already had).
 * Each step is sent once per due date. When the due date moves (a manager
 * changes it, or a wait pushes it out) the ladder starts again for the new
 * date. Work waiting on someone else is skipped: its clock is stopped.
 * A check that finds a request several steps up (the schedule was off for a
 * while) sends the highest step, telling the people of the steps it missed too.
 *
 * Safe to run from several places at once: a task climbs only if nothing
 * changed it since it was read, so no alert is sent twice. Nothing runs while
 * DESK_EMAIL_NOTIFICATIONS=off, so a test or staging copy sharing real data
 * never uses up the real alerts.
 *
 * Targets are internal (Q5): agencies see none of this. VAs see that an
 * alert went out, not to whom.
 */
import { Prisma, type DeskEscalationStep, type EscalationLadder, type PrismaClient, type Task } from '@prisma/client';
import { recordAudit } from './audit';
import { addBusinessMinutes, loadCalendarBook } from './business-time';
import { ladderFor, loadLadders, longestLead, sentMinutes, stepsDue } from './escalation-ladder';
import { alertKind, autoEscalationReason, type AlertKind } from './escalation-view';
import { notificationsOff, sendLadderAlert } from './notifications';
import { runFollowUpReminders } from './chasing';
import { chaseUnansweredAuthorisations } from './overage-authorisation';
import { closeEndedCovers } from './supervision';
import { WAITING_STATUSES } from './task-statuses';

type Db = PrismaClient;

/** Tasks looked at per run, most urgent first; the rest wait for the next run. */
export const ALERT_BATCH_MAX = 500;
export const ALERT_JOB_ID = 'alerts';

const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 };
const ERROR_MAX = 300;

/** Equal to a value, or (for null) null or never set — MongoDB treats those apart. */
const same = <K extends 'alertLevel' | 'alertDueAt' | 'alertMinutes'>(field: K, value: Task[K]): Prisma.TaskWhereInput =>
  value === null || value === undefined ? { OR: [{ [field]: null }, { [field]: { isSet: false } }] } : { [field]: value };

export interface AlertRunResult {
  ran: boolean;
  /** Why it didn't run. */
  reason?: string;
  checked: number;
  /** Requests that reached a step before their due time. */
  dueSoon: number;
  /** …a step after it, before the ladder's escalating step. */
  overdue: number;
  /** …the escalating step or a later one. */
  escalated: number;
  /** Of those escalated, how many this check escalated (the rest a manager already had). */
  autoEscalated: number;
  emails: number;
  failed: number;
  /** Module 62: follow-up reminders sent (requests waiting on the carrier or insured). */
  followUps?: number;
  /** Covers for absent Account Managers that ended since the last check (Module 50); only when any did. */
  coversClosed?: number;
  /** Module 57: authorisation requests passed to the Account Manager. */
  authorisationsChased?: number;
}

/** Climbs one task to `step`, if nothing changed it meanwhile. Returns false if it had changed. */
async function climb(db: Db, task: Task, ladder: EscalationLadder, step: DeskEscalationStep, kind: AlertKind, escalate: DeskEscalationStep | null, now: Date): Promise<{ claimed: boolean; autoEscalated: boolean; eventId?: string }> {
  const autoEscalate = !!escalate && !task.escalated;
  const reason = escalate ? autoEscalationReason(escalate.minutes) : '';
  try {
    return await db.$transaction(async (tx) => {
      const { count } = await tx.task.updateMany({
        where: {
          AND: [
            { id: task.id, status: task.status, dueAt: task.dueAt, escalated: task.escalated },
            same('alertLevel', task.alertLevel), same('alertDueAt', task.alertDueAt), same('alertMinutes', task.alertMinutes),
          ],
        },
        data: {
          alertLadder: ladder, alertMinutes: step.minutes, alertDueAt: task.dueAt,
          ...(autoEscalate ? { escalated: true, escalatedAt: now, escalationReason: reason } : {}),
        },
      });
      if (count !== 1) return { claimed: false, autoEscalated: false };
      const event = await tx.taskEvent.create({
        data: { taskId: task.id, agencyId: task.agencyId, actorId: null, kind: 'ALERTED', metadata: { automatic: kind, ladder, minutes: step.minutes } },
        select: { id: true },
      });
      await recordAudit(tx, {
        actor: null, action: 'task.alerted', entityType: 'Task', entityId: task.id, agencyId: task.agencyId,
        metadata: { reference: task.reference, rung: kind, ladder, minutes: step.minutes },
      });
      if (autoEscalate) {
        await tx.taskEvent.create({
          data: { taskId: task.id, agencyId: task.agencyId, actorId: null, kind: 'ESCALATED', metadata: { automatic: 'overdue', reason } },
        });
        await recordAudit(tx, {
          actor: null, action: 'task.escalated', entityType: 'Task', entityId: task.id, agencyId: task.agencyId,
          metadata: { reference: task.reference, escalated: true, automatic: 'overdue', ladder },
        });
      }
      return { claimed: true, autoEscalated: autoEscalate, eventId: event.id };
    }, TX_OPTIONS);
  } catch (err) {
    // Another check, or a person, wrote the task at the same moment: theirs stands.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') return { claimed: false, autoEscalated: false };
    throw err;
  }
}

/**
 * One run of the check. Called by the schedule (instrumentation.ts), the
 * scheduler route (/api/desk/cron/alerts) or script/desk-alert-check.ts.
 * Records when it ran and what it did (counts only) in DeskJobRun.
 */
export async function runAlertCheck(
  db: Db,
  opts: {
    now?: Date;
    /** Tests only: check just these agencies' work, and record the run under another name. */
    agencyIds?: string[]; jobId?: string;
  } = {}
): Promise<AlertRunResult> {
  const now = opts.now ?? new Date();
  const jobId = opts.jobId ?? ALERT_JOB_ID;
  const result: AlertRunResult = { ran: false, checked: 0, dueSoon: 0, overdue: 0, escalated: 0, autoEscalated: 0, emails: 0, failed: 0 };
  // Covers whose dates have passed end, and their open work goes back to the queue (Module 50).
  // Not on test runs, which pass their own time or agencies and must not touch real covers.
  if (!opts.now && !opts.agencyIds && !opts.jobId) {
    try {
      const closed = await closeEndedCovers(db, now);
      if (closed) result.coversClosed = closed;
    } catch (err) {
      console.error('[desk/alerts] closing ended covers failed', err);
    }
  }
  if (notificationsOff()) return { ...result, reason: 'Desk email notifications are switched off (DESK_EMAIL_NOTIFICATIONS=off).' };
  result.ran = true;
  let firstError: string | null = null;
  try {
    // Module 64: every agency calendar, so the horizon reaches as far as the furthest of them.
    const book = await loadCalendarBook(db, opts.agencyIds);
    const ladders = await loadLadders(db);
    // Anything due after this instant is further away than any ladder's first step, on any calendar.
    const lead = longestLead(ladders) + 1;
    const horizon = new Date(Math.max(...book.all().map((c) => addBusinessMinutes(now, lead, c).getTime())));
    const tasks = await db.task.findMany({
      where: {
        status: { notIn: ['COMPLETED', 'CANCELLED', ...WAITING_STATUSES] },
        // `not: null`: a due date stored as empty would otherwise match "before the horizon".
        dueAt: { lt: horizon, not: null },
        OR: [{ slaPausedAt: null }, { slaPausedAt: { isSet: false } }],
        ...(opts.agencyIds ? { agencyId: { in: opts.agencyIds } } : {}),
      },
      include: { policy: { select: { expirationDate: true } } },
      orderBy: { dueAt: 'asc' },
      take: ALERT_BATCH_MAX,
    });
    result.checked = tasks.length;
    for (const { policy, ...task } of tasks) {
      // Everything per request inside the try: one bad request mustn't stop the check for the rest.
      try {
        if (!task.dueAt) continue;
        const ladder = ladderFor(task, policy?.expirationDate, now);
        const steps = ladders[ladder];
        const due = stepsDue(steps, sentMinutes(task), now, task.dueAt, book.forAgency(task.agencyId));
        if (!due.length) continue;
        const step = due[due.length - 1];
        const escalating = steps.find((s) => s.escalates) ?? null;
        const kind = alertKind(step.minutes, escalating?.minutes ?? null);
        const reachedEscalation = escalating && step.minutes >= escalating.minutes ? escalating : null;
        const { claimed, autoEscalated, eventId } = await climb(db, task, ladder, step, kind, reachedEscalation, now);
        if (!claimed) continue;
        if (kind === 'due_soon') result.dueSoon += 1;
        else if (kind === 'overdue') result.overdue += 1;
        else result.escalated += 1;
        if (autoEscalated) result.autoEscalated += 1;
        const n = await sendLadderAlert(db, task, { kind, ladder, minutes: step.minutes, recipients: [...new Set(due.flatMap((s) => s.recipients))] });
        result.emails += n;
        await db.taskEvent.update({ where: { id: eventId }, data: { metadata: { automatic: kind, ladder, minutes: step.minutes, sentTo: n } } });
      } catch (err) {
        result.failed += 1;
        firstError ??= err instanceof Error ? err.message : String(err);
        console.error(`[desk/alerts] task ${task.reference} failed`, err);
      }
    }
    // Module 57: authorisation requests the agency hasn't answered go to the Account Manager.
    try {
      const chase = await chaseUnansweredAuthorisations(db, { now, agencyIds: opts.agencyIds });
      if (chase.chased) result.authorisationsChased = chase.chased;
      result.emails += chase.emails;
    } catch (err) {
      result.failed += 1;
      firstError ??= err instanceof Error ? err.message : String(err);
      console.error('[desk/alerts] chasing authorisations failed', err);
    }
    // Module 62: follow-ups due with the carrier or insured.
    try {
      const follow = await runFollowUpReminders(db, { now, agencyIds: opts.agencyIds });
      if (follow.reminded) result.followUps = follow.reminded;
      if (follow.failed) { result.failed += follow.failed; firstError ??= 'a follow-up reminder failed'; }
    } catch (err) {
      result.failed += 1;
      firstError ??= err instanceof Error ? err.message : String(err);
      console.error('[desk/alerts] follow-up reminders failed', err);
    }
  } catch (err) {
    firstError ??= err instanceof Error ? err.message : String(err);
    result.failed += 1;
    console.error('[desk/alerts] the check failed', err);
  }
  const run = { startedAt: now, finishedAt: new Date(), result: { ...result } as unknown as Prisma.InputJsonValue, error: firstError?.slice(0, ERROR_MAX) ?? null };
  try {
    await db.deskJobRun.upsert({ where: { id: jobId }, create: { id: jobId, ...run }, update: run });
  } catch (err) {
    console.error('[desk/alerts] could not record the run', err);
  }
  return result;
}

/** When the check last ran, for the Workload page. Null if it never has. */
export async function lastAlertRun(db: Db, jobId = ALERT_JOB_ID) {
  const run = await db.deskJobRun.findUnique({ where: { id: jobId } });
  if (!run) return null;
  const r = (run.result ?? {}) as Partial<AlertRunResult>;
  return {
    at: (run.finishedAt ?? run.startedAt).toISOString(),
    sent: (r.dueSoon ?? 0) + (r.overdue ?? 0) + (r.escalated ?? 0),
    failed: r.failed ?? 0,
    error: run.error,
  };
}
