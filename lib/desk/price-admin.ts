/**
 * Module 55: the overage price list (client, 24 Nov 2026), on the Plans page.
 *
 * Every line is a price, so it is seen only with `billing.prices`, and
 * changed only by those who may change plans (canChangePlan: `plans.manage`
 * and `billing.prices`, the CEO / authorised administrators by default).
 * Audit entries name the fields that changed, never the amounts.
 *
 * A change applies to charges recorded from then on: a charge keeps the price
 * it was recorded with (lib/desk/charges.ts).
 */
import { Prisma, TaskType, type PriceBasis, type PrismaClient } from '@prisma/client';
import { DeskAccessError, isObjectId, type DeskScope, type GuardContext } from './access';
import { assertDeskPlatform, canChangePlan } from './agency-setup';
import { recordAudit } from './audit';
import { CLIENT_PRICES } from './defaults';
import { PRICE_LIMITS } from './pricing';

type Db = PrismaClient;

const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 };
const bad = (message: string) => new DeskAccessError(400, message);
const conflict = (message: string) => new DeskAccessError(409, message);
const CHANGED_ELSEWHERE = 'Someone else just changed this price. Reload to see their changes, then try again.';
const VIEW = ['billing.prices'] as const;
const BASES: readonly PriceBasis[] = ['COMPLEXITY', 'CLASSIFICATION'];
const TYPES = Object.values(TaskType) as TaskType[];

// ── Reading ──

const PRICE_INCLUDE = { planPrices: { select: { planId: true, lowCents: true, highCents: true, plan: { select: { code: true, name: true } } } } } as const;
type PriceRow = Prisma.DeskPriceGetPayload<{ include: typeof PRICE_INCLUDE }>;

function priceView(p: PriceRow) {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    taskTypes: p.taskTypes,
    basis: p.basis,
    lowCents: p.lowCents,
    highCents: p.highCents,
    lowIsFrom: p.lowIsFrom,
    highIsFrom: p.highIsFrom,
    rushPercent: p.rushPercent,
    isActive: p.isActive,
    sortOrder: p.sortOrder,
    planPrices: p.planPrices
      .map((pp) => ({ planId: pp.planId, planCode: pp.plan.code, planName: pp.plan.name, lowCents: pp.lowCents, highCents: pp.highCents }))
      .sort((a, b) => a.planCode.localeCompare(b.planCode)),
    version: p.updatedAt.toISOString(),
  };
}

export type PriceView = ReturnType<typeof priceView>;

/** The whole list, in use or not, with the plans a line can have its own amounts for. */
export async function getPrices(db: Db, scope: DeskScope) {
  assertDeskPlatform(scope, VIEW);
  const [rows, plans] = await Promise.all([
    db.deskPrice.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: PRICE_INCLUDE }),
    db.deskPlan.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, code: true, name: true } }),
  ]);
  return { canEdit: canChangePlan(scope), prices: rows.map(priceView), plans };
}

// ── Validation ──

function cents(value: unknown, field: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > PRICE_LIMITS.cents) {
    throw bad(`${field} must be a whole number of cents from 0 to ${PRICE_LIMITS.cents.toLocaleString('en-US')}.`);
  }
  return value;
}

function flag(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw bad(`${field} must be true or false.`);
  return value;
}

export function parseTaskTypes(value: unknown): TaskType[] {
  if (!Array.isArray(value) || !value.length) throw bad('Choose the request types this price is for.');
  const seen = new Set<string>();
  for (const t of value) {
    if (t === 'QA_REVIEW') throw bad('QA reviews are our own quality work and are never charged.');
    if (!TYPES.includes(t as TaskType)) throw bad('Unknown request type.');
    if (seen.has(t)) throw bad('Each request type can be listed only once.');
    seen.add(t);
  }
  return value as TaskType[];
}

type PlanPriceRow = { planId: string; lowCents: number | null; highCents: number | null };

