/**
 * Module 58: the internal approval of overage charges (client, 24 Nov 2026:
 * "usage counts when the service is completed; the charge stays pending until
 * approved, then becomes eligible for invoicing. VA flags; Pod Leader
 * verifies; AM reviews and requests adjustments; Senior AM approves standard
 * overages and adjusts or waives up to $100 per agency per month; Director of
 * Agency Operations up to $500; COO within delegated authority; CEO /
 * authorised administrator for exceptions and contracted pricing").
 *
 *  - A charge is recorded at completion (Module 55) as PENDING. Approving it
 *    makes it eligible for invoicing (invoicing itself is out of scope, Q6);
 *    waiving it charges nothing (billing status WAIVED).
 *  - The steps before approval are recorded, shown to the approver, and
 *    required by none (decided 3 Dec 2026): a VA who worked the request flags
 *    it for a billing review, with a note; the pod's leader verifies the flag;
 *    the Account Manager reviews it and may ask for an adjustment.
 *  - `charges.approve` approves a listed price, or less; `charges.price` also
 *    approves charges without a fixed price ("from", Complex / Custom, no
 *    price) by setting the amount (Director and above, decided 3 Dec 2026).
 *    Both need `billing.prices`: nobody approves an amount they can't see.
 *  - What is taken off the list amount (adjusted down, or waived) counts
 *    toward a monthly limit per agency, everyone's together (decided 3 Dec
 *    2026): an approver may act while the agency's month stays within the
 *    highest limit of their positions. The Super Admin (the CEO) has none.
 *  - Every step is logged, without amounts (the audit log is read by people
 *    who may not see prices); amounts are on the request, for those who do.
 */
import type { ChargeApproval, ChargePricing, ChargeStepKind, Prisma, PrismaClient, Task } from '@prisma/client';
import { can, DeskAccessError, getTaskForScope, isObjectId, isStaffScope, ledPodFigures, podLeadScope, scopeIn, taskWhere, worksThroughPod, type DeskScope, type GuardContext } from './access';
import { recordAudit, type AuditAction } from './audit';
import { DEFAULT_POSITIONS } from './permission-catalogue';
import { dollars } from './plan-view';
import { TASK_TYPE_LABELS } from './service-levels';
import { monthLabel } from './usage-view';

type Db = PrismaClient;

export const CHARGE_NOTE_MAX = 500;
/** The most one charge can be approved for: $1,000,000. */
export const CHARGE_AMOUNT_MAX_CENTS = 100_000_000;
export const CHARGE_LIST_MAX = 200;
export const CHARGE_ACTIONS = ['FLAG', 'VERIFY', 'REVIEW', 'APPROVE', 'WAIVE'] as const;
export type ChargeAction = (typeof CHARGE_ACTIONS)[number];
export const CHARGE_TABS = ['PENDING', 'FLAGGED', 'APPROVED', 'WAIVED'] as const;
export type ChargeTab = (typeof CHARGE_TABS)[number];

const bad = (message: string) => new DeskAccessError(400, message);
const conflict = (message: string) => new DeskAccessError(409, message);
const notFound = () => new DeskAccessError(404, 'Not found');

const UNSET = <K extends string>(field: K) => [{ [field]: null }, { [field]: { isSet: false } }] as Prisma.TaskWhereInput[];

/** A charge waiting for a decision. One recorded before Module 58 has no approval yet: pending too. */
export const PENDING_CHARGE: Prisma.TaskWhereInput = {
  AND: [{ billingClass: 'OVERAGE', billingStatus: 'UNBILLED' }, { OR: [{ chargeApproval: 'PENDING' }, ...UNSET('chargeApproval')] }],
};
const UNDECIDED: Prisma.TaskWhereInput = { OR: [{ chargeApproval: 'PENDING' }, ...UNSET('chargeApproval')] };
/** Completed requests, not their pieces, that count at all. */
const REVIEWABLE: Prisma.TaskWhereInput = { AND: [{ status: 'COMPLETED' }, { OR: UNSET('parentTaskId') }, { NOT: { nonBillable: true } }] };

