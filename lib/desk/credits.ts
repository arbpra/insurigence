/**
 * Module 56: the remarketing credit ledger (client, 24 Nov 2026).
 *
 *  - Issued monthly: the plan's credits (or the agency's own), topped up only
 *    to the maximum balance. The balance counts every credit not yet used or
 *    expired, reserved ones included, so starting work makes no room for more.
 *  - Expire 90 days after they are issued; the oldest are used first.
 *  - A remarketing request takes 1 credit for small commercial and 3 for
 *    middle-market (per unit), or the number set on the request. Complex /
 *    Custom takes none: it is priced individually.
 *  - Reserved when work begins, used on completion, released on cancellation.
 *    Without enough credits nothing is reserved and the work goes ahead as an
 *    overage, charged at the remarketing price (client decision, 1 Dec 2026).
 *    A request never mixes credits and a charge.
 *  - Every movement is an entry: issued, added, removed, reserved, released,
 *    used, unused (reopened), expired.
 *
 * Issuing and expiring are caught up whenever an agency's credits are read or
 * moved, and by the scheduled run, so no month is missed if a run is.
 */
import { Prisma, type CreditEntryKind, type PrismaClient, type ServiceClass, type Task } from '@prisma/client';
import { DeskAccessError } from './access';
import { billingPeriodOf } from './billing';
import { loadBusinessCalendar, zonedInstant } from './business-time';

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

export const CREDIT_LIFE_DAYS = 90;
const DAY = 86_400_000;
/** Credits a request takes per unit, by classification. Complex / Custom: none, priced individually. */
export const CREDITS_BY_CLASS: Partial<Record<ServiceClass, number>> = { SMALL_COMMERCIAL: 1, MIDDLE_MARKET: 3 };
/** The most credits one request may be set to take. */
export const MAX_CREDIT_UNITS = 50;
/** The most credits one adjustment may add or remove. */
export const MAX_CREDIT_ADJUSTMENT = 100;
/** Months caught up at once, if issuing has not run for a long time. */
const MAX_CATCH_UP = 24;

const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 };
const CHANGED = 'The credits changed while this was saved. Try again.';

/** Work counted in credits: billable remarketing. Subtasks and follow-ups are non-billable. */
export const isCreditWork = (task: Pick<Task, 'serviceCategory' | 'nonBillable'>) => task.serviceCategory === 'REMARKETING' && !task.nonBillable;

export type CreditNeed = { kind: 'CREDITS'; credits: number } | { kind: 'CUSTOM' } | { kind: 'UNCLASSIFIED' };

/** How many credits a request takes. Pure. */
export function creditsNeeded(task: Pick<Task, 'creditUnits' | 'billableUnits'>, serviceClass: ServiceClass | null): CreditNeed {
  if (task.creditUnits !== null && task.creditUnits !== undefined) return { kind: 'CREDITS', credits: task.creditUnits };
  if (serviceClass === 'COMPLEX_CUSTOM') return { kind: 'CUSTOM' };
  const per = serviceClass ? CREDITS_BY_CLASS[serviceClass] : undefined;
  if (!per) return { kind: 'UNCLASSIFIED' };
  return { kind: 'CREDITS', credits: per * Math.max(1, task.billableUnits) };
}

export interface CreditTerms {
  /** Credits a month; null = not set up. */
  monthly: number | null;
  /** The most the agency may hold; null = no maximum set. */
  cap: number | null;
  startsOn: Date;
}

/** The agency's credits under its plan, its own overriding the plan's. Null: no plan. */
export async function creditTerms(db: Db | Tx, agencyId: string): Promise<CreditTerms | null> {
  const p = await db.agencyDeskPlan.findUnique({
    where: { agencyId },
    select: { startsOn: true, monthlyCreditsOverride: true, maxCreditBalanceOverride: true, plan: { select: { monthlyCredits: true, maxCreditBalance: true } } },
  });
  if (!p) return null;
  return { monthly: p.monthlyCreditsOverride ?? p.plan.monthlyCredits, cap: p.maxCreditBalanceOverride ?? p.plan.maxCreditBalance, startsOn: p.startsOn };
}

/** The months after `from` up to `to`, both "YYYY-MM". Pure. */
export function monthsAfter(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  for (;;) {
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    const p = `${y}-${String(m).padStart(2, '0')}`;
    if (p > to) return out;
    out.push(p);
  }
}

