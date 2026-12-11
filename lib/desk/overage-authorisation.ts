/**
 * Module 57: the agency authorises an overage before work begins.
 *
 * Client, 24 Nov 2026: agency settings to "authorise standard overages
 * automatically, require approval before billable work begins, monthly and
 * per-request spending limits, which agency users may authorise".
 * Decided 2 Dec 2026:
 *  - the agency's Owner / Admin users can always authorise; the agency may
 *    name other users too;
 *  - an unanswered request waits (its clock stopped, as for any wait on the
 *    agency); after AUTH_CHASE_DAYS business days its Account Manager is told.
 *    Never authorised by silence;
 *  - without settings, nothing is asked: work goes ahead, as before;
 *  - the agency's Owner / Admin and Desk staff with `agencies.setup` change
 *    the settings.
 *
 * When work is about to begin (the first move to In Progress) on a request
 * that would be an overage (beyond the month's allowance, or remarketing
 * without enough credits, or Complex / Custom), and the agency requires
 * approval:
 *  - a standard overage (a listed price) within the agency's limits is
 *    authorised automatically, if the agency chose that;
 *  - otherwise the request waits on the agency, and those who may authorise
 *    are asked. Authorising starts the work; declining cancels the request.
 * Usage counts at completion, so whether it is an overage is judged from the
 * month's usage so far plus the work already started in the same category.
 */
import { Prisma, type ChargePricing, type PrismaClient, type ServiceClass, type Task } from '@prisma/client';
import { AGENCY_ROLES } from '@/lib/roles';
import { can, canManageAgencyAccess, DeskAccessError, isObjectId, scopeAgencyIds, type DeskScope, type GuardContext } from './access';
import { recordAudit } from './audit';
import { allowanceUsed } from './billing-capture';
import { billingPeriodOf, resolveAllowance } from './billing';
import { addBusinessDays, loadBusinessCalendar, loadCalendarBook, type BusinessCalendar } from './business-time';
import { classNow, priceOverage } from './charges';
import { creditTerms, creditTotals, creditsNeeded, isCreditWork, syncCredits } from './credits';
import { notifyAuthorisationUnanswered } from './notifications';
import type { Charge } from './pricing';

type Db = PrismaClient;

/** Limits up to $1,000,000, in cents. */
export const AUTH_LIMIT_MAX_CENTS = 100_000_000;
export const AUTH_AUTHORISERS_MAX = 20;
export const AUTH_NOTE_MAX = 500;
/** An authorisation request unanswered this many business days is passed to the Account Manager. */
export const AUTH_CHASE_DAYS = 2;

const bad = (message: string) => new DeskAccessError(400, message);
const conflict = (message: string) => new DeskAccessError(409, message);

export interface OverageSettings {
  requireApproval: boolean;
  autoStandard: boolean;
  perRequestLimitCents: number | null;
  monthlyLimitCents: number | null;
  authoriserIds: string[];
}

export const DEFAULT_OVERAGE_SETTINGS: OverageSettings = { requireApproval: false, autoStandard: false, perRequestLimitCents: null, monthlyLimitCents: null, authoriserIds: [] };

export async function loadOverageSettings(db: Db | Prisma.TransactionClient, agencyId: string): Promise<OverageSettings & { version: string | null }> {
  const row = await db.agencyOverageSettings.findUnique({ where: { agencyId } });
  if (!row) return { ...DEFAULT_OVERAGE_SETTINGS, version: null };
  return {
    requireApproval: row.requireApproval, autoStandard: row.autoStandard,
    perRequestLimitCents: row.perRequestLimitCents ?? null, monthlyLimitCents: row.monthlyLimitCents ?? null,
    authoriserIds: row.authoriserIds ?? [], version: row.updatedAt.toISOString(),
  };
}

/** May this person authorise the agency's overages? Its Owner / Admin users, and those it named. */
export function mayAuthorise(scope: DeskScope, agencyId: string, settings: Pick<OverageSettings, 'authoriserIds'>): boolean {
  return scope.kind === 'AGENCY' && scope.agencyId === agencyId && (scope.role === 'ADMIN' || settings.authoriserIds.includes(scope.userId));
}

// ── Is it an overage? ──

