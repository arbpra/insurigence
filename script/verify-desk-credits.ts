/**
 * Module 56: the remarketing credit ledger.
 *
 * Checked on temporary agencies and plans in the live database:
 *  - how many credits a request takes; the months caught up;
 *  - monthly issue: once a month, topped up only to the maximum (reserved
 *    credits counted), the agency's own credits and maximum, no issue before
 *    the plan starts or when credits aren't set up, no months issued after the
 *    fact; 90-day expiry;
 *  - remarketing work: reserved when it begins, oldest first, all or none;
 *    used on completion; given back on cancellation (expired if their 90 days
 *    have passed); reserved again when reopened; not enough credits, Complex /
 *    Custom or no classification; a count set on the request; non-billable
 *    work and subtasks never counted; no plan, or credits not set up;
 *  - adjustments: who may, every field checked, removing oldest first, refusals
 *    and adjustments logged;
 *  - who sees the credits; the Usage page, the request page, the routes and
 *    the scheduled run; nothing left behind.
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { NextRequest } from 'next/server';
import type { DeskAgencyReach, DeskDepartment, Task, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createSession } from '../lib/auth';
import { DeskAccessError, resolveDeskScope, type DeskScope } from '../lib/desk/access';
import { classifyPendingBilling } from '../lib/desk/billing-capture';
import { loadBusinessCalendar, zonedInstant } from '../lib/desk/business-time';
import { billingPeriodOf } from '../lib/desk/billing';
import { adjustCredits, agencyCredits } from '../lib/desk/credit-admin';
import { CREDIT_LIFE_DAYS, creditsNeeded, creditTotals, isCreditWork, monthsAfter, syncCredits } from '../lib/desk/credits';
import { DEFAULT_POSITIONS, PERMISSION_ADDITIONS } from '../lib/desk/permission-catalogue';
import { getTaskDetail } from '../lib/desk/task-api';
import { reviewBody } from '../lib/desk/task-workspace';
import { assignTask, changeTaskStatus, createSubtask, createTask, reviewTask } from '../lib/desk/tasks';
import { categoryUsage, getAgencyUsage } from '../lib/desk/usage';
import { allowanceCell } from '../lib/desk/usage-view';
import { POST as adjustRoute } from '../app/api/desk/usage/[agencyId]/credits/route';

process.env.DESK_EMAIL_NOTIFICATIONS = 'off';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail: unknown = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== '' ? `  ${JSON.stringify(detail)}` : ''}`);
};
const section = (s: string) => console.log(`\n${s}`);

const TAG = `m56test${Date.now()}`;
const CODE = `M56T${TAG.slice(7)}`;
const CTX = { ip: '203.0.113.56', userAgent: 'verify-desk-credits' };
const cleanup = { agencyIds: [] as string[], userIds: [] as string[] };
const DAY = 86_400_000;

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  const userId = { in: cleanup.userIds };
  const positions = (await prisma.deskPosition.findMany({ where: { code: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  const plans = (await prisma.deskPlan.findMany({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm56test' } }] }, select: { id: true } })).map((p) => p.id);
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
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskPositionHolder.deleteMany({ where: { OR: [{ userId }, { positionId: { in: positions } }] } });
  await prisma.deskPosition.deleteMany({ where: { id: { in: positions } } });
  await prisma.deskNotification.deleteMany({ where: { OR: [{ agencyId }, { recipientId: userId }] } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: userId }, { entityId: { in: [...cleanup.agencyIds, ...plans] } }] } });
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { OR: [{ id: userId }, { email: { startsWith: TAG } }] } });
  // The live scheduled run may have issued credits while a plan existed: removed again now the plans are gone.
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
const without = (s: DeskScope, key: string) => ({ ...s, permissions: ('permissions' in s ? s.permissions : []).filter((k) => k !== key) }) as DeskScope;

(async () => {
  try {
    section('How many credits a request takes');
    {
      const t = (creditUnits: number | null, billableUnits = 1) => ({ creditUnits, billableUnits });
      ok('small commercial 1, middle-market 3', JSON.stringify(creditsNeeded(t(null), 'SMALL_COMMERCIAL')) === '{"kind":"CREDITS","credits":1}'
        && JSON.stringify(creditsNeeded(t(null), 'MIDDLE_MARKET')) === '{"kind":"CREDITS","credits":3}');
      ok('per unit', (creditsNeeded(t(null, 2), 'MIDDLE_MARKET') as Json).credits === 6);
      ok('Complex / Custom: none, priced individually; no classification: not known yet', creditsNeeded(t(null), 'COMPLEX_CUSTOM').kind === 'CUSTOM' && creditsNeeded(t(null), null).kind === 'UNCLASSIFIED');
      ok('a number set on the request wins, whatever the class or units', (creditsNeeded(t(2, 3), 'MIDDLE_MARKET') as Json).credits === 2 && (creditsNeeded(t(5), 'COMPLEX_CUSTOM') as Json).credits === 5
        && (creditsNeeded(t(1), null) as Json).credits === 1);
      ok('only billable remarketing is counted in credits', isCreditWork({ serviceCategory: 'REMARKETING', nonBillable: false })
        && !isCreditWork({ serviceCategory: 'REMARKETING', nonBillable: true }) && !isCreditWork({ serviceCategory: 'RENEWAL', nonBillable: false }));
      ok('the months caught up, across a year', monthsAfter('2026-11', '2027-02').join() === '2026-12,2027-01,2027-02' && monthsAfter('2026-11', '2026-11').length === 0);
    }

    // ── Fixture ──
    const cal = await loadBusinessCalendar(prisma);
    const tz = cal.timeZone;
    const now = new Date();
    const M = billingPeriodOf(now, tz);
    const [M1, M2, M3, M4] = monthsAfter(M, '9999-12').slice(0, 4);
    const startOf = (p: string) => zonedInstant(`${p}-01`, 0, tz);
    const mid = (p: string) => new Date(startOf(p).getTime() + 14 * DAY);
    const monthsAgo = (n: number) => new Date(now.getTime() - n * 31 * DAY);

    const agency = async (n: string) => {
      const a = await prisma.agency.create({ data: { name: `${TAG} ${n}`, deskEnabled: true } });
      cleanup.agencyIds.push(a.id);
      return a;
    };
    const A = await agency('Alpha'); // the work
    const I = await agency('Issue'); // monthly issue, in simulated months
    const B = await agency('Unset'); // credits not set up
    const C = await agency('NoPlan'); // no plan
    const O = await agency('Own'); // the agency's own credits
    const F = await agency('Future'); // plan not started yet
    const person = async (n: string, role: UserRole, agencyId: string | null = null) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, firstName: TAG, lastName: n, role, passwordHash: `secret-${TAG}`, mustChangePassword: false, isActive: true, agencyId } });
      cleanup.userIds.push(u.id);
      return u;
    };
    const ids = new Map<string, string>();
    for (const [i, d] of DEFAULT_POSITIONS.entries()) {
      const p = await prisma.deskPosition.create({ data: { code: `${TAG}_${d.code}`, name: `${TAG} ${d.name}`, department: d.department as DeskDepartment, reach: d.reach as DeskAgencyReach, permissions: [...d.permissions], sortOrder: 900 + i } });
      ids.set(d.code, p.id);
    }
    const hold = (userId: string, code: string) => prisma.deskPositionHolder.create({ data: { userId, positionId: ids.get(code)! } });
    const coo = await person('coo', 'DESK_ADMIN'); await hold(coo.id, 'COO');
    const dvo = await person('dvo', 'DESK_VA'); await hold(dvo.id, 'DIRECTOR_VIRTUAL_OPS');
    const dao = await person('dao', 'ACCOUNT_MANAGER'); await hold(dao.id, 'DIRECTOR_AGENCY_OPS');
    const sam = await person('sam', 'ACCOUNT_MANAGER'); await hold(sam.id, 'SENIOR_AM');
    const am = await person('am', 'ACCOUNT_MANAGER'); await hold(am.id, 'AM');
    const va = await person('va', 'DESK_VA'); await hold(va.id, 'VA');
    const owner = await person('owner', 'ADMIN', A.id);
    for (const a of [A, B, C]) await prisma.agencyDeskAssignment.create({ data: { agencyId: a.id, primaryAmId: am.id } });
    const S = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sCoo, sDvo, sDao, sSam, sAm, sVa, sOwner] = await Promise.all([coo, dvo, dao, sam, am, va, owner].map(S));
    const denied = (u: { id: string }) => prisma.deskAuditLog.count({ where: { actorId: u.id, action: 'access.denied' } });

    // Temporary plans: credits 3 a month (maximum 6); 2 (maximum 4) for the issue checks; none set up.
    const planOf = (code: string, monthlyCredits: number | null, maxCreditBalance: number | null) => prisma.deskPlan.create({
      data: { code: `${CODE}_${code}`, name: `${TAG} ${code}`, monthlyPriceCents: 100n, monthlyCredits, maxCreditBalance, allowances: { create: [{ category: 'SERVICE', monthlyUnits: 0 }] } },
    });
    const work = await planOf('WORK', 3, 6);
    const issue = await planOf('ISSUE', 2, 4);
    const unset = await planOf('UNSET', null, null);
    await prisma.agencyDeskPlan.create({ data: { agencyId: A.id, planId: work.id, startsOn: monthsAgo(6) } });
    await prisma.agencyDeskPlan.create({ data: { agencyId: I.id, planId: issue.id, startsOn: monthsAgo(1) } });
    await prisma.agencyDeskPlan.create({ data: { agencyId: B.id, planId: unset.id, startsOn: monthsAgo(1) } });
    await prisma.agencyDeskPlan.create({ data: { agencyId: O.id, planId: issue.id, startsOn: monthsAgo(1), monthlyCreditsOverride: 5, maxCreditBalanceOverride: 7 } });
    await prisma.agencyDeskPlan.create({ data: { agencyId: F.id, planId: issue.id, startsOn: new Date(now.getTime() + 40 * DAY) } });
    const lots = (agencyId: string) => prisma.deskCreditLot.findMany({ where: { agencyId }, orderBy: { issuedAt: 'asc' } });
    const lotOf = (agencyId: string, period: string) => prisma.deskCreditLot.findFirst({ where: { agencyId, period } });

    section('Monthly issue and expiry');
    {
      await syncCredits(prisma, I.id, mid(M), tz);
      const first = await lotOf(I.id, M);
      ok('the month\'s credits, from the 1st in the Desk time zone, for 90 days', first?.issued === 2 && first.available === 2 && first.entitled === 2 && first.kind === 'MONTHLY'
        && first.issuedAt.getTime() === startOf(M).getTime() && first.expiresAt.getTime() === startOf(M).getTime() + CREDIT_LIFE_DAYS * DAY);
      ok('…recorded as issued', (await prisma.deskCreditEntry.count({ where: { agencyId: I.id, kind: 'ISSUED', units: 2, lotId: first?.id } })) === 1);
      await syncCredits(prisma, I.id, mid(M), tz);
      ok('once a month, however often it runs', (await lots(I.id)).length === 1);
      ok('a new ledger starts with this month: earlier months aren\'t issued after the fact', (await lots(I.id)).every((l) => l.period === M));
      await syncCredits(prisma, I.id, mid(M2), tz);
      const [l1, l2] = [await lotOf(I.id, M1), await lotOf(I.id, M2)];
      ok('a missed month is caught up, in order', l1?.issued === 2 && l1.issuedAt.getTime() === startOf(M1).getTime() && !!l2);
      ok('only up to the maximum: 2 + 2 = 4, so nothing more (2 held back)', l2?.issued === 0 && l2.entitled === 2 && l2.available === 0);
      const expiry = first!.expiresAt;
      await syncCredits(prisma, I.id, new Date(expiry.getTime() + 3_600_000), tz);
      const gone = await prisma.deskCreditLot.findUniqueOrThrow({ where: { id: first!.id } });
      const exp = await prisma.deskCreditEntry.findFirst({ where: { lotId: first!.id, kind: 'EXPIRED' } });
      ok('90 days after issue, what is left expires, dated when it expired', gone.available === 0 && gone.expired === 2 && exp?.units === 2 && exp.at.getTime() === expiry.getTime());
      await syncCredits(prisma, I.id, mid(M4), tz);
      const all = await lots(I.id);
      const balance = all.reduce((s, l) => s + l.available + l.reserved, 0);
      ok('after the expiry there is room again, never above the maximum', balance <= 4 && all.some((l) => (l.period === M3 || l.period === M4) && l.issued > 0), all.map((l) => [l.period, l.issued, l.available]));
      ok('every lot adds up: issued = available + reserved + used + expired + removed', all.every((l) => l.issued === l.available + l.reserved + l.used + l.expired + l.removed));
      const midLot = all.find((l) => l.available > 0)!;
      const midExpiry = new Date(mid(M4).getTime() - 2 * DAY - 7 * 3_600_000);
      await prisma.deskCreditLot.update({ where: { id: midLot.id }, data: { expiresAt: midExpiry } });
      await syncCredits(prisma, I.id, mid(M4), tz);
      const midExp = await prisma.deskCreditEntry.findFirst({ where: { lotId: midLot.id, kind: 'EXPIRED' } });
      ok('expired mid-month: dated when its 90 days ended, not when it was noticed', midExp?.at.getTime() === midExpiry.getTime());

      await syncCredits(prisma, O.id, mid(M), tz);
      ok('the agency\'s own credits a month', (await lotOf(O.id, M))?.issued === 5);
      await syncCredits(prisma, O.id, mid(M1), tz);
      ok('…and its own maximum: 5 + 2 = 7', (await lotOf(O.id, M1))?.issued === 2);
      // 3 of the 7 reserved by work in progress still count toward the maximum.
      const o1 = (await lotOf(O.id, M))!;
      await prisma.deskCreditLot.update({ where: { id: o1.id }, data: { available: o1.available - 3, reserved: o1.reserved + 3 } });
      await syncCredits(prisma, O.id, mid(M2), tz);
      ok('reserved credits count toward the maximum: nothing more while 7 are held', (await lotOf(O.id, M2))?.issued === 0);
      await syncCredits(prisma, B.id, mid(M), tz);
      await syncCredits(prisma, C.id, mid(M), tz);
      await syncCredits(prisma, F.id, now, tz);
      ok('none when credits aren\'t set up, without a plan, or before the plan starts', (await prisma.deskCreditLot.count({ where: { agencyId: { in: [B.id, C.id, F.id] } } })) === 0);
    }

    section('Remarketing work');
    const acct = async (n: string, serviceClass: 'SMALL_COMMERCIAL' | 'MIDDLE_MARKET' | 'COMPLEX_CUSTOM' | null, agencyId = A.id) => {
      const a = await prisma.insuredAccount.create({ data: { agencyId, name: `${TAG} ${n}`, nameKey: `${TAG} ${n}`.toLowerCase() } });
      if (serviceClass) await prisma.accountClassification.create({ data: { agencyId, insuredId: a.id, serviceClass, setById: am.id, setAt: new Date() } });
      return a;
    };
    const small = await acct('Small', 'SMALL_COMMERCIAL');
    const middle = await acct('Middle', 'MIDDLE_MARKET');
    const custom = await acct('Custom', 'COMPLEX_CUSTOM');
    const bare = await acct('Bare', null);
    const remarketing = async (insuredId: string, agencyId = A.id) => {
      const t = await createTask(prisma, sAm, { agencyId, type: 'REMARKETING', title: `${TAG} remarketing`, insuredId });
      await assignTask(prisma, sAm, t.id, am.id);
      return prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    };
    const start = (t: Task) => changeTaskStatus(prisma, sAm, t.id, 'IN_PROGRESS');
    const complete = (t: Task) => changeTaskStatus(prisma, sAm, t.id, 'COMPLETED');
    const credits = (t: Task) => `${t.creditsReserved ?? '-'}/${t.creditsUsed ?? '-'}`;
    const totals = () => creditTotals(prisma, A.id);
    const lastEvent = async (t: Task) => (await prisma.taskEvent.findFirst({ where: { taskId: t.id, kind: 'STATUS_CHANGED' }, orderBy: { createdAt: 'desc' } }))?.metadata as Json;
    const realLine = await prisma.deskPrice.findFirst({ where: { isActive: true, taskTypes: { has: 'REMARKETING' } } });
    let s1: Task;
    {
      await syncCredits(prisma, A.id, now, tz);
      ok('the work agency starts with this month\'s 3', (await totals()).available === 3 && (await lots(A.id)).length === 1);

      s1 = await start(await remarketing(small.id));
      ok('small commercial: 1 credit reserved when work begins', credits(s1) === '1/-' && (await totals()).available === 2 && (await totals()).reserved === 1);
      ok('…in the request\'s history', JSON.stringify((await lastEvent(s1))?.credits) === '{"reserved":1}');
      s1 = await complete(s1);
      ok('completed: the credit used, included in the plan, no charge', credits(s1) === '-/1' && s1.billingClass === 'INCLUDED' && s1.billingStatus === 'NOT_APPLICABLE'
        && s1.chargePricing === null && s1.billedServiceClass === 'SMALL_COMMERCIAL' && (await totals()).used === 1 && (await totals()).reserved === 0);
      ok('…the history says it was paid in credits', (await lastEvent(s1))?.billing?.reason === 'CREDITS' && JSON.stringify((await lastEvent(s1))?.credits) === '{"used":1}');
      const counter = `allowance:${A.id}:${s1.billingPeriod}:REMARKETING`;
      await prisma.deskCounter.create({ data: { id: counter, value: 5 } });
      s1 = await changeTaskStatus(prisma, sAm, s1.id, 'IN_PROGRESS', { reason: 'The agency asked for another market.' });
      const kept = (await prisma.deskCounter.findUnique({ where: { id: counter } }))?.value;
      await prisma.deskCounter.delete({ where: { id: counter } });
      ok('…a unit allowance already counted for the month is left alone', kept === 5, kept);
      ok('reopened: its credit reserved again, the billing cleared', credits(s1) === '1/-' && s1.billingClass === null && (await totals()).used === 0 && (await totals()).reserved === 1);
      ok('…and no unit allowance is given back', (await prisma.deskCounter.count({ where: { id: { startsWith: `allowance:${A.id}:` } } })) === 0);
      s1 = await complete(s1);
      ok('completed again: used once', credits(s1) === '-/1' && (await totals()).used === 1 && (await totals()).available === 2);

      const m1 = await start(await remarketing(middle.id));
      ok('middle-market needs 3, only 2 left: none reserved, all or none', credits(m1) === '-/-' && (await totals()).available === 2 && JSON.stringify((await lastEvent(m1))?.credits) === '{"short":3}');
      const m1done = await complete(m1);
      ok('…so the work went ahead and is an overage, at the remarketing price', m1done.billingClass === 'OVERAGE' && m1done.billingStatus === 'UNBILLED' && credits(m1done) === '-/-'
        && (realLine ? m1done.chargePricing === (realLine.highIsFrom ? 'MINIMUM' : 'LISTED') && m1done.chargeCents === realLine.highCents : m1done.chargePricing === 'UNPRICED')
        && (await lastEvent(m1done))?.billing?.reason === 'NO_CREDITS', [m1done.chargePricing, m1done.chargeCents]);

      await adjustCredits(prisma, sDao, A.id, { units: 5, reason: 'Goodwill after a delay.' }, CTX);
      let m2 = await start(await remarketing(middle.id));
      const reserved = await prisma.deskCreditEntry.findMany({ where: { taskId: m2.id, kind: 'RESERVED' }, orderBy: { createdAt: 'asc' } });
      const monthly = await lotOf(A.id, M);
      ok('reserved oldest first: 2 from this month\'s, 1 from the added credits', credits(m2) === '3/-' && reserved.length === 2 && reserved[0].lotId === monthly?.id && reserved[0].units === 2 && reserved[1].units === 1);
      m2 = await changeTaskStatus(prisma, sAm, m2.id, 'CANCELLED', { reason: 'The agency renewed with the current carrier.' });
      const added = await prisma.deskCreditLot.findFirstOrThrow({ where: { agencyId: A.id, kind: 'ADJUSTMENT' } });
      ok('added credits last 90 days too', added.expiresAt.getTime() - added.issuedAt.getTime() === CREDIT_LIFE_DAYS * DAY && added.issued === 5);
      ok('cancelled: all 3 given back to their lots', credits(m2) === '-/-' && (await totals()).available === 7 && (await totals()).reserved === 0
        && (await prisma.deskCreditLot.findUniqueOrThrow({ where: { id: monthly!.id } })).available === 2);

      const cu = await start(await remarketing(custom.id));
      ok('Complex / Custom: nothing reserved', credits(cu) === '-/-' && (await totals()).reserved === 0);
      const cuDone = await complete(cu);
      ok('…an overage priced individually', cuDone.billingClass === 'OVERAGE' && cuDone.chargePricing === 'CUSTOM' && cuDone.chargeCents === null && (await lastEvent(cuDone))?.billing?.reason === 'CUSTOM');

      let w = await start(await remarketing(small.id));
      w = await changeTaskStatus(prisma, sAm, w.id, 'WAITING_ON_CARRIER', { reason: 'Quotes requested.' });
      w = await changeTaskStatus(prisma, sAm, w.id, 'IN_PROGRESS');
      ok('back from waiting: the same credit still reserved, not another', credits(w) === '1/-' && (await prisma.deskCreditEntry.count({ where: { taskId: w.id, kind: 'RESERVED' } })) === 1);
      // Reclassified Complex / Custom while its credit is reserved.
      await prisma.task.update({ where: { id: w.id }, data: { serviceClass: 'COMPLEX_CUSTOM' } });
      const avail = (await totals()).available;
      w = await complete(w);
      ok('…reclassified Complex / Custom: its credit given back, priced individually', w.chargePricing === 'CUSTOM' && credits(w) === '-/-' && (await totals()).available === avail + 1
        && JSON.stringify((await lastEvent(w))?.credits) === '{"released":1}');

      const un = await complete(await start(await remarketing(bare.id)));
      ok('no classification: nothing reserved, and it waits to be classified', un.billingClass === null && !!un.billingPeriod && credits(un) === '-/-' && (await lastEvent(un))?.billing?.reason === 'NO_CLASSIFICATION');
      await prisma.accountClassification.create({ data: { agencyId: A.id, insuredId: bare.id, serviceClass: 'SMALL_COMMERCIAL', setById: am.id, setAt: new Date() } });
      await classifyPendingBilling(prisma, { agencyId: A.id });
      const unDone = await prisma.task.findUniqueOrThrow({ where: { id: un.id } });
      ok('…once classified, settled in credits, with the classification recorded', unDone.billingClass === 'INCLUDED' && credits(unDone) === '-/1' && unDone.billedServiceClass === 'SMALL_COMMERCIAL'
        && (await totals()).used === 2);
      const late = await prisma.deskAuditLog.findFirst({ where: { action: 'task.billing_classified', entityId: un.id } });
      ok('…audited as late, with the credits', (late?.metadata as Json)?.reason === 'CREDITS' && (late?.metadata as Json)?.late === true && (late?.metadata as Json)?.credits?.used === 1);
    }

    section('A number of credits set on the request');
    {
      let t = await remarketing(small.id);
      const set = (input: Json, scope = sAm) => reviewTask(prisma, scope, t.id, { reason: 'Three carriers to approach.', ...input }, CTX);
      ok('a whole number from 1 to 50, or back to its classification', await status(() => set({ creditUnits: 0 })) === 400 && await status(() => set({ creditUnits: 51 })) === 400
        && await status(() => set({ creditUnits: 1.5 })) === 400 && await status(() => set({ creditUnits: '2' })) === 400);
      ok('needs "Reclassify and review billing"', await status(() => set({ creditUnits: 2 }, without(sAm, 'requests.classify'))) === 403
        && await status(() => set({ serviceClass: 'SMALL_COMMERCIAL', creditUnits: 2 }, without(sDao, 'requests.classify'))) === 403);
      t = await set({ creditUnits: 2 });
      ok('set, in the internal history with its reason', t.creditUnits === 2
        && JSON.stringify(((await prisma.taskEvent.findFirst({ where: { taskId: t.id, kind: 'RECLASSIFIED' } }))?.metadata as Json)?.to) === '{"creditUnits":2}');
      t = await start(t);
      ok('2 reserved for small commercial', credits(t) === '2/-');
      t = await set({ creditUnits: 1 });
      t = await complete(t);
      ok('changed while reserved: settled at completion, 1 used and 1 given back', credits(t) === '-/1' && t.billingClass === 'INCLUDED'
        && (await prisma.deskCreditEntry.aggregate({ where: { taskId: t.id, kind: 'RELEASED' }, _sum: { units: true } }))._sum.units === 2);
      const back = await reviewTask(prisma, sAm, (await remarketing(small.id)).id, { creditUnits: 3, reason: 'x' }, CTX);
      ok('…and back to its classification', (await reviewTask(prisma, sAm, back.id, { creditUnits: null, reason: 'Fewer markets after all.' }, CTX)).creditUnits === null);
      const coi = await createTask(prisma, sAm, { agencyId: A.id, type: 'COI', title: `${TAG} coi` });
      ok('only on remarketing', (await message(() => reviewTask(prisma, sAm, coi.id, { creditUnits: 2, reason: 'x' }, CTX))).includes('remarketing'));
      const parent = await start(await remarketing(small.id));
      const sub = await createSubtask(prisma, sAm, parent.id, { type: 'REMARKETING', title: `${TAG} sub` });
      ok('…and not on a subtask', await status(() => reviewTask(prisma, sAm, sub.id, { creditUnits: 2, reason: 'x' }, CTX)) === 400);
      await assignTask(prisma, sAm, sub.id, am.id);
      const subDone = await complete(await changeTaskStatus(prisma, sAm, sub.id, 'IN_PROGRESS'));
      ok('a subtask takes no credits', credits(subDone) === '-/-' && subDone.billingClass === 'NON_BILLABLE' && (await prisma.deskCreditEntry.count({ where: { taskId: sub.id } })) === 0);
      const parentDone = await complete(parent);
      ok('…its request takes its credit once', credits(parentDone) === '-/1');

      let nb = await start(await remarketing(small.id));
      const before = (await totals()).available;
      nb = await reviewTask(prisma, sAm, nb.id, { nonBillable: true, reason: 'Redoing our own work on an earlier request.' }, CTX);
      ok('made non-billable: its credit given back', credits(nb) === '-/-' && (await totals()).available === before + 1
        && ((await prisma.taskEvent.findFirst({ where: { taskId: nb.id, kind: 'RECLASSIFIED' }, orderBy: { createdAt: 'desc' } }))?.metadata as Json)?.creditsReleased === 1);
      nb = await complete(nb);
      ok('…and never counted', nb.billingClass === 'NON_BILLABLE' && credits(nb) === '-/-');
    }

    section('Credits whose 90 days pass while reserved');
    {
      let t = await start(await remarketing(small.id));
      const entry = await prisma.deskCreditEntry.findFirstOrThrow({ where: { taskId: t.id, kind: 'RESERVED' } });
      const lot = await prisma.deskCreditLot.findUniqueOrThrow({ where: { id: entry.lotId } });
      // Its lot reaches its end while the work is in progress.
      await prisma.deskCreditLot.update({ where: { id: lot.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
      t = await changeTaskStatus(prisma, sAm, t.id, 'CANCELLED', { reason: 'Withdrawn.' });
      const after = await prisma.deskCreditLot.findUniqueOrThrow({ where: { id: lot.id } });
      ok('given back after its 90 days: it expires, never available again', after.reserved === lot.reserved - 1 && after.available === lot.available && after.expired === lot.expired + 1
        && (await prisma.deskCreditEntry.count({ where: { taskId: t.id, kind: 'EXPIRED', units: 1 } })) === 1);
      await prisma.deskCreditLot.update({ where: { id: lot.id }, data: { expiresAt: lot.expiresAt } });
      await syncCredits(prisma, A.id, now, tz);
      ok('the reserved credits still in use are kept when a lot expires', (await lots(A.id)).every((l) => l.issued === l.available + l.reserved + l.used + l.expired + l.removed));
    }

    section('No plan, or credits not set up');
    {
      const forB = await acct('B small', 'SMALL_COMMERCIAL', B.id);
      const forC = await acct('C small', 'SMALL_COMMERCIAL', C.id);
      const b = await complete(await start(await remarketing(forB.id, B.id)));
      const c = await complete(await start(await remarketing(forC.id, C.id)));
      ok('completed work waits to be classified, nothing reserved or issued', b.billingClass === null && c.billingClass === null && credits(b) === '-/-' && credits(c) === '-/-'
        && (await lastEvent(b))?.billing?.reason === 'NOT_CONFIGURED' && (await lastEvent(c))?.billing?.reason === 'NO_PLAN'
        && (await prisma.deskCreditLot.count({ where: { agencyId: { in: [B.id, C.id] } } })) === 0);
    }

    section('Adjusting credits');
    {
      const adjust = (scope: DeskScope, body: Json, agencyId = A.id) => adjustCredits(prisma, scope, agencyId, body, CTX);
      ok('the COO and the Director of Agency Operations may', await status(() => adjust(sCoo, { units: 1, reason: 'Test.' })) === 200);
      for (const [who, s, u] of [['Senior AM', sSam, sam], ['AM', sAm, am], ['Director of Virtual Operations', sDvo, dvo], ['agency', sOwner, owner]] as const) {
        const d0 = await denied(u);
        ok(`the ${who} may not, refused and logged`, await status(() => adjust(s, { units: 1, reason: 'x' })) === 403 && (await denied(u)) === d0 + 1);
      }
      ok('a whole number of credits, not 0, up to 100 either way', await status(() => adjust(sDao, { units: 0, reason: 'x' })) === 400 && await status(() => adjust(sDao, { units: 101, reason: 'x' })) === 400
        && await status(() => adjust(sDao, { units: -101, reason: 'x' })) === 400 && await status(() => adjust(sDao, { units: 1.5, reason: 'x' })) === 400 && await status(() => adjust(sDao, { units: '2', reason: 'x' })) === 400);
      ok('a reason, up to 500 characters', await status(() => adjust(sDao, { units: 1 })) === 400 && await status(() => adjust(sDao, { units: 1, reason: '  ' })) === 400
        && await status(() => adjust(sDao, { units: 1, reason: 'x'.repeat(501) })) === 400);
      ok('an unknown agency 404; no plan or no credits set up 409', await status(() => adjust(sDao, { units: 1, reason: 'x' }, '0123456789abcdef01234567')) === 404
        && await status(() => adjust(sDao, { units: 1, reason: 'x' }, C.id)) === 409 && await status(() => adjust(sDao, { units: 1, reason: 'x' }, B.id)) === 409);
      const t0 = await totals();
      ok('removing more than is available: refused, saying how many are', (await message(() => adjust(sDao, { units: -(t0.available + 1), reason: 'x' }))).includes(`Only ${t0.available}`));
      const n0 = await prisma.deskAuditLog.count({ where: { action: 'credits.adjusted', entityId: A.id } });
      // The oldest lot still holding available credits.
      const oldest = (await prisma.deskCreditLot.findMany({ where: { agencyId: A.id, expiresAt: { gt: new Date() }, available: { gt: 0 } }, orderBy: { expiresAt: 'asc' } }))[0];
      const r = await adjust(sDao, { units: -2, reason: 'Credits given in error.' });
      const removed = await prisma.deskCreditEntry.findMany({ where: { agencyId: A.id, kind: 'REMOVED' }, orderBy: { createdAt: 'asc' } });
      ok('removed from available credits, oldest first, with the reason in the history', r.credits.totals.available === t0.available - 2 && removed[0]?.lotId === oldest.id
        && removed.every((e) => e.reason === 'Credits given in error.' && e.actorId === dao.id));
      ok('adjusted = added less removed', r.credits.totals.adjusted === 5 + 1 - 2);
      const audit = await prisma.deskAuditLog.findFirst({ where: { action: 'credits.adjusted', entityId: A.id }, orderBy: { createdAt: 'desc' } });
      ok('audited: the credits, never the reason', (await prisma.deskAuditLog.count({ where: { action: 'credits.adjusted', entityId: A.id } })) === n0 + 1
        && (audit?.metadata as Json)?.units === -2 && !JSON.stringify(audit?.metadata).includes('error'));
      const up = await adjust(sDao, { units: 10, reason: 'Make-good.' });
      ok('above the maximum: allowed, and said so', up.credits.balance > 6 && up.notices.some((n) => n.includes('above the maximum of 6')));
    }

    section('Who sees the credits');
    {
      const dvoView = await agencyCredits(prisma, sDvo, A.id);
      ok('anyone who sees usage, read-only: the Director of Virtual Operations', dvoView.configured && !dvoView.canAdjust);
      ok('…the Director of Agency Operations may adjust them', (await agencyCredits(prisma, sDao, A.id)).canAdjust);
      ok('not the AM, a VA or the agency', await status(() => agencyCredits(prisma, sAm, A.id)) === 403 && await status(() => agencyCredits(prisma, sVa, A.id)) === 403
        && await status(() => agencyCredits(prisma, sOwner, A.id)) === 403);
      ok('…nor anyone without "Allowances and utilization"', await status(() => agencyCredits(prisma, without(sDvo, 'usage.view'), A.id)) === 403);
      const t = dvoView.totals;
      ok('the totals add up: issued + adjusted = available + reserved + used + expired', t.issued + t.adjusted === t.available + t.reserved + t.used + t.expired, t);
      ok('the history names the request and who adjusted', dvoView.history.some((e) => e.kind === 'USED' && e.task?.reference === s1.reference)
        && dvoView.history.some((e) => e.kind === 'REMOVED' && e.by === `${TAG} dao`));
      const usage = await getAgencyUsage(prisma, sDvo, A.id, {}, CTX);
      ok('on the agency\'s Usage line, with each request\'s credits', usage.credits.totals.used === t.used && usage.tasks.some((row) => row.id === s1.id && row.credits === 1));
      ok('remarketing is shown as counted in credits, not as missing an allowance', allowanceCell({ allowance: null, included: 2, overage: 1, pending: 0, remaining: null, inCredits: true }).note?.includes('2 in credits') === true
        && allowanceCell({ allowance: null, included: 0, overage: 0, pending: 0, remaining: null }).note === 'no allowance set up');
      const amView = (await getTaskDetail(prisma, sAm, s1.id)) as Json;
      const vaView = (await getTaskDetail(prisma, sVa, s1.id).catch(() => ({}))) as Json;
      ok('the request page: its credits for those who review billing, not a VA', JSON.stringify(amView.billing?.credits) === '{"count":null,"reserved":0,"used":1}' && !vaView.billing);
      const coiView = (await getTaskDetail(prisma, sAm, (await prisma.task.findFirstOrThrow({ where: { agencyId: A.id, type: 'COI' } })).id)) as Json;
      ok('…and none on other work', coiView.billing && coiView.billing.credits === null);
      ok('the usage report marks remarketing as counted in credits', categoryUsage(A.id, null, new Map()).filter((c) => c.inCredits).map((c) => c.category).join() === 'REMARKETING');
    }

    section('Screen, routes and the scheduled run');
    {
      ok('the form sends credits only when they change', JSON.stringify(reviewBody({ complexity: 'STANDARD', priority: 'NORMAL', billing: { units: 1, nonBillable: false, credits: { count: null } } },
        { complexity: 'STANDARD', priority: 'NORMAL', billableUnits: '1', nonBillable: false, rush: false, credits: '2', reason: 'r' })) === '{"body":{"creditUnits":2,"reason":"r"}}'
        && JSON.stringify(reviewBody({ complexity: 'STANDARD', priority: 'NORMAL', billing: { units: 1, nonBillable: false, credits: { count: 2 } } },
          { complexity: 'STANDARD', priority: 'NORMAL', billableUnits: '1', nonBillable: false, rush: false, credits: '', reason: 'r' })) === '{"body":{"creditUnits":null,"reason":"r"}}'
        && 'problem' in reviewBody({ complexity: 'STANDARD', priority: 'NORMAL', billing: { units: 1, nonBillable: false, credits: { count: null } } },
          { complexity: 'STANDARD', priority: 'NORMAL', billableUnits: '1', nonBillable: false, rush: false, credits: '0', reason: 'r' })
        && JSON.stringify(reviewBody({ complexity: 'STANDARD', priority: 'NORMAL', billing: { units: 1, nonBillable: false, credits: { count: 2 } } },
          { complexity: 'STANDARD', priority: 'NORMAL', billableUnits: '1', nonBillable: false, rush: false, credits: '2', reason: 'r' })) === '{"problem":"Change something first."}');
      const workspace = readFileSync('app/components/desk/workspace/TaskWorkspace.tsx', 'utf8');
      ok('the request page shows its credits and offers the number', workspace.includes('desk-task-credits') && workspace.includes('desk-task-review-credits'));
      const panel = readFileSync('app/components/desk/usage/CreditsPanel.tsx', 'utf8');
      ok('the Usage line shows the credits panel, which takes only types from the server code', readFileSync('app/components/desk/usage/UsageAuditView.tsx', 'utf8').includes('<CreditsPanel')
        && /import type \{ AgencyCredits \} from '@\/lib\/desk\/credit-admin'/.test(panel) && !/from '@\/lib\/(prisma|desk\/(credits|credit-admin|access|tasks))'/.test(panel.replace(/import type[^\n]*\n/g, '')));
      ok('the scheduled run issues and expires credits after the alerts', /runAlertCheck\(prisma\)[\s\S]*runCreditJob\(prisma\)/.test(readFileSync('app/api/desk/cron/alerts/route.ts', 'utf8')));
      ok('…on the in-app timer, in its own try, and in the one-off script', /runAlertCheck\(prisma\)[\s\S]*\}\s*try \{[\s\S]*runCreditJob\(prisma\)/.test(readFileSync('instrumentation.ts', 'utf8'))
        && /runAlertCheck\(prisma\)[\s\S]*runCreditJob\(prisma\)/.test(readFileSync('script/desk-alert-check.ts', 'utf8')));
      const dao56 = PERMISSION_ADDITIONS.find((p) => p.key === 'credits.adjust');
      ok('"Adjust remarketing credits": the COO and the Director of Agency Operations, added once by the seed', dao56?.module === 56 && dao56.codes.join() === 'COO,DIRECTOR_AGENCY_OPS'
        && DEFAULT_POSITIONS.filter((p) => p.permissions.includes('credits.adjust')).map((p) => p.code).join() === 'COO,DIRECTOR_AGENCY_OPS');

      const req = (token: string | null, body?: unknown) => new NextRequest(`http://localhost/api/desk/usage/${A.id}/credits`, {
        method: 'POST', headers: { ...(token ? { cookie: `session_token=${token}` } : {}), 'content-type': 'application/json' }, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
      });
      const params = { params: Promise.resolve({ agencyId: A.id }) };
      const [tDao, tSam] = await Promise.all([createSession(dao.id), createSession(sam.id)]);
      const res = await adjustRoute(req(tDao, { units: 1, reason: 'By the route.' }), params);
      ok('adjust: 200 for the Director of Agency Operations, 403 for the Senior AM, 401 signed out, 400 for no body', res.status === 200 && ((await res.json()) as Json).credits.totals.adjusted === 15
        && (await adjustRoute(req(tSam, { units: 1, reason: 'x' }), params)).status === 403 && (await adjustRoute(req(null, { units: 1, reason: 'x' }), params)).status === 401
        && (await adjustRoute(req(tDao, 'not json'), params)).status === 400);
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
      + await prisma.deskPlan.count({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm56test' } }] } })
      + await prisma.agencyDeskPlan.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.deskCreditLot.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.deskCreditEntry.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.deskPosition.count({ where: { code: { startsWith: TAG } } })
      + await prisma.deskAuditLog.count({ where: { OR: [{ actorId: { in: cleanup.userIds } }, { agencyId: { in: cleanup.agencyIds } }] } });
    ok('temporary records removed, audit entries included', left === 0, left);
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();
