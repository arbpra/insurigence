/**
 * Module 63: renewal work opened automatically from policy expirations.
 *
 * For each agency that has it switched on (Desk setup, off by default, since
 * renewals count against the plan's allowance), the scheduled run:
 *
 *  - opens a **renewal request** for each active policy when it reaches the
 *    renewal target's opening day (120 days before expiration), unless the
 *    agency or the team already filed one for this term. The agency's
 *    Owner / Admins are told, and the Account Manager.
 *  - adds a **"Remarketing preparation"** subtask to each open renewal request
 *    (automatic or not) when the policy reaches the remarketing target's
 *    opening day (60 days before), due by its due day (45). A subtask is never
 *    billed, so no remarketing credit is used; remarketing itself is a separate
 *    request, filed if the account is remarketed.
 *
 * Work whose target date has already passed is not opened: switching this on
 * doesn't flood an agency with overdue requests. Each piece is claimed first
 * (DeskAutoTaskClaim), so it is made once per policy term, even by two runs at
 * once, and never again after it is cancelled.
 */
import { Prisma, type PrismaClient, type ServiceLevelTarget, type Task } from '@prisma/client';
import { pickServiceLevelTarget } from './service-levels';
import { createSystemTask } from './tasks';
import { notifyRenewalStarted } from './notifications';

type Db = PrismaClient;

export const RENEWAL_JOB_ID = 'renewals';
/** Requests and subtasks made per run; the rest wait for the next. */
export const RENEWAL_BATCH_MAX = 200;
/** When the renewal or remarketing target doesn't say (it is a business-time target, or there is none). */
export const DEFAULT_WINDOWS = { renewalOpens: 120, renewalDue: 90, prepOpens: 60, prepDue: 45 } as const;
/** A renewal filed by hand this long before the opening day (or later) counts as this term's. */
export const MANUAL_GRACE_DAYS = 30;
export const PREP_TITLE = 'Remarketing preparation';

const DAY = 86_400_000;
const CLOSED = ['COMPLETED', 'CANCELLED'] as const;

export interface RenewalWindows { renewalOpens: number; renewalDue: number; prepOpens: number; prepDue: number }

/** An expiration target's opening and due days; the defaults otherwise. Pure. */
export function windowsFrom(renewal: ServiceLevelTarget | null, remarketing: ServiceLevelTarget | null): RenewalWindows {
  const days = (t: ServiceLevelTarget | null, opens: number, due: number) => {
    if (!t || t.kind !== 'BEFORE_EXPIRATION' || !t.dueDaysBeforeExpiration) return { opens, due };
    return { opens: t.opensDaysBeforeExpiration ?? t.dueDaysBeforeExpiration, due: t.dueDaysBeforeExpiration };
  };
  const r = days(renewal, DEFAULT_WINDOWS.renewalOpens, DEFAULT_WINDOWS.renewalDue);
  const p = days(remarketing, DEFAULT_WINDOWS.prepOpens, DEFAULT_WINDOWS.prepDue);
  return { renewalOpens: r.opens, renewalDue: r.due, prepOpens: p.opens, prepDue: p.due };
}

/** Inside the window: on or after its opening day, and before its due day. Pure. */
export function inWindow(expiration: Date, now: Date, opensDays: number, dueDays: number): boolean {
  const t = expiration.getTime();
  return t <= now.getTime() + opensDays * DAY && t > now.getTime() + dueDays * DAY;
}

/** "Renewal: Acme Trucking, General Liability (GL-1001)", clipped to a title's length. Pure. */
export function renewalTitle(insured: string | null, policy: { lineOfBusiness: string | null; policyNumber: string | null }): string {
  const what = [insured ?? 'Policy', policy.lineOfBusiness].filter(Boolean).join(', ');
  return `Renewal: ${what}${policy.policyNumber ? ` (${policy.policyNumber})` : ''}`.slice(0, 200);
}

const dateLabel = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Claims a piece of work; false when it was claimed before (by this run or another). */
async function claim(db: Db, kind: 'RENEWAL' | 'REMARKETING_PREP', policyId: string, expiration: Date, agencyId: string): Promise<string | null> {
  try {
    return (await db.deskAutoTaskClaim.create({ data: { kind, policyId, expiration, agencyId }, select: { id: true } })).id;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
    throw err;
  }
}

export interface RenewalRunResult { agencies: number; renewals: number; preparations: number; alreadyFiled: number; failed: number }

/**
 * The scheduled run. `agencyIds` limits it (tests); the scheduled run passes
 * none. Recorded as a DeskJobRun under `jobId`, counts only.
 */