/** The whole set; a plan left out (or with both amounts empty) uses the line's amounts. */
export function parsePlanPrices(value: unknown): PlanPriceRow[] {
  if (!Array.isArray(value)) throw bad('Plan prices must be a list.');
  const seen = new Set<string>();
  const rows: PlanPriceRow[] = [];
  for (const row of value) {
    const { planId, lowCents, highCents } = (row ?? {}) as Record<string, unknown>;
    if (typeof planId !== 'string' || !isObjectId(planId)) throw bad('Unknown plan in the plan prices.');
    if (seen.has(planId)) throw bad('Each plan can have only one set of its own prices.');
    seen.add(planId);
    const r = { planId, lowCents: cents(lowCents, 'A plan\'s price'), highCents: cents(highCents, 'A plan\'s price') };
    if (r.lowCents !== null || r.highCents !== null) rows.push(r);
  }
  return rows;
}

interface PriceFields {
  name?: string;
  taskTypes?: TaskType[];
  basis?: PriceBasis;
  lowCents?: number | null;
  highCents?: number | null;
  lowIsFrom?: boolean;
  highIsFrom?: boolean;
  rushPercent?: number;
  isActive?: boolean;
  sortOrder?: number;
}

function parseFields(body: Record<string, unknown>): { data: PriceFields; planPrices: PlanPriceRow[] | undefined } {
  const data: PriceFields = {};
  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) throw bad('The name is required.');
    data.name = body.name.trim().replace(/\s+/g, ' ');
    if (data.name.length > 80) throw bad('The name must be 80 characters or fewer.');
  }
  if (body.taskTypes !== undefined) data.taskTypes = parseTaskTypes(body.taskTypes);
  if (body.basis !== undefined) {
    if (!BASES.includes(body.basis as PriceBasis)) throw bad('Choose standard / complex or small commercial / middle-market.');
    data.basis = body.basis as PriceBasis;
  }
  if (body.lowCents !== undefined) data.lowCents = cents(body.lowCents, 'The first price');
  if (body.highCents !== undefined) data.highCents = cents(body.highCents, 'The second price');
  if (body.lowIsFrom !== undefined) data.lowIsFrom = flag(body.lowIsFrom, '"From"');
  if (body.highIsFrom !== undefined) data.highIsFrom = flag(body.highIsFrom, '"From"');
  if (body.rushPercent !== undefined) {
    const r = body.rushPercent;
    if (typeof r !== 'number' || !Number.isInteger(r) || r < 0 || r > PRICE_LIMITS.rushPercent) throw bad(`The rush surcharge must be a whole percentage from 0 to ${PRICE_LIMITS.rushPercent}.`);
    data.rushPercent = r;
  }
  if (body.isActive !== undefined) data.isActive = flag(body.isActive, '"In use"');
  if (body.sortOrder !== undefined) {
    const o = body.sortOrder;
    if (typeof o !== 'number' || !Number.isInteger(o) || o < 0 || o > 9_999) throw bad('The order must be a whole number from 0 to 9,999.');
    data.sortOrder = o;
  }
  return { data, planPrices: body.planPrices === undefined ? undefined : parsePlanPrices(body.planPrices) };
}

