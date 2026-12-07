/**
 * Module 56: an agency's remarketing credits, on its Usage page: the balance,
 * each lot until it is spent or expired, and the history. Anyone who sees
 * usage (`usage.view`) sees them; `credits.adjust` adds or removes credits,
 * with a reason (client, 24 Nov 2026: the Director of Agency Operations, COO
 * and authorised administrators adjust within their authority). Credits are
 * counts, not money, so no price permission is needed.
 */
import type { PrismaClient } from '@prisma/client';
import { can, DeskAccessError, isObjectId, type DeskScope, type GuardContext } from './access';
import { recordAudit } from './audit';
import { classifyPendingBilling } from './billing-capture';
import { adjustCreditLots, creditTerms, creditTotals, MAX_CREDIT_ADJUSTMENT, syncAllCredits, syncCredits } from './credits';
import { noticeExpiringCredits } from './notifications';

type Db = PrismaClient;

/** Entries listed in the history, newest first. */
export const CREDIT_HISTORY_MAX = 50;
export const CREDIT_REASON_MAX = 500;

function viewer(scope: DeskScope) {
  if (scope.kind !== 'PLATFORM' || !can(scope, 'usage.view')) throw new DeskAccessError(403, 'Your position does not include service usage.');
}

/** The agency's credits, caught up to now. */
export async function agencyCredits(db: Db, scope: DeskScope, agencyId: string, now = new Date()) {
  viewer(scope);
  const terms = await creditTerms(db, agencyId);
  if (terms) await syncCredits(db, agencyId, now);
  const [totals, lots, entries] = await Promise.all([
    creditTotals(db, agencyId),
    // Lots still holding credits, and the last year's.
    db.deskCreditLot.findMany({
      where: { agencyId, OR: [{ available: { gt: 0 } }, { reserved: { gt: 0 } }, { issuedAt: { gte: new Date(now.getTime() - 366 * 86_400_000) } }] },
      orderBy: { issuedAt: 'desc' },
    }),
    db.deskCreditEntry.findMany({ where: { agencyId }, orderBy: [{ at: 'desc' }, { createdAt: 'desc' }], take: CREDIT_HISTORY_MAX }),
  ]);
  const taskIds = [...new Set(entries.map((e) => e.taskId).filter((id): id is string => !!id))];
  const actorIds = [...new Set(entries.map((e) => e.actorId).filter((id): id is string => !!id))];
  const [tasks, actors] = await Promise.all([
    taskIds.length ? db.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, reference: true } }) : [],
    actorIds.length ? db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [],
  ]);
  const ref = new Map(tasks.map((t) => [t.id, t.reference]));
  const name = new Map(actors.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email]));
  const lotLabel = new Map(lots.map((l) => [l.id, l.period ?? 'Adjustment']));
  return {
    configured: !!terms && terms.monthly !== null,
    hasPlan: !!terms,
    monthly: terms?.monthly ?? null,
    cap: terms?.cap ?? null,
    canAdjust: can(scope, 'credits.adjust'),
    totals,
    balance: totals.available + totals.reserved,
    lots: lots.map((l) => ({
      id: l.id, kind: l.kind, period: l.period, issuedAt: l.issuedAt.toISOString(), expiresAt: l.expiresAt.toISOString(), expiredNow: l.expiresAt <= now,
      entitled: l.entitled, issued: l.issued, available: l.available, reserved: l.reserved, used: l.used, expired: l.expired, removed: l.removed,
    })),
    history: entries.map((e) => ({
      id: e.id, at: e.at.toISOString(), kind: e.kind, units: e.units, lot: lotLabel.get(e.lotId) ?? null,
      task: e.taskId ? { id: e.taskId, reference: ref.get(e.taskId) ?? null } : null,
      by: e.actorId ? name.get(e.actorId) ?? 'A former user' : null, reason: e.reason,
    })),
  };
}

export type AgencyCredits = Awaited<ReturnType<typeof agencyCredits>>;

