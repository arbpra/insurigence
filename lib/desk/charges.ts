/**
 * Module 55: the overage charge, recorded when work is classified as an
 * overage (at completion, or later once the agency has an allowance). Priced
 * from the price list as it is then and kept on the task, so a later price
 * change never alters a recorded charge. Approving, adjusting or waiving it is
 * Module 58; invoicing stays out of scope (Q6).
 *
 * Never charged: work that isn't an overage. That includes subtasks, QA reviews
 * and follow-ups (non-billable from creation) and corrections of our own work,
 * which happen on the same request (a QA return or a reopening), so it is
 * charged once.
 */
import type { PrismaClient, Prisma, ServiceClass, Task } from '@prisma/client';
import { accountClassOf } from './classification';
import { priceCharge, type Charge, type PriceLine } from './pricing';

type Db = PrismaClient | Prisma.TransactionClient;

export const PRICE_LINE_SELECT = {
  id: true, taskTypes: true, basis: true, lowCents: true, highCents: true, lowIsFrom: true, highIsFrom: true,
  rushPercent: true, isActive: true, planPrices: { select: { planId: true, lowCents: true, highCents: true } },
} as const;

export async function loadPriceLines(db: Db): Promise<PriceLine[]> {
  return db.deskPrice.findMany({ where: { isActive: true }, select: PRICE_LINE_SELECT, orderBy: { sortOrder: 'asc' } });
}

/** The classification that applies now: the request's own, else its account's. */
export async function classNow(db: Db, task: Pick<Task, 'serviceClass' | 'insuredId'>): Promise<ServiceClass | null> {
  return task.serviceClass ?? accountClassOf(db, task.insuredId);
}

type ChargeTask = Pick<Task, 'agencyId' | 'type' | 'complexity' | 'rush' | 'billableUnits'>;

/** Prices one overage for the agency's plan. */
export async function priceOverage(db: Db, task: ChargeTask, serviceClass: ServiceClass | null): Promise<Charge> {
  const [lines, agencyPlan] = await Promise.all([
    loadPriceLines(db),
    db.agencyDeskPlan.findUnique({ where: { agencyId: task.agencyId }, select: { planId: true } }),
  ]);
  return priceCharge(lines, task, serviceClass, agencyPlan?.planId ?? null);
}

/**
 * The task fields a charge sets; null clears them (not an overage, or reopened).
 * Module 58: a charge recorded is pending approval; any earlier decision goes with it.
 */
export function chargeFields(charge: Charge | null) {
  return {
    chargePricing: charge?.pricing ?? null,
    chargePriceId: charge?.priceId ?? null,
    chargeUnitCents: charge?.unitCents ?? null,
    chargeCents: charge?.cents ?? null,
    chargeApproval: charge ? 'PENDING' as const : null,
    chargeFinalCents: null,
    chargeReductionCents: null,
    chargeDecidedAt: null,
    chargeDecidedById: null,
  };
}

/** Module 58: the review steps, cleared when a request is reopened (its next completion is reviewed afresh). */
export const CLEARED_CHARGE_REVIEW = { chargeFlaggedAt: null, chargeVerifiedAt: null, chargeReviewedAt: null } as const;