/** A request type is priced by one line in use at most, or its charge would depend on the order. */
async function checkTypesFree(db: Db, types: TaskType[], exceptId: string | null): Promise<void> {
  const others = await db.deskPrice.findMany({
    where: { isActive: true, taskTypes: { hasSome: types }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { name: true, taskTypes: true },
  });
  if (others.length) {
    const taken = types.filter((t) => others.some((o) => o.taskTypes.includes(t)));
    throw conflict(`${others[0].name} already prices ${taken.join(', ')}. Take ${taken.length === 1 ? 'it' : 'them'} off that line first, or switch it off.`);
  }
}

async function checkPlans(db: Db, rows: PlanPriceRow[]): Promise<void> {
  if (!rows.length) return;
  const found = await db.deskPlan.count({ where: { id: { in: rows.map((r) => r.planId) } } });
  if (found !== rows.length) throw bad('Unknown plan in the plan prices.');
}

const planKey = (rows: { planId: string; lowCents: number | null; highCents: number | null }[]) =>
  JSON.stringify([...rows].sort((a, b) => a.planId.localeCompare(b.planId)).map((r) => [r.planId, r.lowCents, r.highCents]));

// ── Changing ──

async function refuse(db: Db, scope: DeskScope, ctx: GuardContext, op: string, entityId: string | null): Promise<never> {
  await recordAudit(db, {
    actor: { id: scope.userId, role: scope.role }, action: 'access.denied', entityType: 'DeskPrice', entityId,
    metadata: { scope: scope.kind, op, needs: ['plans.manage', 'billing.prices'] }, ip: ctx.ip, userAgent: ctx.userAgent,
  });
  throw new DeskAccessError(403, 'Your position does not allow changing prices.');
}

async function inTransaction<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await db.$transaction(fn, TX_OPTIONS);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') throw conflict(CHANGED_ELSEWHERE);
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw conflict('A price with that code already exists.');
    throw err;
  }
}

const KEPT = 'Charges already recorded keep the price they were recorded with.';

/** Body: { code, name, taskTypes, basis, …the fields of updatePrice }. */
export async function createPrice(db: Db, scope: DeskScope, body: Record<string, unknown>, ctx: GuardContext = {}) {
  assertDeskPlatform(scope, VIEW);
  if (!canChangePlan(scope)) return refuse(db, scope, ctx, 'create-price', null);
  const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
  if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(code)) throw bad('The code must be 2 to 40 capital letters, digits or underscores, starting with a letter (for example LOSS_RUNS).');
  for (const f of ['name', 'taskTypes', 'basis'] as const) if (body[f] === undefined) throw bad(`${f === 'taskTypes' ? 'The request types are' : f === 'basis' ? 'What the price depends on is' : 'The name is'} required.`);
  const { data, planPrices = [] } = parseFields(body);
  if (data.isActive !== false) await checkTypesFree(db, data.taskTypes!, null);
  await checkPlans(db, planPrices);
  if (await db.deskPrice.findUnique({ where: { code }, select: { id: true } })) throw conflict('A price with that code already exists.');
  const sortOrder = data.sortOrder ?? ((await db.deskPrice.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ?? 0) + 1;

  const price = await inTransaction(db, async (tx) => {
    const created = await tx.deskPrice.create({
      data: {
        code, name: data.name!, taskTypes: data.taskTypes!, basis: data.basis!,
        lowCents: data.lowCents ?? null, highCents: data.highCents ?? null, lowIsFrom: data.lowIsFrom ?? false, highIsFrom: data.highIsFrom ?? false,
        rushPercent: data.rushPercent ?? 50, isActive: data.isActive ?? true, sortOrder,
      },
    });
    if (planPrices.length) await tx.deskPlanPrice.createMany({ data: planPrices.map((r) => ({ priceId: created.id, ...r })) });
    await recordAudit(tx, {
      actor: { id: scope.userId, role: scope.role }, action: 'price.created', entityType: 'DeskPrice', entityId: created.id,
      metadata: { code, taskTypes: created.taskTypes, planPrices: planPrices.length }, ip: ctx.ip, userAgent: ctx.userAgent,
    });
    return created;
  });
  return { price: priceView(await db.deskPrice.findUniqueOrThrow({ where: { id: price.id }, include: PRICE_INCLUDE })), notices: [] as string[] };
}

/**
 * Body: any of { version, name, taskTypes, basis, lowCents, highCents,
 * lowIsFrom, highIsFrom, rushPercent, isActive, sortOrder, planPrices (the
 * whole set) }. Only the fields present change; the code never does.
 */