const bad = (message: string) => new DeskAccessError(400, message);

/** Adds (units > 0) or removes available (units < 0) credits, with a reason. Logged. */
export async function adjustCredits(db: Db, scope: DeskScope, agencyId: string, body: Record<string, unknown>, ctx: GuardContext = {}) {
  if (scope.kind !== 'PLATFORM' || !can(scope, 'credits.adjust')) {
    await recordAudit(db, {
      actor: { id: scope.userId, role: scope.role }, action: 'access.denied', entityType: 'Agency', entityId: isObjectId(agencyId) ? agencyId : null,
      metadata: { scope: scope.kind, op: 'adjust credits', needs: ['credits.adjust'] }, ip: ctx.ip, userAgent: ctx.userAgent,
    });
    throw new DeskAccessError(403, 'Your position does not allow adjusting credits.');
  }
  if (!isObjectId(agencyId)) throw new DeskAccessError(404, 'Agency not found.');
  const agency = await db.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
  if (!agency) throw new DeskAccessError(404, 'Agency not found.');
  const units = body?.units;
  if (typeof units !== 'number' || !Number.isInteger(units) || units === 0 || Math.abs(units) > MAX_CREDIT_ADJUSTMENT) {
    throw bad(`Add or remove a whole number of credits, up to ${MAX_CREDIT_ADJUSTMENT}.`);
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason) throw bad('Say why, for the history.');
  if (reason.length > CREDIT_REASON_MAX) throw bad(`Keep the reason to ${CREDIT_REASON_MAX} characters.`);
  const terms = await creditTerms(db, agencyId);
  if (!terms) throw new DeskAccessError(409, 'This agency has no Desk plan.');
  if (terms.monthly === null) throw new DeskAccessError(409, 'Set up the agency\'s monthly credits on its plan first.');

  const now = new Date();
  await syncCredits(db, agencyId, now);
  await adjustCreditLots(db, agencyId, units, reason, scope.userId, now);
  const credits = await agencyCredits(db, scope, agencyId, now);
  // Counts only: the reason is in the agency's credit history.
  await recordAudit(db, {
    actor: { id: scope.userId, role: scope.role }, action: 'credits.adjusted', entityType: 'Agency', entityId: agencyId, agencyId,
    metadata: { units, available: credits.totals.available, balance: credits.balance }, ip: ctx.ip, userAgent: ctx.userAgent,
  });
  const notices = credits.cap !== null && credits.balance > credits.cap
    ? [`The balance is above the maximum of ${credits.cap}: monthly credits add nothing until it is below.`]
    : [];
  return { credits, notices };
}

export const CREDIT_JOB_ID = 'credits';

/**
 * The scheduled run (with the alert check): every agency's credits caught up,
 * then completed work waiting to be classified settled where it now can be
 * (credits issued, a classification set). Recorded as a DeskJobRun, counts only.
 */
export async function runCreditJob(db: Db, now = new Date(), jobId = CREDIT_JOB_ID) {
  const result = { agencies: 0, issued: 0, expired: 0, classified: 0, expiryNotices: 0, failed: 0 };
  let error: string | null = null;
  try {
    Object.assign(result, await syncAllCredits(db, now));
    result.classified = (await classifyPendingBilling(db)).classified;
    // Module 61: authorised agency users are told once about credits expiring within 30 days.
    result.expiryNotices = await noticeExpiringCredits(db, { now });
  } catch (err) {
    result.failed += 1;
    error = err instanceof Error ? err.message : String(err);
    console.error('[desk/credits] the run failed', err);
  }
  const run = { startedAt: now, finishedAt: new Date(), result: { ...result }, error: error?.slice(0, 500) ?? null };
  try {
    await db.deskJobRun.upsert({ where: { id: jobId }, create: { id: jobId, ...run }, update: run });
  } catch (err) {
    console.error('[desk/credits] could not record the run', err);
  }
  return result;
}