type OutlookTask = Pick<Task, 'id' | 'agencyId' | 'type' | 'complexity' | 'rush' | 'billableUnits' | 'nonBillable' | 'parentTaskId'
  | 'serviceCategory' | 'serviceClass' | 'insuredId' | 'creditUnits'>;

export type Outlook =
  | { kind: 'NONE'; why: 'NOT_BILLABLE' | 'NO_PLAN' | 'NOT_CONFIGURED' | 'UNLIMITED' | 'WITHIN_ALLOWANCE' | 'CREDITS' }
  | { kind: 'UNCLASSIFIED' }
  | { kind: 'OVERAGE'; charge: Charge; period: string; serviceClass: ServiceClass | null };

const NOT_A_SUBTASK: Prisma.TaskWhereInput = { OR: [{ parentTaskId: null }, { parentTaskId: { isSet: false } }] };

/**
 * Whether the work, if it began now, would be an overage, and its expected
 * charge. Catches up the agency's credits for remarketing.
 */
export async function overageOutlook(db: Db, task: OutlookTask, now: Date, timeZone: string): Promise<Outlook> {
  if (task.nonBillable || task.parentTaskId) return { kind: 'NONE', why: 'NOT_BILLABLE' };
  const period = billingPeriodOf(now, timeZone);
  const serviceClass = await classNow(db, task);
  const overage = async (): Promise<Outlook> => {
    const charge = await priceOverage(db, task, serviceClass);
    return charge.reason === 'NO_CLASSIFICATION' ? { kind: 'UNCLASSIFIED' } : { kind: 'OVERAGE', charge, period, serviceClass };
  };

  if (isCreditWork(task)) {
    const terms = await creditTerms(db, task.agencyId);
    if (!terms) return { kind: 'NONE', why: 'NO_PLAN' };
    if (terms.monthly === null) return { kind: 'NONE', why: 'NOT_CONFIGURED' };
    const need = creditsNeeded(task, serviceClass);
    if (need.kind === 'UNCLASSIFIED') return { kind: 'UNCLASSIFIED' };
    if (need.kind === 'CREDITS') {
      await syncCredits(db, task.agencyId, now, timeZone);
      if ((await creditTotals(db, task.agencyId)).available >= need.credits) return { kind: 'NONE', why: 'CREDITS' };
    }
    return overage();
  }

  const plan = await db.agencyDeskPlan.findUnique({
    where: { agencyId: task.agencyId },
    select: { plan: { select: { allowances: { select: { category: true, monthlyUnits: true } } } }, allowanceOverrides: { select: { category: true, monthlyUnits: true } } },
  });
  if (!plan) return { kind: 'NONE', why: 'NO_PLAN' };
  const category = task.serviceCategory ?? 'SERVICE';
  const allowance = resolveAllowance(category, plan.plan.allowances, plan.allowanceOverrides);
  if (!allowance.configured) return { kind: 'NONE', why: 'NOT_CONFIGURED' };
  if (allowance.unlimited) return { kind: 'NONE', why: 'UNLIMITED' };
  const [used, started] = await Promise.all([
    allowanceUsed(db, task.agencyId, period, category),
    // Work already under way in the same category will count too, when it completes.
    db.task.aggregate({
      where: {
        AND: [{ agencyId: task.agencyId, serviceCategory: category, id: { not: task.id }, startedAt: { not: null }, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
          { NOT: { nonBillable: true } }, NOT_A_SUBTASK],
      },
      _sum: { billableUnits: true },
    }),
  ]);
  const units = Math.max(0, task.billableUnits);
  if (used + Math.max(0, started._sum.billableUnits ?? 0) + units <= allowance.units) return { kind: 'NONE', why: 'WITHIN_ALLOWANCE' };
  return overage();
}

/** What the agency authorised in a month (estimates of requests not cancelled), in cents. */
export async function authorisedInMonth(db: Db, agencyId: string, period: string): Promise<number> {
  const s = await db.task.aggregate({
    where: { agencyId, overageAuth: 'AUTHORISED', overageAuthPeriod: period, status: { not: 'CANCELLED' } },
    _sum: { overageEstimateCents: true },
  });
  return s._sum.overageEstimateCents ?? 0;
}

// ── When work begins ──

type AuthFields = Pick<Prisma.TaskUncheckedUpdateManyInput, 'overageAuth' | 'overageAuthAuto' | 'overageAuthRequestedAt' | 'overageAuthDecidedAt'
  | 'overageAuthById' | 'overageAuthPeriod' | 'overageEstimatePricing' | 'overageEstimateCents' | 'overageAuthChasedAt'>;

export const CLEARED_AUTH: AuthFields = {
  overageAuth: null, overageAuthAuto: null, overageAuthRequestedAt: null, overageAuthDecidedAt: null, overageAuthById: null,
  overageAuthPeriod: null, overageEstimatePricing: null, overageEstimateCents: null, overageAuthChasedAt: null,
};

export type HoldReason = 'NOT_AUTOMATIC' | 'NOT_STANDARD' | 'OVER_REQUEST_LIMIT' | 'OVER_MONTHLY_LIMIT';

export type Gate =
  | { kind: 'GO' }
  | { kind: 'AUTO'; data: AuthFields; meta: { authorisation: { status: 'AUTHORISED'; auto: true; pricing: ChargePricing } } }
  | { kind: 'HOLD'; data: AuthFields; meta: { authorisation: { status: 'PENDING'; why: HoldReason; pricing: ChargePricing } } };

type GateTask = OutlookTask & Pick<Task, 'overageAuth' | 'overageAuthRequestedAt'>;

/**
 * Before work begins: go ahead, authorised automatically, or wait for the
 * agency. A request still waiting is looked at again, so one that no longer
 * needs authorising (approval switched off, a new month's allowance) goes
 * ahead; the caller clears what it was waiting for.
 */
export async function startGate(db: Db, task: GateTask, now: Date, calendar: BusinessCalendar): Promise<Gate> {
  if (task.overageAuth === 'AUTHORISED') return { kind: 'GO' };
  const settings = await loadOverageSettings(db, task.agencyId);
  if (!settings.requireApproval) return { kind: 'GO' };
  const outlook = await overageOutlook(db, task, now, calendar.timeZone);
  if (outlook.kind === 'NONE') return { kind: 'GO' };
  if (outlook.kind === 'UNCLASSIFIED') {
    throw conflict('Classify this request or its account before starting it: the agency authorises overages first, and what this one would cost depends on its classification.');
  }
  const { charge, period } = outlook;
  const estimate = { overageAuthPeriod: period, overageEstimatePricing: charge.pricing, overageEstimateCents: charge.cents };
  let why: HoldReason = 'NOT_AUTOMATIC';
  if (settings.autoStandard) {
    if (charge.pricing !== 'LISTED' || charge.cents === null) why = 'NOT_STANDARD';
    else if (settings.perRequestLimitCents !== null && charge.cents > settings.perRequestLimitCents) why = 'OVER_REQUEST_LIMIT';
    else if (settings.monthlyLimitCents !== null && (await authorisedInMonth(db, task.agencyId, period)) + charge.cents > settings.monthlyLimitCents) why = 'OVER_MONTHLY_LIMIT';
    else {
      return {
        kind: 'AUTO', meta: { authorisation: { status: 'AUTHORISED', auto: true, pricing: charge.pricing } },
        data: { ...CLEARED_AUTH, ...estimate, overageAuth: 'AUTHORISED', overageAuthAuto: true, overageAuthRequestedAt: now, overageAuthDecidedAt: now },
      };
    }
  }
  return {
    kind: 'HOLD', meta: { authorisation: { status: 'PENDING', why, pricing: charge.pricing } },
    data: { ...CLEARED_AUTH, ...estimate, overageAuth: 'PENDING', overageAuthRequestedAt: task.overageAuth === 'PENDING' ? task.overageAuthRequestedAt : now },
  };
}

/** Shown to the agency on the request (and so to Desk staff), never with an amount. */
export const AUTH_REQUEST_TEXT = 'This request is beyond what your plan includes this month, so it would be charged as an overage. Your agency asked to authorise overages before work begins: we will start once it is authorised.';

// ── The settings ──

async function denied(db: Db, scope: DeskScope, agencyId: string, op: string, ctx: GuardContext) {
  await recordAudit(db, {
    actor: { id: scope.userId, role: scope.role }, action: 'access.denied', entityType: 'Agency', entityId: isObjectId(agencyId) ? agencyId : null,
    agencyId: isObjectId(agencyId) ? agencyId : null, metadata: { scope: scope.kind, op }, ip: ctx.ip, userAgent: ctx.userAgent,
  });
}

/**
 * Who sees the settings: the agency's Owner / Admin, and Desk staff in reach
 * who set agencies up, review billing or see usage (not a VA's work alone).
 */
function maySee(scope: DeskScope, agencyId: string): boolean {
  if (scope.kind === 'AGENCY') return scope.agencyId === agencyId && scope.role === 'ADMIN';
  if (scope.kind !== 'PLATFORM' && scope.kind !== 'ACCOUNT_MANAGER') return false;
  if (!can(scope, 'agencies.setup') && !can(scope, 'requests.classify') && !can(scope, 'usage.view')) return false;
  const reach = scopeAgencyIds(scope);
  return reach === 'ALL' || reach.includes(agencyId);
}

const personName = (u: { firstName: string | null; lastName: string | null; email: string }) => [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email;

/** The agency's settings, the people who could be named, and what is waiting. */
export async function getOverageSettings(db: Db, scope: DeskScope, agencyId: string, now = new Date(), ctx: GuardContext = {}) {
  if (!isObjectId(agencyId) || !maySee(scope, agencyId)) {
    await denied(db, scope, agencyId, 'view overage settings', ctx);
    throw new DeskAccessError(403, 'You cannot see this agency\'s overage settings.');
  }
  const agency = await db.agency.findUnique({ where: { id: agencyId }, select: { id: true, name: true } });
  if (!agency) throw new DeskAccessError(404, 'Agency not found.');
  const calendar = await loadBusinessCalendar(db);
  const period = billingPeriodOf(now, calendar.timeZone);
  const [settings, people, waiting, authorised] = await Promise.all([
    loadOverageSettings(db, agencyId),
    db.user.findMany({
      where: { agencyId, isActive: true, role: { in: [...AGENCY_ROLES] } },
      select: { id: true, firstName: true, lastName: true, email: true, role: true }, orderBy: [{ firstName: 'asc' }, { email: 'asc' }],
    }),
    db.task.count({ where: { agencyId, overageAuth: 'PENDING', status: 'WAITING_ON_AGENCY' } }),
    authorisedInMonth(db, agencyId, period),
  ]);
  // The month's authorised amounts are at our prices: the agency's admin, and staff who see prices.
  const seesAmounts = scope.kind === 'AGENCY' || can(scope, 'billing.prices');
  return {
    agency,
    settings: { requireApproval: settings.requireApproval, autoStandard: settings.autoStandard, perRequestLimitCents: settings.perRequestLimitCents, monthlyLimitCents: settings.monthlyLimitCents, authoriserIds: settings.authoriserIds },
    version: settings.version,
    canEdit: canManageAgencyAccess(scope, agencyId),
    people: people.map((p) => ({ id: p.id, name: personName(p), role: p.role, always: p.role === 'ADMIN' })),
    waiting,
    month: { period, authorisedCents: seesAmounts ? authorised : null },
  };
}

export type OverageSettingsView = Awaited<ReturnType<typeof getOverageSettings>>;

function limit(value: unknown, label: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > AUTH_LIMIT_MAX_CENTS) {
    throw bad(`${label}: a whole number of cents from 0 to ${AUTH_LIMIT_MAX_CENTS}, or none.`);
  }
  return value;
}

/**
 * Body: { requireApproval, autoStandard, perRequestLimitCents, monthlyLimitCents,
 * authoriserIds, version }. All fields are required; version is the one read
 * (null when the agency had none), so a change made meanwhile isn't overwritten.
 */
export async function updateOverageSettings(db: Db, scope: DeskScope, agencyId: string, body: Record<string, unknown>, ctx: GuardContext = {}) {
  if (!isObjectId(agencyId) || !canManageAgencyAccess(scope, agencyId)) {
    await denied(db, scope, agencyId, 'change overage settings', ctx);
    throw new DeskAccessError(403, 'Only the agency\'s Owner / Admin or Desk agency setup can change its overage settings.');
  }
  const agency = await db.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
  if (!agency) throw new DeskAccessError(404, 'Agency not found.');
  if (!body || typeof body !== 'object') throw bad('Send the settings.');
  if (typeof body.requireApproval !== 'boolean') throw bad('Say whether approval is required.');
  if (typeof body.autoStandard !== 'boolean') throw bad('Say whether standard overages are authorised automatically.');
  const perRequestLimitCents = limit(body.perRequestLimitCents, 'The per-request limit');
  const monthlyLimitCents = limit(body.monthlyLimitCents, 'The monthly limit');
  const ids = body.authoriserIds;
  if (!Array.isArray(ids) || ids.some((id) => !isObjectId(id))) throw bad('Choose who may authorise.');
  const authoriserIds = [...new Set(ids as string[])];
  if (authoriserIds.length > AUTH_AUTHORISERS_MAX) throw bad(`Name up to ${AUTH_AUTHORISERS_MAX} people.`);
  if (authoriserIds.length) {
    const found = await db.user.count({ where: { id: { in: authoriserIds }, agencyId, isActive: true, role: { in: [...AGENCY_ROLES] } } });
    if (found !== authoriserIds.length) throw bad('Only active users of this agency can authorise its overages.');
  }
  if (body.version !== null && typeof body.version !== 'string') throw bad('Reload the settings and try again.');

  const before = await loadOverageSettings(db, agencyId);
  if ((body.version ?? null) !== before.version) throw conflict('Someone changed these settings meanwhile. Reload them and try again.');
  const next = { requireApproval: body.requireApproval, autoStandard: body.autoStandard, perRequestLimitCents, monthlyLimitCents, authoriserIds, updatedById: scope.userId };
  try {
    if (before.version === null) await db.agencyOverageSettings.create({ data: { agencyId, ...next } });
    else {
      const { count } = await db.agencyOverageSettings.updateMany({ where: { agencyId, updatedAt: new Date(before.version) }, data: next });
      if (count !== 1) throw conflict('Someone changed these settings meanwhile. Reload them and try again.');
    }
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw conflict('Someone changed these settings meanwhile. Reload them and try again.');
    throw err;
  }
  const { version: _v, ...from } = before;
  void _v;
  const to = { requireApproval: next.requireApproval, autoStandard: next.autoStandard, perRequestLimitCents, monthlyLimitCents, authoriserIds };
  await recordAudit(db, {
    actor: { id: scope.userId, role: scope.role }, action: 'agency.overage_settings_changed', entityType: 'Agency', entityId: agencyId, agencyId,
    metadata: { from, to }, ip: ctx.ip, userAgent: ctx.userAgent,
  });
  return getOverageSettings(db, scope, agencyId, new Date(), ctx);
}

// ── Unanswered ──

/**
 * Requests waiting for authorisation longer than AUTH_CHASE_DAYS business
 * days: the Account Manager is told, once, with a note on the request's
 * internal history. Run with the alert check. `agencyIds` limits it (tests).
 */
export async function chaseUnansweredAuthorisations(db: Db, opts: { now?: Date; agencyIds?: string[] } = {}): Promise<{ chased: number; emails: number }> {
  const now = opts.now ?? new Date();
  const waiting = await db.task.findMany({
    where: {
      overageAuth: 'PENDING', status: 'WAITING_ON_AGENCY', overageAuthChasedAt: null,
      ...(opts.agencyIds ? { agencyId: { in: opts.agencyIds } } : {}),
    },
    take: 200,
  });
  let chased = 0;
  let emails = 0;
  // Module 64: business days on each request's agency calendar.
  const book = await loadCalendarBook(db, waiting.map((t) => t.agencyId));
  for (const task of waiting) {
    if (!task.overageAuthRequestedAt || addBusinessDays(task.overageAuthRequestedAt, AUTH_CHASE_DAYS, book.forAgency(task.agencyId)) > now) continue;
    // Claimed once: another run that got here first wins.
    const { count } = await db.task.updateMany({ where: { id: task.id, overageAuth: 'PENDING', overageAuthChasedAt: null }, data: { overageAuthChasedAt: now } });
    if (count !== 1) continue;
    chased += 1;
    const sent = await notifyAuthorisationUnanswered(db, task, AUTH_CHASE_DAYS);
    emails += sent;
    await db.taskEvent.create({
      data: {
        taskId: task.id, agencyId: task.agencyId, actorId: null, kind: 'NOTE', visibility: 'INTERNAL',
        body: `The agency hasn't authorised the overage after ${AUTH_CHASE_DAYS} business days. Its Account Manager was told.`,
        metadata: { automatic: 'authorisation_unanswered', sentTo: sent },
      },
    });
  }
  return { chased, emails };
}
