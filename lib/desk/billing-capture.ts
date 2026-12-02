/**
 * Billing capture at completion (client answer Q6). Invoicing is a later
 * phase; this records, for every completed task, whether it was included in
 * the agency's monthly allowance, an overage, or non-billable, and the month
 * it counted toward.
 *
 * Allowance use is counted with an atomic counter per agency, month and
 * category (DeskCounter, same mechanism as task references), so two tasks
 * completed at the same moment can never both take the last included unit.
 *
 * Until an agency has a plan with an allowance for the category (decision
 * D1), completed work is left unclassified — never guessed — and
 * classifyPendingBilling() sorts it once allowances are set.
 *
 * Remarketing is counted in credits, not units (Module 56, lib/desk/credits.ts):
 * planCreditBilling() before the completion is saved, settleCreditBilling()
 * inside its transaction, so credits move only if the completion is saved.
 */
import { Prisma, type BillingClass, type BillingStatus, type PrismaClient, type ServiceCategory, type ServiceClass, type Task } from '@prisma/client';
import { recordAudit } from './audit';
import { billingPeriodOf, resolveAllowance } from './billing';
import { chargeFields, classNow, priceOverage } from './charges';
import { creditTerms, creditsNeeded, isCreditWork, releaseCredits, syncCredits, useCredits } from './credits';
import type { Charge } from './pricing';
import { BILLING_UNCLASSIFIED } from './task-filters';

type Db = PrismaClient;

export type BillingReason =
  | 'NON_BILLABLE'      // internal or follow-up work
  | 'UNLIMITED'         // the plan has no cap for this category
  | 'WITHIN_ALLOWANCE'
  | 'OVER_ALLOWANCE'
  | 'NO_PLAN'           // the agency has no Desk plan yet
  | 'NOT_CONFIGURED'    // the plan has no allowance for this category yet (D1)
  | 'CREDITS'           // Module 56: remarketing paid with credits
  | 'NO_CREDITS'        // …not enough credits: an overage
  | 'CUSTOM'            // …Complex / Custom: priced individually
  | 'NO_CLASSIFICATION'; // …no classification, so no number of credits yet

export interface BillingDecision {
  billingClass: BillingClass | null;
  billingStatus: BillingStatus | null;
  billingPeriod: string;
  reason: BillingReason;
  /** Units taken from the month's allowance counter (to give back on undo). */
  consumed: number;
}

type BillableTask = Pick<Task, 'agencyId' | 'serviceCategory' | 'billableUnits' | 'nonBillable'>;

const counterKey = (agencyId: string, period: string, category: ServiceCategory) => `allowance:${agencyId}:${period}:${category}`;

function counterValue(result: unknown): number | null {
  const doc = (result as { value?: { value?: unknown } | null }).value;
  if (!doc) return null;
  const raw = doc.value;
  return Number(typeof raw === 'object' && raw !== null ? Object.values(raw)[0] : raw);
}

/** Takes `units` from the counter only if that keeps it within `limit`. Atomic. */
async function tryConsume(db: Db, key: string, units: number, limit: number): Promise<boolean> {
  if (units > limit) return false;
  // Make sure the counter exists (a no-op if it does)…
  await db.$runCommandRaw({ findAndModify: 'DeskCounter', query: { _id: key }, update: { $setOnInsert: { value: 0 } }, upsert: true, new: true });
  // …then increment only while there is room; no match means the allowance is used up.
  const result = await db.$runCommandRaw({
    findAndModify: 'DeskCounter', query: { _id: key, value: { $lte: limit - units } }, update: { $inc: { value: units } }, new: true,
  });
  return counterValue(result) !== null;
}

/** Returns units to the month's allowance (a reopened or failed completion). */
export async function giveBack(db: Db, agencyId: string, period: string, category: ServiceCategory, units: number): Promise<void> {
  if (units <= 0) return;
  await db.$runCommandRaw({ findAndModify: 'DeskCounter', query: { _id: counterKey(agencyId, period, category) }, update: { $inc: { value: -units } }, new: true });
}

/** Included units already used this month (for usage views and tests). */
export async function allowanceUsed(db: Db, agencyId: string, period: string, category: ServiceCategory): Promise<number> {
  const row = await db.deskCounter.findUnique({ where: { id: counterKey(agencyId, period, category) } });
  return row?.value ?? 0;
}

/**
 * Classifies one task's work for a billing month. Takes allowance units when
 * the work is included, so callers must give them back (giveBack) if the
 * completion is then not saved.
 */