const entry = (tx: Tx, data: { agencyId: string; lotId: string; kind: CreditEntryKind; units: number; at: Date; taskId?: string | null; actorId?: string | null; reason?: string | null }) =>
  tx.deskCreditEntry.create({ data: { ...data, taskId: data.taskId ?? null, actorId: data.actorId ?? null, reason: data.reason ?? null } });

function transact<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.$transaction(fn, TX_OPTIONS).catch((err) => {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') throw new DeskAccessError(409, CHANGED);
    throw err;
  });
}

/** Expires what is left in lots whose 90 days ended by `at`. */
async function expireLots(db: Db, agencyId: string, at: Date): Promise<number> {
  const lots = await db.deskCreditLot.findMany({ where: { agencyId, expiresAt: { lte: at }, available: { gt: 0 } }, select: { id: true, available: true, expiresAt: true } });
  let expired = 0;
  for (const lot of lots) {
    await transact(db, async (tx) => {
      // Only if nothing moved since it was read.
      const { count } = await tx.deskCreditLot.updateMany({ where: { id: lot.id, available: lot.available }, data: { available: 0, expired: { increment: lot.available } } });
      if (count !== 1) return;
      await entry(tx, { agencyId, lotId: lot.id, kind: 'EXPIRED', units: lot.available, at: lot.expiresAt });
      expired += lot.available;
    });
  }
  return expired;
}

/** Credits not yet used or expired, reserved included: what the maximum applies to. */
async function balance(db: Db | Tx, agencyId: string): Promise<number> {
  const s = await db.deskCreditLot.aggregate({ where: { agencyId }, _sum: { available: true, reserved: true } });
  return (s._sum.available ?? 0) + (s._sum.reserved ?? 0);
}

/**
 * Catches up an agency's credits: each month's issue, from its first month on
 * the ledger (or its plan's first month) to now, and expiries as they fell.
 * Safe to run at any time and at once from two places: a month is issued once.
 */
export async function syncCredits(db: Db, agencyId: string, now = new Date(), timeZone?: string): Promise<{ issued: number; expired: number }> {
  const tz = timeZone ?? (await loadBusinessCalendar(db)).timeZone;
  const terms = await creditTerms(db, agencyId);
  let issued = 0;
  let expired = 0;
  if (terms && terms.monthly !== null && terms.startsOn <= now) {
    const current = billingPeriodOf(now, tz);
    const first = billingPeriodOf(terms.startsOn, tz);
    const last = await db.deskCreditLot.findFirst({ where: { agencyId, kind: 'MONTHLY' }, orderBy: { period: 'desc' }, select: { period: true } });
    // A new ledger starts with this month (or the plan's first): earlier months are not issued after the fact.
    const months = last?.period ? monthsAfter(last.period, current) : [current > first ? current : first];
    for (const period of months.slice(-MAX_CATCH_UP)) {
      const issuedAt = zonedInstant(`${period}-01`, 0, tz);
      expired += await expireLots(db, agencyId, issuedAt);
      const key = `monthly:${agencyId}:${period}`;
      if (await db.deskCreditLot.findUnique({ where: { key }, select: { id: true } })) continue;
      try {
        await transact(db, async (tx) => {
          const room = terms.cap === null ? terms.monthly! : Math.max(0, terms.cap - await balance(tx, agencyId));
          const units = Math.max(0, Math.min(terms.monthly!, room));
          const lot = await tx.deskCreditLot.create({
            data: { key, agencyId, kind: 'MONTHLY', period, issuedAt, expiresAt: new Date(issuedAt.getTime() + CREDIT_LIFE_DAYS * DAY), entitled: terms.monthly!, issued: units, available: units },
          });
          await entry(tx, { agencyId, lotId: lot.id, kind: 'ISSUED', units, at: issuedAt });
          issued += units;
        });
      } catch (err) {
        // Issued meanwhile by another run.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue;
        throw err;
      }
    }
  }
  expired += await expireLots(db, agencyId, now);
  return { issued, expired };
}

