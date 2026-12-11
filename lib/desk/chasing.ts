/**
 * Module 62: following up with the carrier or the insured.
 *
 * A target can ask for a follow-up every few business days while its request
 * waits on the carrier or the insured (loss runs: every 3). When a request
 * starts waiting on one of them, its first follow-up is due that many
 * business days later (lib/desk/tasks.ts). The scheduled alert check
 * (lib/desk/alerts.ts) then, for each one due: tells whoever has the request
 * (else its Account Manager), records it in the request's internal history,
 * and sets the next one the same distance on. Leaving those statuses clears
 * it; moving between the carrier and the insured keeps the date running.
 *
 * The interval is the target that applies to the request now (its type,
 * complexity, priority and agency), so a request opened before the target
 * was set still gets follow-ups.
 */
import type { Prisma, PrismaClient, Task, TaskStatus } from '@prisma/client';
import { addBusinessDays, businessMinutesBetween, loadCalendarBook, workdayMinutes, type BusinessCalendar } from './business-time';
import { notificationsOff, notifyFollowUpDue } from './notifications';
import { pickServiceLevelTarget } from './service-levels';

type Db = PrismaClient | Prisma.TransactionClient;

/** Waiting on someone outside: the Desk team chases them. Waiting on the agency is the agency's to answer. */
export const CHASING_STATUSES: readonly TaskStatus[] = ['WAITING_ON_CARRIER', 'WAITING_ON_INSURED'];
export const isChasing = (s: TaskStatus) => CHASING_STATUSES.includes(s);

/** Reminders sent per check; the rest wait for the next one. */
export const FOLLOW_UP_BATCH_MAX = 200;

/** The follow-up interval, in business days, of the target that applies to this request now; null for none. */
export async function followUpInterval(db: Db, task: Pick<Task, 'type' | 'complexity' | 'priority' | 'agencyId'>): Promise<number | null> {
  const targets = await db.serviceLevelTarget.findMany({ where: { taskType: task.type, isActive: true } });
  return pickServiceLevelTarget(targets, { type: task.type, complexity: task.complexity, priority: task.priority, agencyId: task.agencyId })?.followUpBusinessDays ?? null;
}

/**
 * What a status change does to the follow-up date: set when waiting on the
 * carrier or insured begins (if the target asks for follow-ups), cleared when
 * it ends, left alone otherwise. `undefined` = no change.
 */
export async function followUpChange(
  db: Db, task: Pick<Task, 'type' | 'complexity' | 'priority' | 'agencyId' | 'status' | 'followUpDueAt'>, to: TaskStatus, now: Date, cal: BusinessCalendar,
): Promise<{ followUpDueAt: Date | null; every: number | null } | undefined> {
  if (isChasing(to) && !isChasing(task.status)) {
    const every = await followUpInterval(db, task);
    return every ? { followUpDueAt: addBusinessDays(now, every, cal), every } : undefined;
  }
  if (!isChasing(to) && task.followUpDueAt) return { followUpDueAt: null, every: null };
  return undefined;
}

export interface FollowUpRunResult { due: number; reminded: number; failed: number }

/**
 * Sends the follow-ups that are due. Each is claimed by moving its date on
 * (only if nobody else has), so two checks at once send it once. Returns
 * counts. `agencyIds` limits it (tests); the scheduled check passes none.
 * Off with DESK_EMAIL_NOTIFICATIONS=off, like the alerts: nothing is moved on.
 */
export async function runFollowUpReminders(db: PrismaClient, opts: { now?: Date; agencyIds?: string[] } = {}): Promise<FollowUpRunResult> {
  const result: FollowUpRunResult = { due: 0, reminded: 0, failed: 0 };
  if (notificationsOff()) return result;
  const now = opts.now ?? new Date();
  const tasks = await db.task.findMany({
    where: { status: { in: [...CHASING_STATUSES] }, followUpDueAt: { lte: now, not: null }, ...(opts.agencyIds ? { agencyId: { in: opts.agencyIds } } : {}) },
    orderBy: { followUpDueAt: 'asc' },
    take: FOLLOW_UP_BATCH_MAX,
  });
  result.due = tasks.length;
  // Module 64: each request on its agency's calendar.
  const book = await loadCalendarBook(db, tasks.map((t) => t.agencyId));
  for (const task of tasks) {
    try {
      const cal = book.forAgency(task.agencyId);
      const every = (await followUpInterval(db, task)) ?? null;
      // The target no longer asks for follow-ups: stop, without a reminder.
      const next = every ? addBusinessDays(now, every, cal) : null;
      const { count } = await db.task.updateMany({ where: { id: task.id, status: task.status, followUpDueAt: task.followUpDueAt }, data: { followUpDueAt: next } });
      if (count !== 1 || !every) continue;
      // How long it has waited, in whole business days.
      const waited = task.slaPausedAt ? Math.floor(businessMinutesBetween(task.slaPausedAt, now, cal) / workdayMinutes(cal)) : null;
      await db.taskEvent.create({
        data: {
          taskId: task.id, agencyId: task.agencyId, actorId: null, kind: 'FOLLOW_UP_DUE', visibility: 'INTERNAL',
          metadata: { status: task.status, waitedBusinessDays: waited, every, nextAt: next!.toISOString() },
        },
      });
      await notifyFollowUpDue(db, task, { waitedBusinessDays: waited });
      result.reminded += 1;
    } catch (err) {
      result.failed += 1;
      console.error('[desk/chasing] a follow-up reminder failed', err);
    }
  }
  return result;
}