type ChargeTask = Pick<Task, 'id' | 'agencyId' | 'podId' | 'status' | 'parentTaskId' | 'nonBillable' | 'billingClass' | 'billingStatus' | 'billingPeriod'
  | 'chargePricing' | 'chargeCents' | 'chargeApproval' | 'chargeFinalCents' | 'chargeReductionCents' | 'chargeDecidedAt' | 'chargeDecidedById'
  | 'chargeFlaggedAt' | 'chargeVerifiedAt' | 'chargeReviewedAt' | 'assigneeId'>;

/** Where the charge stands: null when there is none. */
export function approvalOf(task: Pick<Task, 'billingClass' | 'billingStatus' | 'chargeApproval'>): ChargeApproval | null {
  if (task.billingClass !== 'OVERAGE') return null;
  if (task.chargeApproval) return task.chargeApproval;
  return task.billingStatus === 'WAIVED' ? 'WAIVED' : 'PENDING';
}

const reviewable = (t: ChargeTask) => t.status === 'COMPLETED' && !t.parentTaskId && !t.nonBillable;
const undecided = (t: ChargeTask) => { const a = approvalOf(t); return a === null || a === 'PENDING'; };
const pendingCharge = (t: ChargeTask) => approvalOf(t) === 'PENDING' && t.billingStatus === 'UNBILLED';
/** "Standard": a listed price (client: the Senior AM approves standard overages). */
const standard = (pricing: ChargePricing | null) => pricing === 'LISTED';

// ── Limits ──

/**
 * The most this person may take off one agency's charges in a month: the
 * highest limit of their active positions (their role's default position when
 * they hold none). Null = no limit (the Super Admin). 0 = may not adjust or waive.
 */
export async function chargeLimitOf(db: Db, scope: DeskScope): Promise<number | null> {
  if (scope.role === 'SUPER_ADMIN') return null;
  const held = await db.deskPositionHolder.findMany({ where: { userId: scope.userId }, select: { position: { select: { isActive: true, chargeLimitCents: true } } } });
  if (!held.length) return DEFAULT_POSITIONS.find((p) => p.legacyRole === scope.role)?.chargeLimitCents ?? 0;
  return Math.max(0, ...held.filter((h) => h.position.isActive).map((h) => h.position.chargeLimitCents ?? 0));
}

/** What has been taken off the agency's charges in the month, by everyone. */
export async function reductionsInMonth(db: Db | Prisma.TransactionClient, agencyId: string, period: string): Promise<number> {
  const sum = await db.task.aggregate({
    where: { agencyId, billingPeriod: period, chargeApproval: { in: ['APPROVED', 'WAIVED'] } },
    _sum: { chargeReductionCents: true },
  });
  return sum._sum.chargeReductionCents ?? 0;
}

// ── Who may do what ──

/** The person's scope in this request's agency and pod (Module 49 / 51). */
const inTask = (scope: DeskScope, t: Pick<Task, 'agencyId' | 'podId'>) => scopeIn(scope, t.agencyId, t.podId);
/** Their own agencies (Account Manager or wider), not pod work. */
const manages = (scope: DeskScope, agencyId: string) =>
  scope.kind === 'PLATFORM' || (scope.kind === 'ACCOUNT_MANAGER' && scope.agencyIds.includes(agencyId) && !worksThroughPod(scope, agencyId));
/** Leads the request's pod, for an agency that authorises it. */
const leadsPodOf = (scope: DeskScope, t: Pick<Task, 'agencyId' | 'podId'>) =>
  (scope.kind === 'VA' || scope.kind === 'ACCOUNT_MANAGER') && !!t.podId && scope.leads.includes(t.podId)
  && scope.grants.some((g) => g.agencyId === t.agencyId && g.podId === t.podId);

export interface ChargeAbilities { flag: boolean; verify: boolean; review: boolean; approve: boolean; waive: boolean; setAmount: boolean; seesAmounts: boolean }

/** What the person may do with this request's charge now. `sees`: the request is visible to them (flag, review, decide). */
export function chargeAbilities(scope: DeskScope, t: ChargeTask, sees: boolean, flaggedBy: string | null = null): ChargeAbilities {
  const s = inTask(scope, t);
  const managed = manages(scope, t.agencyId);
  const seesAmounts = managed && can(s, 'billing.prices');
  const open = reviewable(t) && undecided(t);
  const pending = reviewable(t) && pendingCharge(t);
  const decider = pending && seesAmounts && sees;
  const listed = standard(t.chargePricing);
  return {
    flag: sees && open && !t.chargeFlaggedAt && can(s, 'requests.work'),
    verify: open && !!t.chargeFlaggedAt && !t.chargeVerifiedAt && leadsPodOf(scope, t) && flaggedBy !== scope.userId,
    review: sees && open && managed && can(s, 'requests.classify') && (pending || !!t.chargeFlaggedAt),
    approve: decider && (can(s, 'charges.price') || (listed && can(s, 'charges.approve'))),
    waive: decider && (can(s, 'charges.price') || (listed && can(s, 'charges.approve'))),
    setAmount: decider && can(s, 'charges.price'),
    seesAmounts,
  };
}