/** Every agency on a plan, for the scheduled run. */
export async function syncAllCredits(db: Db, now = new Date()): Promise<{ agencies: number; issued: number; expired: number }> {
  const tz = (await loadBusinessCalendar(db)).timeZone;
  const plans = await db.agencyDeskPlan.findMany({ select: { agencyId: true } });
  let issued = 0;
  let expired = 0;
  for (const p of plans) {
    const r = await syncCredits(db, p.agencyId, now, tz);
    issued += r.issued;
    expired += r.expired;
  }
  return { agencies: plans.length, issued, expired };
}

// ── A request's credits (inside the request's own transaction) ──

type CreditTask = Pick<Task, 'id' | 'agencyId'>;

/** What the ledger holds for a request, lot by lot. */
async function holdings(tx: Tx, taskId: string): Promise<Map<string, { reserved: number; used: number }>> {
  const rows = await tx.deskCreditEntry.findMany({ where: { taskId }, select: { lotId: true, kind: true, units: true } });
  const out = new Map<string, { reserved: number; used: number }>();
  for (const r of rows) {
    const h = out.get(r.lotId) ?? out.set(r.lotId, { reserved: 0, used: 0 }).get(r.lotId)!;
    if (r.kind === 'RESERVED') h.reserved += r.units;
    if (r.kind === 'RELEASED') h.reserved -= r.units;
    if (r.kind === 'USED') { h.reserved -= r.units; h.used += r.units; }
    if (r.kind === 'UNUSED') { h.reserved += r.units; h.used -= r.units; }
  }
  return out;
}

const changed = () => new DeskAccessError(409, CHANGED);

/** Reserves `credits`, oldest first, all or none. False: not enough available. */
export async function reserveCredits(tx: Tx, task: CreditTask, credits: number, now: Date, actorId: string | null): Promise<boolean> {
  if (credits <= 0) return false;
  const lots = await tx.deskCreditLot.findMany({
    where: { agencyId: task.agencyId, expiresAt: { gt: now }, available: { gt: 0 } },
    orderBy: [{ expiresAt: 'asc' }, { issuedAt: 'asc' }], select: { id: true, available: true },
  });
  if (lots.reduce((s, l) => s + l.available, 0) < credits) return false;
  let left = credits;
  for (const lot of lots) {
    if (!left) break;
    const k = Math.min(lot.available, left);
    const { count } = await tx.deskCreditLot.updateMany({ where: { id: lot.id, available: { gte: k } }, data: { available: { decrement: k }, reserved: { increment: k } } });
    if (count !== 1) throw changed();
    await entry(tx, { agencyId: task.agencyId, lotId: lot.id, taskId: task.id, kind: 'RESERVED', units: k, at: now, actorId });
    left -= k;
  }
  return true;
}

/** Gives back what a request has reserved; credits whose 90 days have passed expire instead. Returns how many. */
export async function releaseCredits(tx: Tx, task: CreditTask, now: Date, actorId: string | null): Promise<number> {
  let released = 0;
  for (const [lotId, h] of await holdings(tx, task.id)) {
    if (h.reserved <= 0) continue;
    const lot = await tx.deskCreditLot.findUnique({ where: { id: lotId }, select: { expiresAt: true } });
    if (!lot) continue;
    const over = lot.expiresAt <= now;
    const { count } = await tx.deskCreditLot.updateMany({
      where: { id: lotId, reserved: { gte: h.reserved } },
      data: { reserved: { decrement: h.reserved }, ...(over ? { expired: { increment: h.reserved } } : { available: { increment: h.reserved } }) },
    });
    if (count !== 1) throw changed();
    await entry(tx, { agencyId: task.agencyId, lotId, taskId: task.id, kind: 'RELEASED', units: h.reserved, at: now, actorId });
    if (over) await entry(tx, { agencyId: task.agencyId, lotId, taskId: task.id, kind: 'EXPIRED', units: h.reserved, at: now });
    released += h.reserved;
  }
  return released;
}

/**
 * Uses `credits` for completed work: what it reserved, if that is the number
 * it takes now; otherwise its reservation is given back and the number taken
 * afresh. False: not enough, nothing used and nothing left reserved.
 */
