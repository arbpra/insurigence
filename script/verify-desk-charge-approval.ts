/**
 * Module 58: the internal approval of overage charges.
 *
 * Checked on temporary agencies, people, positions, a pod and a plan in the
 * live database (the live price list is read, never changed; the live
 * positions are never changed):
 *  - the labels and form; the permissions and limits given to the defaults once;
 *  - a charge recorded at completion is pending; reopening undoes a decision;
 *  - the steps: a VA who worked it flags (with a note), the pod's leader
 *    verifies, the Account Manager reviews; none required; each once, logged;
 *  - deciding: a listed price by `charges.approve`, the rest by `charges.price`,
 *    both with prices; adjusting down or waiving within the monthly limit per
 *    agency, everyone's together; the Super Admin without one; decided once;
 *  - who sees what: amounts only with prices, nothing for the agency;
 *  - the Charges page, the request panel, the dashboard and Usage, the
 *    positions screen, the navigation and the routes; nothing left behind.
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { NextRequest } from 'next/server';
import type { DeskAgencyReach, DeskDepartment, Task, TaskType, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createSession } from '../lib/auth';
import { DeskAccessError, resolveDeskScope, type DeskScope } from '../lib/desk/access';
import { loadBusinessCalendar } from '../lib/desk/business-time';
import { billingPeriodOf } from '../lib/desk/billing';
import {
  actOnCharge, approvalOf, chargeAbilities, chargeLimitOf, chargeView, getTaskCharge, listCharges, pendingChargeCounts, reductionsInMonth,
} from '../lib/desk/charge-approval';
import { APPROVAL_LABELS, approveBody, chargeAmountLine, limitLine } from '../lib/desk/charge-view';
import { CHARGE_LIMIT_DEFAULTS, DEFAULT_POSITIONS, PERMISSION_ADDITIONS, PERMISSIONS } from '../lib/desk/permission-catalogue';
import { itemAllowed, navAccess } from '../lib/desk/navigation';
import { applyChargeLimitDefaults, updatePosition } from '../lib/desk/positions';
import { getDashboards } from '../lib/desk/dashboards';
import { getTaskDetail } from '../lib/desk/task-api';
import { assignTask, changeTaskStatus, createTask } from '../lib/desk/tasks';
import { getAgencyUsage } from '../lib/desk/usage';
import { GET as chargesGet } from '../app/api/desk/charges/route';
import { GET as chargeGet, POST as chargePost } from '../app/api/desk/tasks/[id]/charge/route';

process.env.DESK_EMAIL_NOTIFICATIONS = 'off';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail: unknown = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== '' ? `  ${JSON.stringify(detail)}` : ''}`);
};
const section = (s: string) => console.log(`\n${s}`);

const TAG = `m58test${Date.now()}`;
const CODE = `M58T${TAG.slice(7)}`;
const MARKER = `${TAG}-limits`;
const CTX = { ip: '203.0.113.58', userAgent: 'verify-desk-charge-approval' };
const cleanup = { agencyIds: [] as string[], userIds: [] as string[] };
const DAY = 86_400_000;

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  const userId = { in: cleanup.userIds };
  const positions = (await prisma.deskPosition.findMany({ where: { code: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  const pods = (await prisma.pod.findMany({ where: { code: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  const plans = (await prisma.deskPlan.findMany({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm58test' } }] }, select: { id: true } })).map((p) => p.id);
  await prisma.deskChargeStep.deleteMany({ where: { OR: [{ agencyId }, { actorId: userId }] } });
  await prisma.deskCreditEntry.deleteMany({ where: { agencyId } });
  await prisma.deskCreditLot.deleteMany({ where: { agencyId } });
  await prisma.taskEvent.deleteMany({ where: { agencyId } });
  await prisma.task.updateMany({ where: { agencyId }, data: { parentTaskId: null } });
  await prisma.task.deleteMany({ where: { agencyId } });
  await prisma.accountClassification.deleteMany({ where: { agencyId } });
  await prisma.insuredAccount.deleteMany({ where: { agencyId } });
  const agencyPlans = (await prisma.agencyDeskPlan.findMany({ where: { OR: [{ agencyId }, { planId: { in: plans } }] }, select: { id: true } })).map((p) => p.id);
  await prisma.agencyAllowanceOverride.deleteMany({ where: { agencyDeskPlanId: { in: agencyPlans } } });
  await prisma.agencyDeskPlan.deleteMany({ where: { id: { in: agencyPlans } } });
  await prisma.deskPlanAllowance.deleteMany({ where: { planId: { in: plans } } });
  await prisma.deskPlan.deleteMany({ where: { id: { in: plans } } });
  for (const id of cleanup.agencyIds) await prisma.$runCommandRaw({ delete: 'DeskCounter', deletes: [{ q: { _id: { $regex: `^allowance:${id}:` } }, limit: 0 }] });
  await prisma.agencyPodAccess.deleteMany({ where: { OR: [{ agencyId }, { podId: { in: pods } }] } });
  await prisma.podMember.deleteMany({ where: { OR: [{ podId: { in: pods } }, { userId }] } });
  await prisma.pod.deleteMany({ where: { id: { in: pods } } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskPositionHolder.deleteMany({ where: { OR: [{ userId }, { positionId: { in: positions } }] } });
  await prisma.deskPosition.deleteMany({ where: { id: { in: positions } } });
  await prisma.deskJobRun.deleteMany({ where: { id: MARKER } });
  await prisma.deskNotification.deleteMany({ where: { OR: [{ agencyId }, { recipientId: userId }] } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: userId }, { entityId: { in: [...cleanup.agencyIds, ...plans, ...positions] } }] } });
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { OR: [{ id: userId }, { email: { startsWith: TAG } }] } });
  // The live scheduled run may have issued credits while the plan existed: removed again now the plan is gone.
  await prisma.deskCreditEntry.deleteMany({ where: { agencyId } });
  await prisma.deskCreditLot.deleteMany({ where: { agencyId } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
}

const status = async (fn: () => Promise<unknown>) => {
  try { await fn(); return 200; } catch (e) { if (e instanceof DeskAccessError) return e.status; throw e; }
};
const message = async (fn: () => Promise<unknown>) => {
  try { await fn(); return ''; } catch (e) { if (e instanceof DeskAccessError) return e.message; throw e; }
};
type Json = Record<string, any>;

(async () => {
  try {
    section('Pure: labels and the form');
    {
      ok('the approval labels', APPROVAL_LABELS.PENDING === 'Waiting for approval' && APPROVAL_LABELS.APPROVED.includes('eligible for invoicing') && APPROVAL_LABELS.WAIVED.includes('nothing charged'));
      ok('the amount line: listed, "from", custom, approved with what was taken off, waived', chargeAmountLine({ pricing: 'LISTED', cents: 1500, approval: 'PENDING' }) === '$15'
        && chargeAmountLine({ pricing: 'MINIMUM', cents: 17500, approval: 'PENDING' }) === 'From $175' && chargeAmountLine({ pricing: 'CUSTOM', cents: null, approval: 'PENDING' }).startsWith('Complex / Custom')
        && chargeAmountLine({ pricing: 'LISTED', cents: 1500, finalCents: 1000, reductionCents: 500, approval: 'APPROVED' }) === '$10 approved ($15, $5 taken off)'
        && chargeAmountLine({ pricing: 'CUSTOM', cents: null, finalCents: 25000, approval: 'APPROVED' }).startsWith('$250 approved') && chargeAmountLine({ pricing: 'LISTED', cents: 700, approval: 'WAIVED' }) === 'Waived ($7)');
      ok('the limit line: what is left, none, no limit', limitLine(10000, 2500, 'December 2026').startsWith('You may take up to $75 more') && limitLine(0, 0, 'x').includes('does not adjust')
        && limitLine(null, 300, 'December 2026').startsWith('No limit'));
      const a = approveBody('$1,250.50', ' because ');
      ok('the approve form sends cents and a trimmed note; empty = the listed amount', 'body' in a && a.body.cents === 125050 && a.body.note === 'because'
        && 'body' in approveBody('', '') && !('cents' in (approveBody('', '') as Json).body));
      ok('…refuses $0, an amount it can\'t read, above $1,000,000, or a long note', 'error' in approveBody('0', '') && 'error' in approveBody('12.345', '')
        && 'error' in approveBody('1000000.01', '') && 'error' in approveBody('', 'x'.repeat(501)));
    }

    section('Permissions and limits');
    {
      const keys = PERMISSIONS.map((p) => p.key) as string[];
      ok('two new permissions: approve charges, price non-standard charges', keys.includes('charges.approve') && keys.includes('charges.price'));
      const add = (k: string) => PERMISSION_ADDITIONS.find((x) => x.key === k)?.codes.join();
      ok('given once to the COO, the Director of Agency Operations and the Senior AM; pricing to the COO and the Director only', add('charges.approve') === 'COO,DIRECTOR_AGENCY_OPS,SENIOR_AM' && add('charges.price') === 'COO,DIRECTOR_AGENCY_OPS');
      const def = (c: string) => DEFAULT_POSITIONS.find((p) => p.code === c)!;
      ok('the default limits: Senior AM $100, Director $500, COO $1,000; none for the others', def('SENIOR_AM').chargeLimitCents === 10_000 && def('DIRECTOR_AGENCY_OPS').chargeLimitCents === 50_000
        && def('COO').chargeLimitCents === 100_000 && !def('AM').chargeLimitCents && !def('VA').chargeLimitCents && !def('DIRECTOR_VIRTUAL_OPS').chargeLimitCents
        && CHARGE_LIMIT_DEFAULTS.map((d) => `${d.code}:${d.cents}`).join() === 'COO:100000,DIRECTOR_AGENCY_OPS:50000,SENIOR_AM:10000');
      ok('the Director of Virtual Operations has no billing authority by default', !def('DIRECTOR_VIRTUAL_OPS').permissions.some((k) => k.startsWith('charges.')));

      // Given once, on default positions without one (test positions stand in for them).
      const sys = await prisma.deskPosition.create({ data: { code: `${TAG}_SYS`, name: `${TAG} sys`, department: 'AGENCY_OPERATIONS', reach: 'ALL', permissions: [], isSystem: true, sortOrder: 990 } });
      const sys2 = await prisma.deskPosition.create({ data: { code: `${TAG}_SYS2`, name: `${TAG} sys2`, department: 'AGENCY_OPERATIONS', reach: 'ALL', permissions: [], isSystem: true, sortOrder: 991, chargeLimitCents: 777 } });
      const defaults = [{ code: sys.code, cents: 1234 }, { code: sys2.code, cents: 999 }];
      const first = await applyChargeLimitDefaults(prisma, MARKER, defaults);
      const after = await prisma.deskPosition.findMany({ where: { id: { in: [sys.id, sys2.id] } }, select: { code: true, chargeLimitCents: true } });
      ok('the seed gives a limit to a default position without one, never over one already set', first.length === 1 && after.find((p) => p.code === sys.code)?.chargeLimitCents === 1234
        && after.find((p) => p.code === sys2.code)?.chargeLimitCents === 777, { first, after });
      await prisma.deskPosition.update({ where: { id: sys.id }, data: { chargeLimitCents: null } });
      ok('…once: removed by the Super Admin, it stays removed', (await applyChargeLimitDefaults(prisma, MARKER, defaults)).length === 0
        && (await prisma.deskPosition.findUnique({ where: { id: sys.id } }))?.chargeLimitCents === null && !!(await prisma.deskJobRun.findUnique({ where: { id: MARKER } })));
    }

    // ── Fixture ──
    const cal = await loadBusinessCalendar(prisma);
    const now = new Date();
    const M = billingPeriodOf(now, cal.timeZone);
    const agency = async (n: string) => {
      const a = await prisma.agency.create({ data: { name: `${TAG} ${n}`, deskEnabled: true } });
      cleanup.agencyIds.push(a.id);
      return a;
    };
    const A = await agency('Alpha');
    const Z = await agency('Other');
    const person = async (n: string, role: UserRole, agencyId: string | null = null) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, firstName: TAG, lastName: n, role, passwordHash: `secret-${TAG}`, mustChangePassword: false, isActive: true, agencyId, ...(agencyId ? { bookAccess: 'ALL' as const } : {}) } });
      cleanup.userIds.push(u.id);
      return u;
    };
    const ids = new Map<string, string>();
    for (const [i, d] of DEFAULT_POSITIONS.entries()) {
      // The Senior AM's limit is $10 here, so a few small charges reach it.
      const limit = d.code === 'SENIOR_AM' ? 1_000 : d.chargeLimitCents ?? null;
      const p = await prisma.deskPosition.create({ data: { code: `${TAG}_${d.code}`, name: `${TAG} ${d.name}`, department: d.department as DeskDepartment, reach: d.reach as DeskAgencyReach, permissions: [...d.permissions], sortOrder: 900 + i, chargeLimitCents: limit } });
      ids.set(d.code, p.id);
    }
    const hold = (userId: string, code: string) => prisma.deskPositionHolder.create({ data: { userId, positionId: ids.get(code)! } });
    const dao = await person('dao', 'ACCOUNT_MANAGER'); await hold(dao.id, 'DIRECTOR_AGENCY_OPS');
    const dvo = await person('dvo', 'DESK_VA'); await hold(dvo.id, 'DIRECTOR_VIRTUAL_OPS');
    const senior = await person('senior', 'ACCOUNT_MANAGER'); await hold(senior.id, 'SENIOR_AM');
    const am = await person('am', 'ACCOUNT_MANAGER'); await hold(am.id, 'AM');
    const va = await person('va', 'DESK_VA'); await hold(va.id, 'VA');
    const lead = await person('lead', 'DESK_VA'); await hold(lead.id, 'POD_LEADER');
    const va2 = await person('va2', 'DESK_VA'); await hold(va2.id, 'VA');
    const owner = await person('owner', 'ADMIN', A.id);
    // No position: their role's default (none for an Account Manager, the COO's for a Desk admin).
    const bareAm = await person('bare-am', 'ACCOUNT_MANAGER');
    const bareAdmin = await person('bare-admin', 'DESK_ADMIN');
    await prisma.agencyDeskAssignment.create({ data: { agencyId: A.id, primaryAmId: am.id, backupAmId: senior.id } });
    await prisma.agencyDeskAssignment.create({ data: { agencyId: Z.id, primaryAmId: am.id } });
    const pod = await prisma.pod.create({ data: { code: `${TAG}_P`, name: `${TAG} pod`, sortOrder: 990 } });
    const pod2 = await prisma.pod.create({ data: { code: `${TAG}_Q`, name: `${TAG} pod 2`, sortOrder: 991 } });
    await prisma.podMember.createMany({ data: [{ podId: pod.id, userId: va.id }, { podId: pod.id, userId: lead.id, isLead: true }, { podId: pod2.id, userId: va2.id, isLead: true }] });
    await prisma.agencyPodAccess.create({ data: { agencyId: A.id, podId: pod.id } });

    const S = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sDao, sDvo, sSenior, sAm, sVa, sLead, sVa2, sOwner] = await Promise.all([dao, dvo, senior, am, va, lead, va2, owner].map(S));
    const sSuper = { ...sDao, role: 'SUPER_ADMIN' } as DeskScope;
    const denied = (u: { id: string }) => prisma.deskAuditLog.count({ where: { actorId: u.id, action: 'access.denied' } });
    const withPerms = (s: DeskScope, add: string[]) => ({ ...s, permissions: [...('permissions' in s ? s.permissions : []), ...add] }) as DeskScope;

    // A temporary plan: 1 COI a month, no endorsements, renewals or new business.
    const plan = await prisma.deskPlan.create({
      data: {
        code: `${CODE}_P`, name: `${TAG} plan`, monthlyPriceCents: 100n,
        allowances: { create: [{ category: 'COI', monthlyUnits: 1 }, { category: 'ENDORSEMENT', monthlyUnits: 0 }, { category: 'RENEWAL', monthlyUnits: 0 }, { category: 'NEW_BUSINESS', monthlyUnits: 0 }, { category: 'SERVICE', monthlyUnits: null }] },
      },
    });
    await prisma.agencyDeskPlan.create({ data: { agencyId: A.id, planId: plan.id, startsOn: new Date(now.getTime() - 40 * DAY) } });
    const acct = async (n: string, serviceClass: 'SMALL_COMMERCIAL' | 'MIDDLE_MARKET' | 'COMPLEX_CUSTOM') => {
      const a = await prisma.insuredAccount.create({ data: { agencyId: A.id, name: `${TAG} ${n}`, nameKey: `${TAG} ${n}`.toLowerCase() } });
      await prisma.accountClassification.create({ data: { agencyId: A.id, insuredId: a.id, serviceClass, setById: am.id, setAt: new Date() } });
      return a;
    };
    const small = await acct('Small', 'SMALL_COMMERCIAL');
    const custom = await acct('Custom', 'COMPLEX_CUSTOM');
    // A middle-market renewal is priced "from" (the live price list).
    const middle = await acct('Middle', 'MIDDLE_MARKET');
    const reload = (t: { id: string }) => prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    /** A request in the test pod, worked and completed by the VA. */
    const done = async (type: TaskType, insuredId = small.id, complexity: 'STANDARD' | 'COMPLEX' = 'STANDARD') => {
      const t = await createTask(prisma, sAm, { agencyId: A.id, type, title: `${TAG} ${type}`, insuredId });
      await prisma.task.update({ where: { id: t.id }, data: { podId: pod.id, complexity } });
      await assignTask(prisma, sAm, t.id, va.id);
      await changeTaskStatus(prisma, sVa, t.id, 'IN_PROGRESS');
      await changeTaskStatus(prisma, sVa, t.id, 'COMPLETED');
      return reload(t);
    };
    const act = (scope: DeskScope, t: { id: string }, body: Json) => actOnCharge(prisma, scope, t.id, body, CTX);

    section('Recorded at completion');
    const coi1 = await done('COI');
    const coi2 = await done('COI');
    const end1 = await done('ENDORSEMENT');
    const end2 = await done('ENDORSEMENT');
    const end3 = await done('ENDORSEMENT', small.id, 'COMPLEX');
    const ren = await done('RENEWAL', middle.id);
    const nb = await done('NEW_BUSINESS', custom.id);
    const coi4 = await done('COI');
    const coi5 = await done('COI');
    const coi6 = await done('COI');
    {
      ok('work within the allowance has no charge to approve', coi1.billingClass === 'INCLUDED' && coi1.chargeApproval === null && approvalOf(coi1) === null);
      ok('an overage is recorded as pending approval', coi2.billingClass === 'OVERAGE' && coi2.chargeApproval === 'PENDING' && coi2.billingStatus === 'UNBILLED' && coi2.chargePricing === 'LISTED' && coi2.chargeCents! > 0);
      ok('…a listed price, a "from" price, Complex / Custom', end1.chargePricing === 'LISTED' && end3.chargePricing === 'LISTED' && end3.chargeCents! > end1.chargeCents!
        && ren.chargePricing === 'MINIMUM' && ren.chargeCents! > 0 && nb.chargePricing === 'CUSTOM' && nb.chargeCents === null, [ren.chargePricing, nb.chargePricing]);
      ok('a charge recorded before Module 58 (no approval) reads as pending', approvalOf({ billingClass: 'OVERAGE', billingStatus: 'UNBILLED', chargeApproval: null }) === 'PENDING'
        && approvalOf({ billingClass: 'OVERAGE', billingStatus: 'WAIVED', chargeApproval: null }) === 'WAIVED');
      ok('the dashboard counts the charges to approve', (await pendingChargeCounts(prisma, [A.id])).get(A.id) === 9);
    }

    section('The steps: flag, verify, review');
    {
      ok('the VA who worked it flags it, with a note', await status(() => act(sVa, coi2, { action: 'FLAG' })) === 400 && await status(() => act(sVa, coi2, { action: 'FLAG', note: ' ' })) === 400);
      const flagged = await act(sVa, coi2, { action: 'FLAG', note: 'Two certificates, not one.' });
      ok('…flagged; what the VA sees: the flag, no amounts, nothing more to do', !!flagged.charge?.flaggedAt && flagged.charge.steps.length === 1 && flagged.charge.steps[0].kind === 'FLAGGED'
        && !('cents' in flagged.charge) && !Object.entries(flagged.charge.can).some(([k, v]) => k !== 'seesAmounts' && v));
      ok('…once', await status(() => act(sVa, coi2, { action: 'FLAG', note: 'again' })) === 409);
      ok('work within the allowance can be flagged too, for its billing to be looked at', !!(await act(sVa, coi1, { action: 'FLAG', note: 'This was complex.' })).charge?.flaggedAt);
      await act(sVa, end1, { action: 'FLAG', note: 'Rush, at the agency\'s request.' });
      const before = await denied(va2) + await denied(am) + await denied(va);
      ok('not by a VA outside the pod (not found) or the agency (not found)', await status(() => act(sVa2, coi2, { action: 'FLAG', note: 'x' })) === 404
        && await status(() => act(sOwner, coi2, { action: 'FLAG', note: 'x' })) === 404 && await status(() => getTaskCharge(prisma, sOwner, coi2.id, CTX)) === 404);
      ok('verified only by the pod\'s leader: not the Account Manager, not the VA who flagged it', await status(() => act(sAm, coi2, { action: 'VERIFY' })) === 403
        && await status(() => act(sVa, coi2, { action: 'VERIFY' })) === 403);
      ok('…the refusals logged', (await denied(va2) + await denied(am) + await denied(va)) >= before + 3);
      const verified = await act(sLead, coi2, { action: 'VERIFY', note: 'Checked: two.' });
      ok('the Pod Leader verifies it, on work they could not otherwise open', !!verified.charge?.verifiedAt && !('cents' in verified.charge!));
      ok('…once', await status(() => act(sLead, coi2, { action: 'VERIFY' })) === 409);
      ok('reviewed by the Account Manager, not a VA', await status(() => act(sVa, coi2, { action: 'REVIEW' })) === 403
        && !!(await act(sAm, coi2, { action: 'REVIEW', note: 'Please charge one, not two.' })).charge?.reviewedAt);
      ok('…not where there is neither a charge nor a flag', await status(() => act(sAm, coi1, { action: 'REVIEW' })) === 200
        && (await message(async () => act(sAm, await done('OTHER'), { action: 'REVIEW' }))).includes('no charge or flag'));
      const amView = (await getTaskCharge(prisma, sAm, coi2.id, CTX)).charge!;
      ok('the Account Manager sees every step and note, never amounts; may not decide', amView.steps.map((s) => s.kind).join() === 'FLAGGED,VERIFIED,REVIEWED'
        && amView.steps[2].note === 'Please charge one, not two.' && !('cents' in amView) && !amView.can.approve && !amView.can.waive && amView.limit === null);
      const sv = (await getTaskCharge(prisma, sSenior, coi2.id, CTX)).charge!;
      ok('the Senior AM sees the amount, the steps and their month\'s room', 'cents' in sv && sv.cents === coi2.chargeCents && sv.can.approve && sv.can.waive && !sv.can.setAmount
        && sv.limit?.limitCents === 1_000 && sv.limit.usedCents === 0 && sv.steps.length === 3);
      const audits = await prisma.deskAuditLog.findMany({ where: { agencyId: A.id, action: { in: ['charge.flagged', 'charge.verified', 'charge.reviewed'] } } });
      ok('each step logged, without the note', audits.length >= 5 && audits.every((a) => !JSON.stringify(a.metadata).includes('certificates')));
    }

    section('The Charges page');
    {
      const amList = await listCharges(prisma, sAm, { tab: 'PENDING' }, CTX);
      ok('the Account Manager: the agency\'s pending charges, oldest first, no amounts', amList.items.length === 9 && amList.items[0].id === coi2.id && amList.items.every((i) => !('cents' in i)) && amList.limit === null);
      const sList = await listCharges(prisma, sSenior, { tab: 'PENDING' }, CTX);
      ok('the Senior AM: with amounts and the month taken off so far', sList.items.every((i) => 'cents' in i && i.monthReducedCents === 0) && sList.limit?.limitCents === 1_000);
      const leadPending = await listCharges(prisma, sLead, { tab: 'PENDING' }, CTX);
      const leadFlags = await listCharges(prisma, sLead, { tab: 'FLAGGED' }, CTX);
      ok('the Pod Leader: no charges, but the flags in their pod, with the note, to verify', leadPending.items.length === 0 && leadFlags.items.length === 3
        && leadFlags.items.find((i) => i.id === end1.id)?.can.verify === true && leadFlags.items.find((i) => i.id === end1.id)?.flag?.note === 'Rush, at the agency\'s request.'
        && leadFlags.items.every((i) => !('cents' in i) && !i.opens));
      const before = await denied(va) + await denied(dvo);
      ok('not a VA, nor the Director of Virtual Operations (no billing authority); refusals logged', await status(() => listCharges(prisma, sVa, {}, CTX)) === 403
        && await status(() => listCharges(prisma, sDvo, {}, CTX)) === 403 && (await denied(va) + await denied(dvo)) === before + 2);
      ok('approved and waived by month: a month needed', await status(() => listCharges(prisma, sSenior, { tab: 'APPROVED' }, CTX)) === 400
        && (await listCharges(prisma, sSenior, { tab: 'APPROVED', period: M }, CTX)).items.length === 0);
      ok('not another agency\'s charges', amList.items.every((i) => i.agency.id === A.id));
    }

    section('Deciding');
    let used = 0;
    {
      const before = await denied(am);
      ok('not the Account Manager: approving needs prices; logged', await status(() => act(sAm, coi2, { action: 'APPROVE' })) === 403 && await denied(am) === before + 1);
      const approved = await act(sSenior, coi2, { action: 'APPROVE' });
      const c2 = await reload(coi2);
      ok('the Senior AM approves a listed charge at its price: eligible for invoicing', approved.charge?.approval === 'APPROVED' && c2.chargeFinalCents === c2.chargeCents && c2.chargeReductionCents === 0
        && c2.billingStatus === 'UNBILLED' && c2.chargeDecidedById === senior.id && !!c2.chargeDecidedAt);
      ok('…once', await status(() => act(sSenior, coi2, { action: 'APPROVE' })) === 409 && await status(() => act(sDao, coi2, { action: 'WAIVE', note: 'x' })) === 409);
      ok('…and nothing more on it: no flag, no review', await status(() => act(sAm, coi2, { action: 'REVIEW' })) === 409);
      const L1 = end1.chargeCents!;
      ok('a listed charge is never raised', await status(() => act(sSenior, end1, { action: 'APPROVE', cents: L1 + 1, note: 'more' })) === 400);
      ok('an adjustment says why', await status(() => act(sSenior, end1, { action: 'APPROVE', cents: L1 - 500 })) === 400);
      ok('…amounts in whole cents above $0', await status(() => act(sSenior, end1, { action: 'APPROVE', cents: 0, note: 'x' })) === 400
        && await status(() => act(sSenior, end1, { action: 'APPROVE', cents: 10.5, note: 'x' })) === 400 && await status(() => act(sSenior, end1, { action: 'APPROVE', cents: '900', note: 'x' })) === 400);
      await act(sSenior, end1, { action: 'APPROVE', cents: L1 - 500, note: 'Rush not agreed.' });
      used += 500;
      const e1 = await reload(end1);
      ok('adjusted down within the limit: what was taken off is recorded', e1.chargeApproval === 'APPROVED' && e1.chargeFinalCents === L1 - 500 && e1.chargeReductionCents === 500
        && await reductionsInMonth(prisma, A.id, M) === used);
      const L2 = end2.chargeCents!;
      const over = await message(() => act(sSenior, end2, { action: 'APPROVE', cents: L2 - 600, note: 'Goodwill.' }));
      ok('beyond the Senior AM\'s monthly limit for the agency: refused, saying why', over.includes('beyond your limit of $10') && over.includes('$5 already'), over);
      await act(sDao, end2, { action: 'APPROVE', cents: L2 - 600, note: 'Goodwill.' });
      used += 600;
      ok('…the Director of Agency Operations, with a higher limit, may', (await reload(end2)).chargeReductionCents === 600 && await reductionsInMonth(prisma, A.id, M) === used);
      ok('everyone\'s adjustments count together: the Senior AM can no longer take even $1 off this month', (await message(() => act(sSenior, coi4, { action: 'APPROVE', cents: coi4.chargeCents! - 1, note: 'x' }))).includes('beyond your limit'));
      ok('a waiver says why', await status(() => act(sDao, end3, { action: 'WAIVE' })) === 400);
      await act(sDao, end3, { action: 'WAIVE', note: 'Our mistake.' });
      used += end3.chargeCents!;
      const e3 = await reload(end3);
      ok('waived: nothing charged, billing status waived, the whole amount counted toward the limit', e3.chargeApproval === 'WAIVED' && e3.chargeFinalCents === 0 && e3.billingStatus === 'WAIVED'
        && e3.chargeReductionCents === end3.chargeCents && await reductionsInMonth(prisma, A.id, M) === used);

      ok('a position without a limit approves at the price only', await chargeLimitOf(prisma, sAm) === 0
        && (await message(() => act(withPerms(sAm, ['charges.approve', 'billing.prices']), coi4, { action: 'APPROVE', cents: coi4.chargeCents! - 100, note: 'x' }))).includes('does not allow adjusting')
        && (await act(withPerms(sAm, ['charges.approve', 'billing.prices']), coi4, { action: 'APPROVE' })).charge?.approval === 'APPROVED');
      ok('each person\'s limit: the highest of their positions\', their role\'s default without one, none for the Super Admin', await chargeLimitOf(prisma, sSenior) === 1_000
        && await chargeLimitOf(prisma, sDao) === 50_000 && await chargeLimitOf(prisma, sSuper) === null
        && await chargeLimitOf(prisma, { kind: 'PLATFORM', userId: bareAm.id, role: 'ACCOUNT_MANAGER', permissions: [], sensitivities: [] }) === 0
        && await chargeLimitOf(prisma, { kind: 'PLATFORM', userId: bareAdmin.id, role: 'DESK_ADMIN', permissions: [], sensitivities: [] }) === 100_000);

      ok('a "from" price: not the Senior AM, who is told who sets it', (await message(() => act(sSenior, ren, { action: 'APPROVE' }))).includes('Director of Agency Operations or the COO')
        && await status(() => act(sSenior, ren, { action: 'WAIVE', note: 'x' })) === 403);
      const R = ren.chargeCents!;
      await act(sDao, ren, { action: 'APPROVE', cents: R - 2_500, note: 'Simpler than it looked.' });
      used += 2_500;
      ok('…the Director sets it: going below the "from" price counts toward the limit', (await reload(ren)).chargeFinalCents === R - 2_500 && await reductionsInMonth(prisma, A.id, M) === used);
      ok('Complex / Custom: the amount must be given', await status(() => act(sDao, nb, { action: 'APPROVE' })) === 400);
      await act(sDao, nb, { action: 'APPROVE', cents: 25_000, note: 'Agreed with the agency.' });
      const n = await reload(nb);
      ok('…priced by the Director: nothing taken off, so no limit used', n.chargeFinalCents === 25_000 && n.chargeReductionCents === 0 && await reductionsInMonth(prisma, A.id, M) === used);

      const race = await Promise.allSettled([act(sDao, coi5, { action: 'APPROVE' }), act(sSenior, coi5, { action: 'APPROVE' })]);
      ok('two decisions at the same moment: one wins, the other is refused', race.filter((r) => r.status === 'fulfilled').length === 1
        && race.some((r) => r.status === 'rejected' && r.reason instanceof DeskAccessError && r.reason.status === 409));

      const steps = await prisma.deskChargeStep.findMany({ where: { taskId: end1.id, kind: 'APPROVED' } });
      ok('the decision is in the request\'s steps, with the amount and the note', steps.length === 1 && steps[0].cents === L1 - 500 && steps[0].reductionCents === 500 && steps[0].note === 'Rush not agreed.');
      const decided = await prisma.deskAuditLog.findMany({ where: { agencyId: A.id, action: { in: ['charge.approved', 'charge.waived'] } } });
      ok('decisions logged, without amounts or notes', decided.length >= 7 && decided.every((a) => !/cents|Rush not|Goodwill/i.test(JSON.stringify(a.metadata)))
        && decided.some((a) => (a.metadata as Json)?.adjusted === true));
      const sv = (await getTaskCharge(prisma, sSenior, end1.id, CTX)).charge!;
      ok('the request shows who decided, what was approved and what was taken off', sv.approval === 'APPROVED' && sv.decidedBy?.includes('senior') && sv.finalCents === L1 - 500 && sv.reductionCents === 500
        && sv.steps.some((s) => s.kind === 'APPROVED' && 'cents' in s && s.cents === L1 - 500));
      const flags = await listCharges(prisma, sSenior, { tab: 'APPROVED', period: M }, CTX);
      ok('the month\'s approved charges, newest first', flags.items.length >= 5 && flags.items.every((i) => i.approval === 'APPROVED')
        && (await listCharges(prisma, sSenior, { tab: 'WAIVED', period: M }, CTX)).items.some((i) => i.id === end3.id));
    }

    section('Reopening, the agency, Usage');
    {
      const reopened = await changeTaskStatus(prisma, sAm, end1.id, 'IN_PROGRESS', { reason: 'One more change.' });
      const r = await reload(end1);
      ok('reopening undoes the decision and the review; what was taken off no longer counts', reopened.status === 'IN_PROGRESS' && r.chargeApproval === null && r.chargeFinalCents === null
        && r.chargeReductionCents === null && r.chargeFlaggedAt === null && r.chargeDecidedById === null && await reductionsInMonth(prisma, A.id, M) === used - 500);
      const ev = await prisma.taskEvent.findFirst({ where: { taskId: end1.id, kind: 'STATUS_CHANGED' }, orderBy: { createdAt: 'desc' } });
      ok('…the history says an approval was undone', (ev?.metadata as Json)?.billingUndone?.approval === 'APPROVED', ev?.metadata);
      await changeTaskStatus(prisma, sAm, end1.id, 'COMPLETED');
      ok('…completed again: pending again, reviewed afresh', (await reload(end1)).chargeApproval === 'PENDING');

      const detail = JSON.stringify(await getTaskDetail(prisma, sOwner, coi2.id, CTX));
      ok('the agency never sees the approval or its steps', !/chargeApproval|chargeFinal|reduction|FLAGGED|Pod Leader/i.test(detail));
      const usage = await getAgencyUsage(prisma, sDao, A.id, { period: M, now }, CTX);
      ok('Usage: to approve, approved (with the approved total, for prices) and waived', usage.charges.pending === 2 && usage.charges.approved === 6 && usage.charges.waived === 1
        && usage.charges.approvedCents! > 0 && usage.tasks.find((t) => t.id === end3.id)?.charge?.approval === 'WAIVED', usage.charges);
      const noPrices = await getAgencyUsage(prisma, sDvo, A.id, { period: M, now }, CTX);
      ok('…without prices, the counts only', noPrices.charges.approvedCents === null && noPrices.tasks.every((t) => !t.charge || t.charge.finalCents === null));
      ok('the dashboard count follows', (await pendingChargeCounts(prisma, [A.id])).get(A.id) === 2);
      // The Director's dashboard reaches every agency: at least this one's two.
      ok('…on the Agency Operations dashboard', ((await getDashboards(prisma, sDao, {}, CTX)) as Json).agency?.awaiting?.charges >= 2);
      void coi6;
    }

    section('Positions, navigation, screens and routes');
    {
      const sen = ids.get('SENIOR_AM')!;
      ok('the Super Admin sets a position\'s limit, in whole cents up to $1,000,000, or none', (await updatePosition(prisma, sSuper, sen, { chargeLimitCents: 2_500 }, CTX)).changed.includes('chargeLimitCents')
        && await status(() => updatePosition(prisma, sSuper, sen, { chargeLimitCents: -1 }, CTX)) === 400 && await status(() => updatePosition(prisma, sSuper, sen, { chargeLimitCents: 1.5 }, CTX)) === 400
        && await status(() => updatePosition(prisma, sSuper, sen, { chargeLimitCents: 100_000_001 }, CTX)) === 400
        && (await updatePosition(prisma, sSuper, sen, { chargeLimitCents: null }, CTX)).changed.includes('chargeLimitCents') && await chargeLimitOf(prisma, sSenior) === 0);
      ok('…nobody else', await status(() => updatePosition(prisma, sDao, sen, { chargeLimitCents: 99_999 }, CTX)) === 403);
      const nav = (s: DeskScope) => itemAllowed('/desk-ops/charges', navAccess(s));
      ok('Charges in the navigation: the Account Manager, Senior AM, Director, a Pod Leader; not a VA, the Director of Virtual Operations or the agency',
        nav(sAm) && nav(sSenior) && nav(sDao) && nav(sLead) && !nav(sVa) && !nav(sDvo) && !nav(sOwner));

      const view = readFileSync('app/components/desk/charges/ChargesView.tsx', 'utf8');
      const panel = readFileSync('app/components/desk/charges/ChargePanel.tsx', 'utf8');
      const actions = readFileSync('app/components/desk/charges/ChargeActions.tsx', 'utf8');
      const clientOnly = (src: string) => !/from '@\/lib\/(prisma|desk\/(charge-approval|access|tasks|positions))'/.test(src.replace(/import type[^\n]*\n/g, ''));
      ok('the screens take only types from the server code', clientOnly(view) && clientOnly(panel) && clientOnly(actions));
      ok('the Charges page: tabs, a month, the rows and the limit', ['desk-charges-tab-', 'desk-charges-period', 'desk-charge-row', 'desk-charge-limit'].every((t) => view.includes(t))
        && readFileSync('app/(desk)/desk-ops/charges/page.tsx', 'utf8').includes('<ChargesView'));
      ok('the request page: the charge review, on completed requests', readFileSync('app/components/desk/workspace/TaskWorkspace.tsx', 'utf8').includes('<ChargePanel')
        && ['desk-task-charge-approval', 'desk-task-charge-steps', 'desk-task-charge-limit'].every((t) => panel.includes(t))
        && ['desk-charge-flag', 'desk-charge-amount', 'desk-charge-note', 'desk-charge-save'].every((t) => actions.includes(t) || actions.includes('desk-charge-${')));
      ok('the dashboard, Usage and the positions screen', readFileSync('app/components/desk/dashboards/DepartmentDashboards.tsx', 'utf8').includes('desk-dash-charges')
        && readFileSync('app/components/desk/usage/UsageAuditView.tsx', 'utf8').includes('to approve')
        && readFileSync('app/components/desk/admin/PositionManager.tsx', 'utf8').includes('desk-position-charge-limit'));

      const [tAm, tVa, tSenior, tOwner] = await Promise.all([createSession(am.id), createSession(va.id), createSession(senior.id), createSession(owner.id)]);
      const req = (url: string, method: string, token: string | null, body?: unknown) => new NextRequest(`http://localhost${url}`, {
        method, headers: { ...(token ? { cookie: `session_token=${token}` } : {}), 'content-type': 'application/json' }, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
      });
      const list = await chargesGet(req('/api/desk/charges?tab=PENDING', 'GET', tAm));
      ok('the list: 200 for the Account Manager, 403 for a VA, 401 signed out', list.status === 200 && ((await list.json()) as Json).items.length === 2
        && (await chargesGet(req('/api/desk/charges', 'GET', tVa))).status === 403 && (await chargesGet(req('/api/desk/charges', 'GET', null))).status === 401);
      const p = { params: Promise.resolve({ id: coi5.id }) };
      const one = await chargeGet(req(`/api/desk/tasks/${coi5.id}/charge`, 'GET', tSenior), p);
      ok('a request\'s charge: 200 with the amount for the Senior AM; 404 for the agency; 401 signed out', one.status === 200 && 'cents' in ((await one.json()) as Json).charge
        && (await chargeGet(req(`/api/desk/tasks/${coi5.id}/charge`, 'GET', tOwner), p)).status === 404 && (await chargeGet(req(`/api/desk/tasks/${coi5.id}/charge`, 'GET', null), p)).status === 401);
      const pending = await prisma.task.findFirstOrThrow({ where: { agencyId: A.id, chargeApproval: 'PENDING', id: { not: end1.id } } });
      const pp = { params: Promise.resolve({ id: pending.id }) };
      const reviewed = await chargePost(req(`/api/desk/tasks/${pending.id}/charge`, 'POST', tAm, { action: 'REVIEW', note: 'Fine.' }), pp);
      ok('acting: 200 for a review; 400 for no body or an unknown action; 401 signed out', reviewed.status === 200 && !!((await reviewed.json()) as Json).charge.reviewedAt
        && (await chargePost(req(`/api/desk/tasks/${pending.id}/charge`, 'POST', tAm, 'not json'), pp)).status === 400
        && (await chargePost(req(`/api/desk/tasks/${pending.id}/charge`, 'POST', tAm, { action: 'BILL' }), pp)).status === 400
        && (await chargePost(req(`/api/desk/tasks/${pending.id}/charge`, 'POST', null, { action: 'REVIEW' }), pp)).status === 401);
      const zAcct = await prisma.insuredAccount.create({ data: { agencyId: Z.id, name: `${TAG} Z`, nameKey: `${TAG} z` } });
      const z = await createTask(prisma, sAm, { agencyId: Z.id, type: 'COI', title: `${TAG} other`, insuredId: zAcct.id });
      ok('another agency\'s request: not found for the Senior AM, who doesn\'t reach it', await status(() => getTaskCharge(prisma, sSenior, z.id, CTX)) === 404
        && await status(() => act(sSenior, z, { action: 'APPROVE' })) === 404);
      void chargeView;
    }

    section('Edge cases');
    {
      const without = (s: DeskScope, drop: string[]) => ({ ...s, permissions: ('permissions' in s ? s.permissions : []).filter((k) => !drop.includes(k)) }) as DeskScope;
      const sub = await done('COI');
      await prisma.task.update({ where: { id: sub.id }, data: { parentTaskId: coi6.id } });
      const nonBill = await done('COI');
      await prisma.task.update({ where: { id: nonBill.id }, data: { nonBillable: true } });
      ok('a subtask has no charge of its own to review', (await getTaskCharge(prisma, sDao, sub.id, CTX)).charge === null && await status(() => act(sDao, sub, { action: 'APPROVE' })) === 409);
      ok('…nor does non-billable work', (await getTaskCharge(prisma, sDao, nonBill.id, CTX)).charge === null && await status(() => act(sDao, nonBill, { action: 'APPROVE' })) === 409);

      const off = await prisma.deskPosition.create({ data: { code: `${TAG}_OFF`, name: `${TAG} off`, department: 'AGENCY_OPERATIONS', reach: 'ALL', permissions: [], sortOrder: 995, chargeLimitCents: 99_999, isActive: false } });
      await prisma.deskPositionHolder.create({ data: { userId: senior.id, positionId: off.id } });
      ok('a switched-off position\'s limit doesn\'t count', await chargeLimitOf(prisma, sSenior) === 0);
      await prisma.deskPositionHolder.deleteMany({ where: { positionId: off.id } });

      const f1 = await done('COI');
      ok('flagging needs the work permission', chargeAbilities(sVa, f1, true).flag && !chargeAbilities(without(sVa, ['requests.work']), f1, true).flag);
      ok('reviewing needs the billing review permission', chargeAbilities(sAm, f1, true).review && !chargeAbilities(without(sAm, ['requests.classify']), f1, true).review);
      ok('a note longer than 500 characters is refused', await status(() => act(sVa, f1, { action: 'FLAG', note: 'x'.repeat(501) })) === 400);
      await act(sVa, f1, { action: 'FLAG', note: 'Extra work.' });
      const flagged1 = await reload(f1);
      ok('only the leader of that pod verifies, not the leader of another pod', chargeAbilities(sLead, flagged1, false, va.id).verify
        && !chargeAbilities({ ...sLead, leads: [pod2.id] } as DeskScope, flagged1, false, va.id).verify);
      await act(sLead, f1, { action: 'VERIFY' });
      const leadFlags = (await listCharges(prisma, sLead, { tab: 'FLAGGED' }, CTX)).items;
      const amFlags = (await listCharges(prisma, sAm, { tab: 'FLAGGED' }, CTX)).items;
      ok('once verified, the Pod Leader no longer sees the flag\'s note; the Account Manager does', leadFlags.find((i) => i.id === f1.id)?.flag?.note === null
        && amFlags.find((i) => i.id === f1.id)?.flag?.note === 'Extra work.');
      ok('the flagged tab: undecided work only', amFlags.some((i) => i.id === coi1.id) && !amFlags.some((i) => i.id === coi2.id) && !leadFlags.some((i) => i.id === coi2.id));

      const own = await createTask(prisma, sAm, { agencyId: A.id, type: 'COI', title: `${TAG} lead's own`, insuredId: small.id });
      await prisma.task.update({ where: { id: own.id }, data: { podId: pod.id } });
      await assignTask(prisma, sAm, own.id, lead.id);
      await changeTaskStatus(prisma, sLead, own.id, 'IN_PROGRESS');
      await changeTaskStatus(prisma, sLead, own.id, 'COMPLETED');
      await act(sLead, own, { action: 'FLAG', note: 'Mine.' });
      ok('a Pod Leader doesn\'t verify their own flag: not offered, and refused', (await getTaskCharge(prisma, sLead, own.id, CTX)).charge?.can.verify === false
        && await status(() => act(sLead, own, { action: 'VERIFY' })) === 409);

      const nb2 = await done('NEW_BUSINESS', custom.id);
      const nv = (await getTaskCharge(prisma, sSenior, nb2.id, CTX)).charge!;
      ok('the Senior AM may neither approve nor waive Complex / Custom work', 'cents' in nv && !nv.can.approve && !nv.can.waive && !nv.can.setAmount);

      const hidden = await done('COI');
      await prisma.task.update({ where: { id: hidden.id }, data: { restrictedToUserIds: [va.id] } });
      ok('a restricted request is listed only for those who may see restricted work', (await listCharges(prisma, withPerms(sSenior, ['requests.restrict']), { tab: 'PENDING' }, CTX)).items.some((i) => i.id === hidden.id)
        && !(await listCharges(prisma, without(sSenior, ['requests.restrict']), { tab: 'PENDING' }, CTX)).items.some((i) => i.id === hidden.id));
    }
  } catch (err) {
    console.error(err);
    fail++;
  } finally {
    await wipe();
    const left = await prisma.user.count({ where: { email: { startsWith: TAG } } })
      + await prisma.agency.count({ where: { id: { in: cleanup.agencyIds } } })
      + await prisma.task.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.insuredAccount.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.deskChargeStep.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.deskPlan.count({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm58test' } }] } })
      + await prisma.deskPosition.count({ where: { code: { startsWith: TAG } } })
      + await prisma.pod.count({ where: { code: { startsWith: TAG } } })
      + await prisma.deskJobRun.count({ where: { id: MARKER } })
      + await prisma.deskAuditLog.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.deskNotification.count({ where: { agencyId: { in: cleanup.agencyIds } } });
    ok('temporary records removed, audit entries included', left === 0, left);
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();