export async function runRenewalJob(db: Db, opts: { now?: Date; agencyIds?: string[]; jobId?: string } = {}): Promise<RenewalRunResult> {
  const now = opts.now ?? new Date();
  const result: RenewalRunResult = { agencies: 0, renewals: 0, preparations: 0, alreadyFiled: 0, failed: 0 };
  // Set inside `fail`, so not narrowed to null.
  let error = null as string | null;
  const fail = (err: unknown, what: string) => {
    result.failed += 1;
    error ??= err instanceof Error ? err.message : String(err);
    console.error(`[desk/renewals] ${what} failed`, err);
  };
  try {
    const agencies = await db.agency.findMany({
      where: { deskEnabled: true, deskAutoRenewals: true, ...(opts.agencyIds ? { id: { in: opts.agencyIds } } : {}) },
      select: { id: true },
    });
    result.agencies = agencies.length;
    const targets = await db.serviceLevelTarget.findMany({ where: { taskType: { in: ['RENEWAL', 'REMARKETING'] }, isActive: true } });
    let made = 0;
    for (const { id: agencyId } of agencies) {
      if (made >= RENEWAL_BATCH_MAX) break;
      const pick = (type: 'RENEWAL' | 'REMARKETING') => pickServiceLevelTarget(targets, { type, complexity: 'STANDARD', priority: 'NORMAL', agencyId });
      const w = windowsFrom(pick('RENEWAL'), pick('REMARKETING'));

      // Renewal requests. `not: null`: an expiration stored as empty would otherwise match.
      const policies = await db.policy.findMany({
        where: {
          agencyId, status: 'ACTIVE',
          expirationDate: { gt: new Date(now.getTime() + w.renewalDue * DAY), lte: new Date(now.getTime() + w.renewalOpens * DAY), not: null },
        },
        select: { id: true, insuredId: true, expirationDate: true, lineOfBusiness: true, policyNumber: true, insured: { select: { name: true, status: true } } },
        orderBy: { expirationDate: 'asc' },
      });
      for (const policy of policies) {
        if (made >= RENEWAL_BATCH_MAX) break;
        const expiration = policy.expirationDate!;
        if (policy.insured.status !== 'ACTIVE') continue;
        if (await db.deskAutoTaskClaim.findUnique({ where: { kind_policyId_expiration: { kind: 'RENEWAL', policyId: policy.id, expiration } }, select: { id: true } })) continue;
        // Filed already this term, by the agency or the team.
        const since = new Date(expiration.getTime() - (w.renewalOpens + MANUAL_GRACE_DAYS) * DAY);
        if (await db.task.count({ where: { policyId: policy.id, type: 'RENEWAL', parentTaskId: null, createdAt: { gte: since } } })) {
          result.alreadyFiled += 1;
          continue;
        }
        const claimId = await claim(db, 'RENEWAL', policy.id, expiration, agencyId);
        if (!claimId) continue;
        try {
          const task = await createSystemTask(db, {
            agencyId, insuredId: policy.insuredId, policyId: policy.id, type: 'RENEWAL',
            title: renewalTitle(policy.insured.name, policy),
            description: `Opened automatically: this policy expires on ${dateLabel(expiration)}. Renewal outreach starts ${w.renewalOpens} days before expiration.`,
            complexity: 'STANDARD', priority: null, parent: null,
            automatic: { automatic: 'renewal', expiration: expiration.toISOString() },
          });
          await db.deskAutoTaskClaim.update({ where: { id: claimId }, data: { taskId: task.id } });
          await notifyRenewalStarted(db, task);
          result.renewals += 1;
          made += 1;
        } catch (err) {
          // Not made: let a later run try again.
          await db.deskAutoTaskClaim.delete({ where: { id: claimId } }).catch(() => undefined);
          fail(err, `renewal for policy ${policy.id}`);
        }
      }

      // Remarketing preparation, under every open renewal request whose policy reached its window.
      const renewals = await db.task.findMany({
        where: { agencyId, type: 'RENEWAL', parentTaskId: null, status: { notIn: [...CLOSED] }, policyId: { not: null } },
        include: { policy: { select: { expirationDate: true } } },
        orderBy: { createdAt: 'asc' },
      });
      for (const { policy, ...renewal } of renewals) {
        if (made >= RENEWAL_BATCH_MAX) break;
        const expiration = policy?.expirationDate;
        if (!expiration || !inWindow(expiration, now, w.prepOpens, w.prepDue)) continue;
        const claimId = await claim(db, 'REMARKETING_PREP', renewal.policyId!, expiration, agencyId);
        if (!claimId) continue;
        try {
          const prep = await createSystemTask(db, {
            agencyId, insuredId: renewal.insuredId, policyId: renewal.policyId, type: 'REMARKETING',
            title: PREP_TITLE,
            description: `Prepare for remarketing: the policy expires on ${dateLabel(expiration)}. If the account is remarketed, file a remarketing request for it.`,
            complexity: 'STANDARD', priority: null, parent: renewal as Task,
            automatic: { automatic: 'renewal_prep', expiration: expiration.toISOString() },
          });
          await db.deskAutoTaskClaim.update({ where: { id: claimId }, data: { taskId: prep.id } });
          result.preparations += 1;
          made += 1;
        } catch (err) {
          await db.deskAutoTaskClaim.delete({ where: { id: claimId } }).catch(() => undefined);
          fail(err, `remarketing preparation for request ${renewal.reference}`);
        }
      }
    }
  } catch (err) {
    fail(err, 'the run');
  }
  const run = { startedAt: now, finishedAt: new Date(), result: { ...result }, error: error?.slice(0, 500) ?? null };
  const jobId = opts.jobId ?? RENEWAL_JOB_ID;
  try {
    await db.deskJobRun.upsert({ where: { id: jobId }, create: { id: jobId, ...run }, update: run });
  } catch (err) {
    console.error('[desk/renewals] could not record the run', err);
  }
  return result;
}