export async function useCredits(tx: Tx, task: CreditTask, credits: number, now: Date, actorId: string | null): Promise<boolean> {
  let held = [...(await holdings(tx, task.id)).values()].reduce((s, h) => s + Math.max(0, h.reserved), 0);
  if (held !== credits) {
    if (held) await releaseCredits(tx, task, now, actorId);
    if (!(await reserveCredits(tx, task, credits, now, actorId))) return false;
    held = credits;
  }
  for (const [lotId, h] of await holdings(tx, task.id)) {
    if (h.reserved <= 0) continue;
    const { count } = await tx.deskCreditLot.updateMany({ where: { id: lotId, reserved: { gte: h.reserved } }, data: { reserved: { decrement: h.reserved }, used: { increment: h.reserved } } });
    if (count !== 1) throw changed();
    await entry(tx, { agencyId: task.agencyId, lotId, taskId: task.id, kind: 'USED', units: h.reserved, at: now, actorId });
  }
  return true;
}

/** Work reopened after it used credits: they are reserved for it again. Returns how many. */
export async function unuseCredits(tx: Tx, task: CreditTask, now: Date, actorId: string | null): Promise<number> {
  let back = 0;
  for (const [lotId, h] of await holdings(tx, task.id)) {
    if (h.used <= 0) continue;
    const { count } = await tx.deskCreditLot.updateMany({ where: { id: lotId, used: { gte: h.used } }, data: { used: { decrement: h.used }, reserved: { increment: h.used } } });
    if (count !== 1) throw changed();
    await entry(tx, { agencyId: task.agencyId, lotId, taskId: task.id, kind: 'UNUSED', units: h.used, at: now, actorId });
    back += h.used;
  }
  return back;
}

// ── Adjustments ──

/** Adds credits (a new lot, 90 days) or removes available ones, oldest first. */
export async function adjustCreditLots(db: Db, agencyId: string, units: number, reason: string, actorId: string, now = new Date()) {
  return transact(db, async (tx) => {
    if (units > 0) {
      const lot = await tx.deskCreditLot.create({
        data: {
          key: `adjust:${agencyId}:${now.getTime()}:${Math.random().toString(36).slice(2, 8)}`, agencyId, kind: 'ADJUSTMENT', period: null,
          issuedAt: now, expiresAt: new Date(now.getTime() + CREDIT_LIFE_DAYS * DAY), issued: units, available: units,
        },
      });
      await entry(tx, { agencyId, lotId: lot.id, kind: 'ADDED', units, at: now, actorId, reason });
      return units;
    }
    const lots = await tx.deskCreditLot.findMany({
      where: { agencyId, expiresAt: { gt: now }, available: { gt: 0 } }, orderBy: [{ expiresAt: 'asc' }, { issuedAt: 'asc' }], select: { id: true, available: true },
    });
    const free = lots.reduce((s, l) => s + l.available, 0);
    if (free < -units) throw new DeskAccessError(409, free ? `Only ${free} credit${free === 1 ? ' is' : 's are'} available to remove.` : 'There are no available credits to remove.');
    let left = -units;
    for (const lot of lots) {
      if (!left) break;
      const k = Math.min(lot.available, left);
      const { count } = await tx.deskCreditLot.updateMany({ where: { id: lot.id, available: { gte: k } }, data: { available: { decrement: k }, removed: { increment: k } } });
      if (count !== 1) throw changed();
      await entry(tx, { agencyId, lotId: lot.id, kind: 'REMOVED', units: k, at: now, actorId, reason });
      left -= k;
    }
    return units;
  });
}

// ── Totals ──

export interface CreditTotals { issued: number; adjusted: number; available: number; reserved: number; used: number; expired: number }

/** The agency's totals since its ledger began. Adjusted is added less removed. */
export async function creditTotals(db: Db | Tx, agencyId: string): Promise<CreditTotals> {
  const [monthly, added, all] = await Promise.all([
    db.deskCreditLot.aggregate({ where: { agencyId, kind: 'MONTHLY' }, _sum: { issued: true } }),
    db.deskCreditLot.aggregate({ where: { agencyId, kind: 'ADJUSTMENT' }, _sum: { issued: true } }),
    db.deskCreditLot.aggregate({ where: { agencyId }, _sum: { available: true, reserved: true, used: true, expired: true, removed: true } }),
  ]);
  return {
    issued: monthly._sum.issued ?? 0,
    adjusted: (added._sum.issued ?? 0) - (all._sum.removed ?? 0),
    available: all._sum.available ?? 0,
    reserved: all._sum.reserved ?? 0,
    used: all._sum.used ?? 0,
    expired: all._sum.expired ?? 0,
  };
}
