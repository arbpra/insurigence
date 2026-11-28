/**
 * Module 54: the plan catalogue. Plans, monthly prices, managed accounts,
 * monthly allowances, remarketing credits and their maximum balance, and the
 * one-time implementation fee (client, 24 Nov 2026, plan detail D1).
 *
 * Seen by positions with `billing.prices` or `plans.manage` (prices only with
 * `billing.prices`); changed only by those with both, the CEO / authorised
 * administrators by default (canChangePlan). An agency's own price,
 * allowances, credits and fee are part of its setup (lib/desk/agency-setup.ts).
 *
 * Audit entries name the fields that changed; amounts are left out, so the
 * audit log never shows a price to someone who may not see prices.
 */
import { Prisma, type PrismaClient, type ServiceCategory } from '@prisma/client';
import { can, DeskAccessError, isObjectId, type DeskScope, type GuardContext } from './access';
import { assertDeskPlatform, canChangePlan } from './agency-setup';
import { recordAudit } from './audit';
import { classifyPendingBilling } from './billing-capture';
import { CLIENT_PLAN_FIGURES } from './defaults';
import { PLAN_CATEGORIES, PLAN_LIMITS } from './plan-view';

type Db = PrismaClient;

const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 };
const bad = (message: string) => new DeskAccessError(400, message);
const conflict = (message: string) => new DeskAccessError(409, message);
const CHANGED_ELSEWHERE = 'Someone else just changed this plan. Reload to see their changes, then try again.';
const VIEW: readonly ('plans.manage' | 'billing.prices')[] = ['plans.manage', 'billing.prices'];

type AllowanceRow = { category: ServiceCategory; monthlyUnits: number | null };

// ── Reading ──

const PLAN_INCLUDE = { allowances: { select: { category: true, monthlyUnits: true } }, _count: { select: { agencies: true } } } as const;
type PlanRow = Prisma.DeskPlanGetPayload<{ include: typeof PLAN_INCLUDE }>;

function planView(p: PlanRow, prices: boolean) {
  const money = (v: bigint | null) => (!prices || v === null ? null : Number(v));
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    monthlyPriceCents: money(p.monthlyPriceCents),
    priceIsStartingAt: p.priceIsStartingAt,
    managedAccounts: p.managedAccounts,
    allowances: PLAN_CATEGORIES.flatMap((c) => p.allowances.filter((a) => a.category === c)),
    monthlyCredits: p.monthlyCredits,
    maxCreditBalance: p.maxCreditBalance,
    implementationFeeCents: money(p.implementationFeeCents),
    isActive: p.isActive,
    sortOrder: p.sortOrder,
    agencies: p._count.agencies,
    version: p.updatedAt.toISOString(),
  };
}

export type PlanView = ReturnType<typeof planView>;

/** Every plan, offered or not, in their order. */
export async function getPlans(db: Db, scope: DeskScope) {
  assertDeskPlatform(scope, VIEW);
  const prices = can(scope, 'billing.prices');
  const rows = await db.deskPlan.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: PLAN_INCLUDE });
  return { canEdit: canChangePlan(scope), showsPrices: prices, plans: rows.map((p) => planView(p, prices)) };
}

// ── Validation ──

function whole(value: unknown, field: string, max: number): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) throw bad(`${field} must be a whole number from 0 to ${max.toLocaleString('en-US')}.`);
  return value;
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim()) throw bad(`${field} is required.`);
  const t = value.trim().replace(/\s+/g, ' ');
  if (t.length > max) throw bad(`${field} must be ${max} characters or fewer.`);
  return t;
}

/** The whole set: a category left out has no allowance configured. monthlyUnits null = unlimited. */
export function parsePlanAllowances(value: unknown): AllowanceRow[] {
  if (!Array.isArray(value)) throw bad('Allowances must be a list.');
  const seen = new Set<string>();
  return value.map((row) => {
    const { category, monthlyUnits } = (row ?? {}) as { category?: unknown; monthlyUnits?: unknown };
    if (category === 'REMARKETING') throw bad('Remarketing is counted in credits: set the monthly credits instead.');
    if (!PLAN_CATEGORIES.includes(category as ServiceCategory)) throw bad('Unknown service in the allowances.');
    if (seen.has(category as string)) throw bad('Each service can have only one allowance.');
    seen.add(category as string);
    return { category: category as ServiceCategory, monthlyUnits: whole(monthlyUnits, 'A monthly allowance', PLAN_LIMITS.units) };
  });
}