// ── Reading ──

const personName = (u: { firstName: string | null; lastName: string | null; email: string }) =>
  [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email;

async function names(db: Db, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  if (!unique.length) return new Map();
  const users = await db.user.findMany({ where: { id: { in: unique } }, select: { id: true, firstName: true, lastName: true, email: true } });
  return new Map(users.map((u) => [u.id, personName(u)]));
}

const STEP_SELECT = { id: true, kind: true, actorId: true, note: true, cents: true, reductionCents: true, createdAt: true } as const;

async function flaggedByOf(db: Db, t: ChargeTask): Promise<string | null> {
  if (!t.chargeFlaggedAt) return null;
  const step = await db.deskChargeStep.findFirst({ where: { taskId: t.id, kind: 'FLAGGED', createdAt: { gte: t.chargeFlaggedAt } }, orderBy: { createdAt: 'desc' }, select: { actorId: true } });
  return step?.actorId ?? null;
}

/** Full detail (notes, every step) for those who review or decide; the flag alone for the people who work it. */
const seesReview = (scope: DeskScope, t: Pick<Task, 'agencyId' | 'podId'>) => {
  const s = inTask(scope, t);
  return manages(scope, t.agencyId) && (can(s, 'requests.classify') || can(s, 'charges.approve') || can(s, 'charges.price'));
};

/**
 * The charge's review, for the request page. Null when the request isn't
 * completed billable work. Amounts only with `billing.prices`.
 */
export async function chargeView(db: Db, scope: DeskScope, t: ChargeTask) {
  if (!reviewable(t) || !t.billingClass) return null;
  const flaggedBy = await flaggedByOf(db, t);
  const can_ = chargeAbilities(scope, t, true, flaggedBy);
  const full = seesReview(scope, t);
  // Steps since this completion (a reopened request's earlier review is history).
  const steps = await db.deskChargeStep.findMany({
    where: { taskId: t.id, ...(full ? {} : { kind: { in: ['FLAGGED', 'VERIFIED'] as ChargeStepKind[] } }) },
    orderBy: { createdAt: 'asc' }, select: STEP_SELECT,
  });
  const who = await names(db, [...steps.map((s) => s.actorId), t.chargeDecidedById]);
  const approval = approvalOf(t);
  let limit: { limitCents: number | null; usedCents: number; period: string; periodLabel: string } | null = null;
  if (can_.seesAmounts && approval === 'PENDING' && t.billingPeriod && (can_.approve || can_.waive)) {
    limit = { limitCents: await chargeLimitOf(db, scope), usedCents: await reductionsInMonth(db, t.agencyId, t.billingPeriod), period: t.billingPeriod, periodLabel: monthLabel(t.billingPeriod) };
  }
  return {
    approval,
    pricing: t.chargePricing,
    period: t.billingPeriod,
    ...(can_.seesAmounts ? { cents: t.chargeCents, finalCents: t.chargeFinalCents, reductionCents: t.chargeReductionCents } : {}),
    decidedAt: t.chargeDecidedAt?.toISOString() ?? null,
    decidedBy: t.chargeDecidedById ? who.get(t.chargeDecidedById) ?? 'A former user' : null,
    flaggedAt: t.chargeFlaggedAt?.toISOString() ?? null,
    verifiedAt: t.chargeVerifiedAt?.toISOString() ?? null,
    reviewedAt: t.chargeReviewedAt?.toISOString() ?? null,
    steps: steps.map((s) => ({
      id: s.id, kind: s.kind, at: s.createdAt.toISOString(), by: who.get(s.actorId) ?? 'A former user', note: s.note,
      ...(can_.seesAmounts ? { cents: s.cents, reductionCents: s.reductionCents } : {}),
    })),
    can: can_,
    limit,
  };
}

export type ChargeView = NonNullable<Awaited<ReturnType<typeof chargeView>>>;

/** The request's charge, for someone who can see the request. */
export async function getTaskCharge(db: Db, scope: DeskScope, taskId: string, ctx: GuardContext = {}) {
  // The approval is internal: never shown to the agency.
  if (!isStaffScope(scope)) throw notFound();
  const task = await getTaskForScope(db, scope, taskId, ctx);
  return { charge: await chargeView(db, scope, task) };
}

const LIST_SELECT = {
  id: true, reference: true, title: true, type: true, agencyId: true, podId: true, status: true, parentTaskId: true, nonBillable: true, assigneeId: true,
  completedAt: true, billingClass: true, billingStatus: true, billingPeriod: true, chargePricing: true, chargeCents: true,
  chargeApproval: true, chargeFinalCents: true, chargeReductionCents: true, chargeDecidedAt: true, chargeDecidedById: true,
  chargeFlaggedAt: true, chargeVerifiedAt: true, chargeReviewedAt: true,
  agency: { select: { name: true } },
} as const;

/** Who sees the Charges page: those who review or decide, in their own agencies, and Pod Leaders (flags to verify). */
export function seesCharges(scope: DeskScope): boolean {
  const reviews = (scope.kind === 'PLATFORM' || scope.kind === 'ACCOUNT_MANAGER') && (can(scope, 'requests.classify') || can(scope, 'charges.approve') || can(scope, 'charges.price'));
  const leads = (scope.kind === 'VA' || scope.kind === 'ACCOUNT_MANAGER') && scope.leads.length > 0;
  return reviews || leads;
}

/**
 * The Charges page: pending charges (oldest first), flagged work, and the
 * month's approved or waived charges, in the person's own agencies; and, for
 * a Pod Leader, flags in the pods they lead waiting to be verified.
 */
export async function listCharges(db: Db, scope: DeskScope, opts: { tab?: string | null; period?: string | null } = {}, ctx: GuardContext = {}) {
  if (!seesCharges(scope)) {
    await recordAudit(db, {
      actor: { id: scope.userId, role: scope.role }, action: 'access.denied', entityType: 'Task',
      metadata: { scope: scope.kind, op: 'list charges' }, ip: ctx.ip, userAgent: ctx.userAgent,
    });
    throw new DeskAccessError(403, 'Your position does not include reviewing charges.');
  }
  const tab: ChargeTab = CHARGE_TABS.includes(opts.tab as ChargeTab) ? opts.tab as ChargeTab : 'PENDING';
  const period = opts.period && /^\d{4}-(0[1-9]|1[0-2])$/.test(opts.period) ? opts.period : null;
  if ((tab === 'APPROVED' || tab === 'WAIVED') && !period) throw bad('Choose a month.');
  const filter: Prisma.TaskWhereInput = tab === 'PENDING' ? PENDING_CHARGE
    : tab === 'FLAGGED' ? { AND: [{ chargeFlaggedAt: { not: null } }, UNDECIDED] }
    : { chargeApproval: tab, billingPeriod: period! };

  const managed: Prisma.TaskWhereInput | null = scope.kind === 'PLATFORM' ? {}
    : scope.kind === 'ACCOUNT_MANAGER' && scope.agencyIds.length ? { agencyId: { in: scope.agencyIds } } : null;
  const parts: Prisma.TaskWhereInput[] = [];
  if (managed && (can(scope, 'requests.classify') || can(scope, 'charges.approve') || can(scope, 'charges.price'))) parts.push({ AND: [managed, taskWhere(scope)] });
  // Pod Leaders: flags in the pods they lead, closed work included (taskWhere shows a VA only their own closed work).
  const lead = podLeadScope(scope);
  if (tab === 'FLAGGED' && lead) parts.push(ledPodFigures(lead));
  const rows = parts.length ? await db.task.findMany({
    where: { AND: [REVIEWABLE, filter, { OR: parts }] },
    select: LIST_SELECT,
    orderBy: tab === 'PENDING' || tab === 'FLAGGED' ? { completedAt: 'asc' } : { chargeDecidedAt: 'desc' },
    take: CHARGE_LIST_MAX + 1,
  }) : [];
  const more = rows.length > CHARGE_LIST_MAX;
  const shown = rows.slice(0, CHARGE_LIST_MAX);

  const flaggers = new Map<string, string | null>();
  const flagSteps = shown.some((t) => t.chargeFlaggedAt)
    ? await db.deskChargeStep.findMany({ where: { taskId: { in: shown.filter((t) => t.chargeFlaggedAt).map((t) => t.id) }, kind: 'FLAGGED' }, orderBy: { createdAt: 'asc' }, select: { taskId: true, actorId: true, note: true, createdAt: true } })
    : [];
  const lastFlag = new Map<string, { actorId: string; note: string | null }>();
  for (const s of flagSteps) lastFlag.set(s.taskId, { actorId: s.actorId, note: s.note });
  for (const t of shown) flaggers.set(t.id, lastFlag.get(t.id)?.actorId ?? null);
  const who = await names(db, [...shown.map((t) => t.chargeDecidedById), ...[...lastFlag.values()].map((f) => f.actorId)]);

  // The month's adjustments and waivers, per agency, for those who decide.
  const limit = await chargeLimitOf(db, scope);
  const used = new Map<string, number>();
  const items = [];
  for (const t of shown) {
    const abilities = chargeAbilities(scope, t, true, flaggers.get(t.id) ?? null);
    const key = `${t.agencyId}:${t.billingPeriod}`;
    if (abilities.seesAmounts && t.billingPeriod && !used.has(key)) used.set(key, await reductionsInMonth(db, t.agencyId, t.billingPeriod));
    const flag = lastFlag.get(t.id);
    const full = seesReview(scope, t);
    items.push({
      id: t.id, reference: t.reference, title: t.title, typeLabel: TASK_TYPE_LABELS[t.type],
      agency: { id: t.agencyId, name: t.agency.name },
      completedAt: t.completedAt?.toISOString() ?? null, period: t.billingPeriod, periodLabel: t.billingPeriod ? monthLabel(t.billingPeriod) : null,
      approval: approvalOf(t), pricing: t.chargePricing,
      ...(abilities.seesAmounts ? {
        cents: t.chargeCents, finalCents: t.chargeFinalCents, reductionCents: t.chargeReductionCents,
        monthReducedCents: t.billingPeriod ? used.get(key) ?? 0 : null,
      } : {}),
      decidedAt: t.chargeDecidedAt?.toISOString() ?? null,
      decidedBy: t.chargeDecidedById ? who.get(t.chargeDecidedById) ?? 'A former user' : null,
      flaggedAt: t.chargeFlaggedAt?.toISOString() ?? null, verifiedAt: t.chargeVerifiedAt?.toISOString() ?? null, reviewedAt: t.chargeReviewedAt?.toISOString() ?? null,
      // A Pod Leader sees the flag's note to verify it; reviewers see every note on the request.
      flag: flag ? { by: who.get(flag.actorId) ?? 'A former user', note: full || abilities.verify ? flag.note : null } : null,
      can: abilities,
      opens: full,
    });
  }
  return {
    tab, period, items, more,
    limit: items.some((i) => i.can.approve || i.can.waive) ? { limitCents: limit } : null,
  };
}

// ── Acting ──

function note(value: unknown, required: string | null): string | null {
  if (value !== undefined && value !== null && typeof value !== 'string') throw bad('The note must be text.');
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text && required) throw bad(required);
  if (text.length > CHARGE_NOTE_MAX) throw bad(`Keep the note to ${CHARGE_NOTE_MAX} characters.`);
  return text || null;
}