export async function decideBilling(db: Db, task: BillableTask, period: string): Promise<BillingDecision> {
  const base = { billingPeriod: period, consumed: 0 };
  if (task.nonBillable) return { ...base, billingClass: 'NON_BILLABLE', billingStatus: 'NOT_APPLICABLE', reason: 'NON_BILLABLE' };
  const category = task.serviceCategory ?? 'SERVICE';

  const agencyPlan = await db.agencyDeskPlan.findUnique({
    where: { agencyId: task.agencyId },
    select: { plan: { select: { allowances: { select: { category: true, monthlyUnits: true } } } }, allowanceOverrides: { select: { category: true, monthlyUnits: true } } },
  });
  if (!agencyPlan) return { ...base, billingClass: null, billingStatus: null, reason: 'NO_PLAN' };

  const allowance = resolveAllowance(category, agencyPlan.plan.allowances, agencyPlan.allowanceOverrides);
  if (!allowance.configured) return { ...base, billingClass: null, billingStatus: null, reason: 'NOT_CONFIGURED' };
  if (allowance.unlimited) return { ...base, billingClass: 'INCLUDED', billingStatus: 'NOT_APPLICABLE', reason: 'UNLIMITED' };

  const units = Math.max(0, task.billableUnits);
  // A task is included only if all of its units fit; it is never split.
  if (await tryConsume(db, counterKey(task.agencyId, period, category), units, allowance.units)) {
    return { ...base, consumed: units, billingClass: 'INCLUDED', billingStatus: 'NOT_APPLICABLE', reason: 'WITHIN_ALLOWANCE' };
  }
  return { ...base, billingClass: 'OVERAGE', billingStatus: 'UNBILLED', reason: 'OVER_ALLOWANCE' };
}

// ── Module 56: remarketing, in credits ──

export type CreditPlan =
  | { kind: 'PENDING'; reason: 'NO_PLAN' | 'NOT_CONFIGURED' | 'NO_CLASSIFICATION' }
  | { kind: 'CUSTOM'; charge: Charge }
  | { kind: 'CREDITS'; credits: number; fallback: Charge };

type CreditBillingTask = Pick<Task, 'id' | 'agencyId' | 'type' | 'complexity' | 'rush' | 'billableUnits' | 'creditUnits'>;

/** Before a remarketing completion is saved: how it will be billed. Catches up the agency's credits first. */
export async function planCreditBilling(db: Db, task: CreditBillingTask, serviceClass: ServiceClass | null, now: Date, timeZone?: string): Promise<CreditPlan> {
  const terms = await creditTerms(db, task.agencyId);
  if (!terms) return { kind: 'PENDING', reason: 'NO_PLAN' };
  if (terms.monthly === null) return { kind: 'PENDING', reason: 'NOT_CONFIGURED' };
  await syncCredits(db, task.agencyId, now, timeZone);
  const need = creditsNeeded(task, serviceClass);
  if (need.kind === 'UNCLASSIFIED') return { kind: 'PENDING', reason: 'NO_CLASSIFICATION' };
  const charge = await priceOverage(db, task, serviceClass);
  return need.kind === 'CUSTOM' ? { kind: 'CUSTOM', charge } : { kind: 'CREDITS', credits: need.credits, fallback: charge };
}

/**
 * Inside the completion's transaction: uses the credits, or records an
 * overage (not enough credits, or Complex / Custom), or leaves it pending
 * (no classification). Whatever isn't used is given back.
 */
export async function settleCreditBilling(tx: Prisma.TransactionClient, task: CreditBillingTask, plan: CreditPlan, period: string, now: Date, actorId: string | null) {
  const base = { billingPeriod: period, creditsReserved: null, creditsUsed: null };
  if (plan.kind === 'CREDITS' && await useCredits(tx, task, plan.credits, now, actorId)) {
    return {
      data: { ...base, billingClass: 'INCLUDED' as BillingClass, billingStatus: 'NOT_APPLICABLE' as BillingStatus, creditsUsed: plan.credits, ...chargeFields(null) },
      reason: 'CREDITS' as BillingReason, charge: null, credits: { used: plan.credits },
    };
  }
  // useCredits gives back what it held when there are not enough; otherwise give it back here.
  const released = plan.kind === 'CREDITS' ? 0 : await releaseCredits(tx, task, now, actorId);
  if (plan.kind === 'PENDING') {
    return { data: { ...base, billingClass: null, billingStatus: null, ...chargeFields(null) }, reason: plan.reason as BillingReason, charge: null, credits: released ? { released } : null };
  }
  const charge = plan.kind === 'CUSTOM' ? plan.charge : plan.fallback;
  return {
    data: { ...base, billingClass: 'OVERAGE' as BillingClass, billingStatus: 'UNBILLED' as BillingStatus, ...chargeFields(charge) },
    reason: (plan.kind === 'CUSTOM' ? 'CUSTOM' : 'NO_CREDITS') as BillingReason, charge,
    credits: plan.kind === 'CREDITS' ? { short: plan.credits } : released ? { released } : null,
  };
}