/** Credits beyond the maximum balance are never issued, so a maximum below the monthly credits is a mistake. */
export function checkCredits(monthly: number | null, max: number | null): void {
  if (monthly !== null && max !== null && max < monthly) throw bad('The maximum credit balance can\'t be lower than the monthly credits.');
}

interface PlanFields {
  name?: string;
  monthlyPriceCents?: bigint;
  priceIsStartingAt?: boolean;
  managedAccounts?: number | null;
  monthlyCredits?: number | null;
  maxCreditBalance?: number | null;
  implementationFeeCents?: bigint | null;
  isActive?: boolean;
  sortOrder?: number;
}

/** The fields present in `body`, checked. */
function parseFields(body: Record<string, unknown>): { data: PlanFields; allowances: AllowanceRow[] | undefined } {
  const data: PlanFields = {};
  if (body.name !== undefined) data.name = text(body.name, 'The plan name', 80);
  if (body.monthlyPriceCents !== undefined) {
    const price = whole(body.monthlyPriceCents, 'The monthly price', PLAN_LIMITS.priceCents);
    if (price === null) throw bad('The monthly price is required.');
    data.monthlyPriceCents = BigInt(price);
  }
  if (body.priceIsStartingAt !== undefined) {
    if (typeof body.priceIsStartingAt !== 'boolean') throw bad('"Priced per agency" must be true or false.');
    data.priceIsStartingAt = body.priceIsStartingAt;
  }
  if (body.managedAccounts !== undefined) data.managedAccounts = whole(body.managedAccounts, 'Managed accounts', PLAN_LIMITS.units);
  if (body.monthlyCredits !== undefined) data.monthlyCredits = whole(body.monthlyCredits, 'Monthly credits', PLAN_LIMITS.credits);
  if (body.maxCreditBalance !== undefined) data.maxCreditBalance = whole(body.maxCreditBalance, 'The maximum credit balance', PLAN_LIMITS.credits);
  if (body.implementationFeeCents !== undefined) {
    const fee = whole(body.implementationFeeCents, 'The implementation fee', PLAN_LIMITS.priceCents);
    data.implementationFeeCents = fee === null ? null : BigInt(fee);
  }
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== 'boolean') throw bad('"Offered" must be true or false.');
    data.isActive = body.isActive;
  }
  if (body.sortOrder !== undefined) {
    const order = whole(body.sortOrder, 'The order', 9_999);
    if (order === null) throw bad('The order is required.');
    data.sortOrder = order;
  }
  return { data, allowances: body.allowances === undefined ? undefined : parsePlanAllowances(body.allowances) };
}

const units = (rows: AllowanceRow[]) =>
  JSON.stringify([...rows].sort((a, b) => a.category.localeCompare(b.category)).map((r) => [r.category, r.monthlyUnits]));

// ── Changing ──

async function refuse(db: Db, scope: DeskScope, ctx: GuardContext, op: string, entityId: string | null): Promise<never> {
  await recordAudit(db, {
    actor: { id: scope.userId, role: scope.role }, action: 'access.denied', entityType: 'DeskPlan', entityId,
    metadata: { scope: scope.kind, op, needs: ['plans.manage', 'billing.prices'] }, ip: ctx.ip, userAgent: ctx.userAgent,
  });
  throw new DeskAccessError(403, 'Your position does not allow changing plans or their prices.');
}

async function inTransaction<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await db.$transaction(fn, TX_OPTIONS);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') throw conflict(CHANGED_ELSEWHERE);
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw conflict('A plan with that code already exists.');
    throw err;
  }
}