export async function updatePrice(db: Db, scope: DeskScope, priceId: string, body: Record<string, unknown>, ctx: GuardContext = {}) {
  assertDeskPlatform(scope, VIEW);
  if (!isObjectId(priceId)) throw new DeskAccessError(404, 'Not found');
  if (!canChangePlan(scope)) return refuse(db, scope, ctx, 'update-price', priceId);
  const current = await db.deskPrice.findUnique({ where: { id: priceId }, include: PRICE_INCLUDE });
  if (!current) throw new DeskAccessError(404, 'Not found');
  if (body.code !== undefined && body.code !== current.code) throw bad('A price\'s code can\'t be changed.');
  if (body.version !== undefined && body.version !== current.updatedAt.toISOString()) throw conflict(CHANGED_ELSEWHERE);

  const { data, planPrices } = parseFields(body);
  const changed: string[] = (Object.keys(data) as (keyof PriceFields)[]).filter((k) =>
    k === 'taskTypes' ? JSON.stringify([...data.taskTypes!].sort()) !== JSON.stringify([...current.taskTypes].sort()) : data[k] !== current[k]);
  const plansChanged = planPrices !== undefined && planKey(planPrices) !== planKey(current.planPrices);
  if (plansChanged) changed.push('planPrices');
  if (!changed.length) return { price: priceView(current), notices: ['Nothing has changed.'] };
  const active = data.isActive ?? current.isActive;
  if (active && (changed.includes('taskTypes') || changed.includes('isActive'))) await checkTypesFree(db, data.taskTypes ?? current.taskTypes, priceId);
  if (plansChanged) await checkPlans(db, planPrices!);

  await inTransaction(db, async (tx) => {
    const saved = await tx.deskPrice.updateMany({ where: { id: priceId, updatedAt: current.updatedAt }, data: { ...data, updatedAt: new Date() } });
    if (!saved.count) throw conflict(CHANGED_ELSEWHERE);
    if (plansChanged) {
      await tx.deskPlanPrice.deleteMany({ where: { priceId } });
      if (planPrices!.length) await tx.deskPlanPrice.createMany({ data: planPrices!.map((r) => ({ priceId, ...r })) });
    }
    await recordAudit(tx, {
      actor: { id: scope.userId, role: scope.role }, action: 'price.changed', entityType: 'DeskPrice', entityId: priceId,
      metadata: { code: current.code, changed }, ip: ctx.ip, userAgent: ctx.userAgent,
    });
  });
  return { price: priceView(await db.deskPrice.findUniqueOrThrow({ where: { id: priceId }, include: PRICE_INCLUDE })), notices: [KEPT] };
}

// ── The client's prices (seed) ──

export const CLIENT_PRICES_MARKER = 'prices:d1';

/**
 * Enters the client's price list (24 Nov 2026) once, while the list is
 * empty. Once recorded the step never runs again, so a later change is never
 * undone. Returns the codes entered.
 */
export async function applyClientPrices(db: Db, prices = CLIENT_PRICES, marker = CLIENT_PRICES_MARKER): Promise<string[]> {
  if (await db.deskJobRun.findUnique({ where: { id: marker }, select: { id: true } })) return [];
  const entered: string[] = [];
  if (!(await db.deskPrice.count())) {
    const plans = new Map((await db.deskPlan.findMany({ select: { id: true, code: true } })).map((p) => [p.code, p.id]));
    await db.$transaction(async (tx) => {
      for (const [i, p] of prices.entries()) {
        const created = await tx.deskPrice.create({
          data: {
            code: p.code, name: p.name, taskTypes: [...p.taskTypes], basis: p.basis, lowCents: p.lowCents, highCents: p.highCents,
            highIsFrom: p.highIsFrom ?? false, rushPercent: 50, sortOrder: i + 1,
          },
        });
        const own = (p.plans ?? []).flatMap((pp) => (plans.has(pp.code) ? [{ priceId: created.id, planId: plans.get(pp.code)!, lowCents: pp.lowCents, highCents: pp.highCents }] : []));
        if (own.length) await tx.deskPlanPrice.createMany({ data: own });
        entered.push(p.code);
      }
    }, TX_OPTIONS);
  }
  const now = new Date();
  await db.deskJobRun.create({ data: { id: marker, startedAt: now, finishedAt: now, result: { module: 55, prices: entered } } });
  return entered;
}