/** The billing month a completion counts toward, in the Desk time zone. */
export function completionPeriod(completedAt: Date, timeZone: string): string {
  return billingPeriodOf(completedAt, timeZone);
}

/**
 * Classifies completed work that was left unclassified (no plan or no
 * allowance at the time), oldest completion first, in the month it was
 * completed. Run after allowances are configured (D1). Returns how many
 * tasks were classified; those still without an allowance stay pending.
 */
export async function classifyPendingBilling(db: Db, opts: { agencyId?: string } = {}): Promise<{ classified: number; stillPending: number }> {
  const pending = await db.task.findMany({
    where: {
      AND: [
        BILLING_UNCLASSIFIED,
        { status: 'COMPLETED', nonBillable: false, billingPeriod: { not: null } },
        opts.agencyId ? { agencyId: opts.agencyId } : {},
      ],
    },
    orderBy: { completedAt: 'asc' },
  });
  let classified = 0;
  const now = new Date();
  for (const task of pending) {
    if (isCreditWork(task)) {
      if (await classifyCreditWork(db, task, now)) classified++;
      continue;
    }
    const decision = await decideBilling(db, task, task.billingPeriod!);
    if (!decision.billingClass) continue;
    // Module 55: priced with the classification recorded at completion (the current one for work completed before then).
    const serviceClass = task.billedServiceClass ?? await classNow(db, task);
    const charge = decision.billingClass === 'OVERAGE' ? await priceOverage(db, task, serviceClass) : null;
    // Only if still unclassified, so a concurrent run cannot classify it twice.
    const { count } = await db.task.updateMany({
      where: { AND: [{ id: task.id }, BILLING_UNCLASSIFIED] },
      data: { billingClass: decision.billingClass, billingStatus: decision.billingStatus, billedServiceClass: serviceClass, ...chargeFields(charge) },
    });
    if (count !== 1) {
      await giveBack(db, task.agencyId, task.billingPeriod!, task.serviceCategory ?? 'SERVICE', decision.consumed);
      continue;
    }
    classified++;
    await recordAudit(db, {
      actor: null, action: 'task.billing_classified', entityType: 'Task', entityId: task.id, agencyId: task.agencyId,
      metadata: { reference: task.reference, period: task.billingPeriod, class: decision.billingClass, reason: decision.reason, late: true, ...(charge ? { pricing: charge.pricing } : {}) },
    });
  }
  return { classified, stillPending: pending.length - classified };
}

/** Pending remarketing, settled in credits now that it can be: credits available now, or an overage. */
async function classifyCreditWork(db: Db, task: Task, now: Date): Promise<boolean> {
  const serviceClass = task.billedServiceClass ?? await classNow(db, task);
  const plan = await planCreditBilling(db, task, serviceClass, now);
  if (plan.kind === 'PENDING') return false;
  const STALE = new Error('stale');
  try {
    await db.$transaction(async (tx) => {
      const settled = await settleCreditBilling(tx, task, plan, task.billingPeriod!, now, null);
      // Only if still unclassified, so a concurrent run cannot classify it twice (and its credits roll back).
      const { count } = await tx.task.updateMany({ where: { AND: [{ id: task.id }, BILLING_UNCLASSIFIED] }, data: { ...settled.data, billedServiceClass: serviceClass } });
      if (count !== 1) throw STALE;
      await recordAudit(tx, {
        actor: null, action: 'task.billing_classified', entityType: 'Task', entityId: task.id, agencyId: task.agencyId,
        metadata: {
          reference: task.reference, period: task.billingPeriod, class: settled.data.billingClass, reason: settled.reason, late: true,
          ...(settled.charge ? { pricing: settled.charge.pricing } : {}), ...(settled.credits ? { credits: settled.credits } : {}),
        },
      });
    }, { timeout: 20_000, maxWait: 10_000 });
    return true;
  } catch (err) {
    if (err === STALE || (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034')) return false;
    throw err;
  }
}