/** Plans an agency is on need their completed, still unclassified work looked at again once allowances change. */
async function reclassifyAgencies(db: Db, planId: string): Promise<number> {
  const agencies = await db.agencyDeskPlan.findMany({ where: { planId }, select: { agencyId: true } });
  let classified = 0;
  for (const a of agencies) classified += (await classifyPendingBilling(db, { agencyId: a.agencyId })).classified;
  return classified;
}

/** Body: { code, name, monthlyPriceCents, …the fields of updatePlan }. */
export async function createPlan(db: Db, scope: DeskScope, body: Record<string, unknown>, ctx: GuardContext = {}) {
  assertDeskPlatform(scope, VIEW);
  if (!canChangePlan(scope)) return refuse(db, scope, ctx, 'create-plan', null);
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  if (!/^[A-Z][A-Z0-9_]{1,29}$/.test(code)) throw bad('The code must be 2 to 30 capital letters, digits or underscores, starting with a letter (for example CUSTOM_ACME).');
  if (body.name === undefined) throw bad('The plan name is required.');
  if (body.monthlyPriceCents === undefined) throw bad('The monthly price is required.');
  const { data, allowances = [] } = parseFields(body);
  checkCredits(data.monthlyCredits ?? null, data.maxCreditBalance ?? null);
  if (await db.deskPlan.findUnique({ where: { code }, select: { id: true } })) throw conflict('A plan with that code already exists.');
  const sortOrder = data.sortOrder ?? ((await db.deskPlan.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ?? 0) + 1;

  const plan = await inTransaction(db, async (tx) => {
    const created = await tx.deskPlan.create({
      data: {
        code, name: data.name!, monthlyPriceCents: data.monthlyPriceCents!, priceIsStartingAt: data.priceIsStartingAt ?? false,
        managedAccounts: data.managedAccounts ?? null, monthlyCredits: data.monthlyCredits ?? null, maxCreditBalance: data.maxCreditBalance ?? null,
        implementationFeeCents: data.implementationFeeCents ?? null, isActive: data.isActive ?? true, sortOrder,
      },
    });
    if (allowances.length) await tx.deskPlanAllowance.createMany({ data: allowances.map((a) => ({ planId: created.id, ...a })) });
    await recordAudit(tx, {
      actor: { id: scope.userId, role: scope.role }, action: 'plan.created', entityType: 'DeskPlan', entityId: created.id,
      metadata: { code, allowances: allowances.length }, ip: ctx.ip, userAgent: ctx.userAgent,
    });
    return created;
  });
  return { plan: planView(await db.deskPlan.findUniqueOrThrow({ where: { id: plan.id }, include: PLAN_INCLUDE }), true), notices: [] as string[] };
}

/**
 * Body: any of { version, name, monthlyPriceCents, priceIsStartingAt,
 * managedAccounts, allowances (the whole set), monthlyCredits,
 * maxCreditBalance, implementationFeeCents, isActive, sortOrder }. Only the
 * fields present change. The code never changes: other records refer to it.
 */
export async function updatePlan(db: Db, scope: DeskScope, planId: string, body: Record<string, unknown>, ctx: GuardContext = {}) {
  assertDeskPlatform(scope, VIEW);
  if (!isObjectId(planId)) throw new DeskAccessError(404, 'Not found');
  if (!canChangePlan(scope)) return refuse(db, scope, ctx, 'update-plan', planId);
  const current = await db.deskPlan.findUnique({ where: { id: planId }, include: PLAN_INCLUDE });
  if (!current) throw new DeskAccessError(404, 'Not found');
  if (body.code !== undefined && body.code !== current.code) throw bad('A plan\'s code can\'t be changed.');
  if (body.version !== undefined && body.version !== current.updatedAt.toISOString()) throw conflict(CHANGED_ELSEWHERE);

  const { data, allowances } = parseFields(body);
  const changed = (Object.keys(data) as (keyof PlanFields)[]).filter((k) => data[k] !== (current[k] ?? null));
  const allowancesChanged = allowances !== undefined && units(allowances) !== units(current.allowances);
  if (allowancesChanged) changed.push('allowances' as keyof PlanFields);
  checkCredits(data.monthlyCredits !== undefined ? data.monthlyCredits : current.monthlyCredits, data.maxCreditBalance !== undefined ? data.maxCreditBalance : current.maxCreditBalance);
  const notices: string[] = [];
  if (!changed.length) return { plan: planView(current, true), notices: ['Nothing has changed.'] };

  await inTransaction(db, async (tx) => {
    // Optimistic: only the version loaded may be changed.
    const saved = await tx.deskPlan.updateMany({ where: { id: planId, updatedAt: current.updatedAt }, data: { ...data, updatedAt: new Date() } });
    if (!saved.count) throw conflict(CHANGED_ELSEWHERE);
    if (allowancesChanged) {
      await tx.deskPlanAllowance.deleteMany({ where: { planId } });
      if (allowances!.length) await tx.deskPlanAllowance.createMany({ data: allowances!.map((a) => ({ planId, ...a })) });
    }
    await recordAudit(tx, {
      actor: { id: scope.userId, role: scope.role }, action: 'plan.changed', entityType: 'DeskPlan', entityId: planId,
      metadata: { code: current.code, changed, agencies: current._count.agencies }, ip: ctx.ip, userAgent: ctx.userAgent,
    });
  });

  if (current._count.agencies) {
    notices.push(`${current._count.agencies === 1 ? '1 agency is' : `${current._count.agencies} agencies are`} on this plan. Anything an agency has agreed separately in its setup still applies.`);
  }
  if (allowancesChanged || changed.includes('managedAccounts')) {
    try {
      const classified = await reclassifyAgencies(db, planId);
      if (classified) notices.push(`${classified} completed request${classified === 1 ? '' : 's'} waiting for an allowance ${classified === 1 ? 'was' : 'were'} classified for billing.`);
    } catch (err) {
      console.error('[desk/plan-admin] billing classification failed', err);
      notices.push('Saved, but waiting work could not be classified for billing. Save again to retry.');
    }
  }
  return { plan: planView(await db.deskPlan.findUniqueOrThrow({ where: { id: planId }, include: PLAN_INCLUDE }), true), notices };
}

// ── The client's figures (seed) ──

export const PLAN_FIGURES_MARKER = 'plan-figures:d1';

/**
 * Enters the client's plan figures (24 Nov 2026) once, into plans still as
 * first created: no managed accounts, allowances, credits or fee. A plan
 * someone has already filled in is left alone, and once recorded the step
 * never runs again, so a later change is never undone.
 */
export async function applyPlanFigures(db: Db, figures = CLIENT_PLAN_FIGURES, marker = PLAN_FIGURES_MARKER): Promise<string[]> {
  if (await db.deskJobRun.findUnique({ where: { id: marker }, select: { id: true } })) return [];
  const entered: string[] = [];
  for (const f of figures) {
    const plan = await db.deskPlan.findUnique({ where: { code: f.code }, include: { allowances: { select: { id: true } } } });
    if (!plan) continue;
    const untouched = plan.managedAccounts === null && plan.monthlyCredits === null && plan.maxCreditBalance === null
      && plan.implementationFeeCents === null && plan.allowances.length === 0;
    if (!untouched) continue;
    await db.$transaction(async (tx) => {
      await tx.deskPlan.update({
        where: { id: plan.id },
        data: { managedAccounts: f.managedAccounts, monthlyCredits: f.monthlyCredits, maxCreditBalance: f.maxCreditBalance, implementationFeeCents: BigInt(f.implementationFeeCents) },
      });
      await tx.deskPlanAllowance.createMany({ data: f.allowances.map((a) => ({ planId: plan.id, category: a.category, monthlyUnits: a.monthlyUnits })) });
    }, TX_OPTIONS);
    entered.push(f.code);
  }
  const now = new Date();
  await db.deskJobRun.create({ data: { id: marker, startedAt: now, finishedAt: now, result: { module: 54, plans: entered } } });
  for (const code of entered) {
    const plan = await db.deskPlan.findUnique({ where: { code }, select: { id: true } });
    if (plan) await reclassifyAgencies(db, plan.id);
  }
  return entered;
}