function amount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > CHARGE_AMOUNT_MAX_CENTS) {
    throw bad('Enter the amount to charge in dollars, more than $0 and up to $1,000,000. To charge nothing, waive it.');
  }
  return value;
}

async function refused(db: Db, scope: DeskScope, t: Pick<Task, 'id' | 'agencyId'>, action: ChargeAction, ctx: GuardContext, message: string): Promise<never> {
  await recordAudit(db, {
    actor: { id: scope.userId, role: scope.role }, action: 'access.denied', entityType: 'Task', entityId: t.id, agencyId: t.agencyId,
    metadata: { scope: scope.kind, op: `charge ${action.toLowerCase()}` }, ip: ctx.ip, userAgent: ctx.userAgent,
  });
  throw new DeskAccessError(403, message);
}

const AUDIT: Record<ChargeAction, AuditAction> = {
  FLAG: 'charge.flagged', VERIFY: 'charge.verified', REVIEW: 'charge.reviewed', APPROVE: 'charge.approved', WAIVE: 'charge.waived',
};

/**
 * One step on a request's charge: FLAG / VERIFY / REVIEW (with a note) or
 * APPROVE / WAIVE. Each is checked against the request as it is when saved,
 * so two people acting at once can't both decide it.
 */
export async function actOnCharge(db: Db, scope: DeskScope, taskId: string, body: Record<string, unknown>, ctx: GuardContext = {}) {
  const action = body?.action as ChargeAction;
  if (!isStaffScope(scope) || !isObjectId(taskId)) throw notFound();
  if (!CHARGE_ACTIONS.includes(action)) throw bad('Choose what to do: flag, verify, review, approve or waive.');

  // A Pod Leader verifies flags on closed work they may not open; everyone else acts on a request they can see.
  let task: ChargeTask;
  let sees = true;
  if (action === 'VERIFY') {
    const lead = podLeadScope(scope);
    const found = lead ? await db.task.findFirst({ where: { AND: [{ id: taskId }, ledPodFigures(lead)] }, select: LIST_SELECT }) : null;
    if (!found) {
      // Not in a pod they lead: refused as anyone else would be (not found, or not theirs to verify).
      const other = await getTaskForScope(db, scope, taskId, ctx);
      return refused(db, scope, other, action, ctx, 'Only the leader of the pod that did the work verifies a flag.');
    }
    task = found;
    sees = false;
  } else {
    task = await getTaskForScope(db, scope, taskId, ctx);
  }
  if (!reviewable(task)) throw conflict('Only completed, billable requests have a charge to review.');
  const flaggedBy = await flaggedByOf(db, task);
  const can_ = chargeAbilities(scope, task, sees, flaggedBy);
  const now = new Date();
  const s = inTask(scope, task);
  let data: Prisma.TaskUpdateManyMutationInput;
  let guard: Prisma.TaskWhereInput;
  let step: { kind: ChargeStepKind; note: string | null; cents?: number; reductionCents?: number };
  const meta: Record<string, unknown> = { period: task.billingPeriod, pricing: task.chargePricing };

  switch (action) {
    case 'FLAG': {
      if (!undecided(task)) throw conflict('The charge has already been decided.');
      if (task.chargeFlaggedAt) throw conflict('This request is already flagged for a billing review.');
      if (!can_.flag) return refused(db, scope, task, action, ctx, 'Your position does not allow flagging this request.');
      step = { kind: 'FLAGGED', note: note(body.note, 'Say what the billing review should look at.') };
      data = { chargeFlaggedAt: now, chargeVerifiedAt: null };
      guard = { AND: [UNDECIDED, { OR: UNSET('chargeFlaggedAt') }] };
      break;
    }
    case 'VERIFY': {
      if (!undecided(task)) throw conflict('The charge has already been decided.');
      if (!task.chargeFlaggedAt) throw conflict('This request is not flagged.');
      if (task.chargeVerifiedAt) throw conflict('The flag has already been verified.');
      if (flaggedBy === scope.userId) throw conflict('Someone else verifies your own flag.');
      if (!can_.verify) return refused(db, scope, task, action, ctx, 'Only the leader of the pod that did the work verifies a flag.');
      step = { kind: 'VERIFIED', note: note(body.note, null) };
      data = { chargeVerifiedAt: now };
      guard = { AND: [UNDECIDED, { chargeFlaggedAt: task.chargeFlaggedAt }, { OR: UNSET('chargeVerifiedAt') }] };
      break;
    }
    case 'REVIEW': {
      if (!undecided(task)) throw conflict('The charge has already been decided.');
      if (!can_.review) {
        if (manages(scope, task.agencyId) && can(s, 'requests.classify')) throw conflict('There is no charge or flag to review on this request.');
        return refused(db, scope, task, action, ctx, 'Your position does not allow reviewing charges.');
      }
      step = { kind: 'REVIEWED', note: note(body.note, null) };
      data = { chargeReviewedAt: now };
      guard = UNDECIDED;
      break;
    }
    case 'APPROVE':
    case 'WAIVE': {
      if (!pendingCharge(task)) throw conflict(approvalOf(task) ? 'The charge has already been decided.' : 'This request has no charge to decide.');
      const may = action === 'APPROVE' ? can_.approve : can_.waive;
      if (!may) {
        const message = !can_.seesAmounts ? 'Approving charges needs prices and contract amounts, in your own agencies.'
          : !standard(task.chargePricing) && can(s, 'charges.approve') ? 'This charge has no fixed price: the Director of Agency Operations or the COO sets the amount.'
          : 'Your position does not allow approving charges.';
        return refused(db, scope, task, action, ctx, message);
      }
      const list = task.chargeCents;
      let cents: number;
      if (action === 'WAIVE') {
        cents = 0;
      } else if (body.cents === undefined || body.cents === null) {
        if (list === null) throw bad('This charge has no price: enter the amount to charge.');
        cents = list;
      } else {
        cents = amount(body.cents);
        if (task.chargePricing === 'LISTED' && list !== null && cents > list) throw bad(`A listed charge can be approved for ${dollars(list)} or less. Contracted pricing is for the CEO.`);
      }
      // Taken off the list (or "from") amount; a charge without a price has nothing to take off.
      const reduction = list === null ? 0 : Math.max(0, list - cents);
      const changed = action === 'WAIVE' || cents !== list;
      step = { kind: action === 'WAIVE' ? 'WAIVED' : 'APPROVED', note: note(body.note, changed ? (action === 'WAIVE' ? 'Say why it is waived.' : 'Say why the amount changed.') : null), cents, reductionCents: reduction };
      if (reduction > 0) {
        const limit = await chargeLimitOf(db, scope);
        const used = await reductionsInMonth(db, task.agencyId, task.billingPeriod!);
        if (limit !== null && used + reduction > limit) {
          const month = monthLabel(task.billingPeriod!);
          throw new DeskAccessError(403, limit === 0
            ? 'Your position does not allow adjusting or waiving charges. Approve it at its price, or ask the Director of Agency Operations.'
            : `This takes ${dollars(reduction)} off; with ${dollars(used)} already taken off this agency's charges for ${month}, that is beyond your limit of ${dollars(limit)} a month. Ask someone with a higher limit.`);
        }
      }
      data = {
        chargeApproval: action === 'WAIVE' ? 'WAIVED' : 'APPROVED', chargeFinalCents: cents, chargeReductionCents: reduction,
        chargeDecidedAt: now, chargeDecidedById: scope.userId,
        ...(action === 'WAIVE' ? { billingStatus: 'WAIVED' as const } : {}),
      };
      guard = PENDING_CHARGE;
      Object.assign(meta, { adjusted: reduction > 0 && action === 'APPROVE', amountSet: !standard(task.chargePricing) });
      break;
    }
  }

  const { count } = await db.task.updateMany({ where: { AND: [{ id: task.id }, REVIEWABLE, guard] }, data });
  if (!count) throw conflict('Someone else just changed this charge. Reload and try again.');
  await db.deskChargeStep.create({ data: { taskId: task.id, agencyId: task.agencyId, kind: step.kind, actorId: scope.userId, note: step.note, cents: step.cents ?? null, reductionCents: step.reductionCents ?? null } });
  // No amounts and no notes: the audit log is read by people who may not see prices.
  await recordAudit(db, {
    actor: { id: scope.userId, role: scope.role }, action: AUDIT[action], entityType: 'Task', entityId: task.id, agencyId: task.agencyId,
    metadata: { ...meta, withNote: !!step.note }, ip: ctx.ip, userAgent: ctx.userAgent,
  });
  const fresh = await db.task.findUniqueOrThrow({ where: { id: task.id }, select: LIST_SELECT });
  return { charge: await chargeView(db, scope, fresh) };
}

/** Module 58: pending charges in the agencies, for the Agency Operations dashboard. Counts only. */
export async function pendingChargeCounts(db: Db, agencyIds: readonly string[] | 'ALL'): Promise<Map<string, number>> {
  const groups = await db.task.groupBy({
    by: ['agencyId'],
    where: { AND: [REVIEWABLE, PENDING_CHARGE, ...(agencyIds === 'ALL' ? [] : [{ agencyId: { in: [...agencyIds] } }])] },
    _count: { _all: true },
  });
  return new Map(groups.map((g) => [g.agencyId, g._count._all]));
}
