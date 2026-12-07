/**
 * Module 57: the agency authorises overages before work begins.
 *
 * Checked on temporary agencies and a temporary plan in the live database
 * (the live price list is read, never changed):
 *  - the settings: defaults (no approval), who sees and who changes them, every
 *    field checked, a change made meanwhile refused, changes logged;
 *  - is it an overage: within the allowance, work already started counted,
 *    unlimited, no plan, non-billable and subtasks never; remarketing by credits;
 *  - when work begins: held for the agency (clock stopped, the agency told why
 *    without the amount), authorised automatically when standard and within the
 *    limits, a "from" price or Complex / Custom always asked, no classification
 *    refused until classified;
 *  - while waiting: only starting again (checked again) or cancelling; an agency
 *    reply doesn't count as an answer;
 *  - the answer: who may give it (Owner / Admin, named users), authorising starts
 *    the work (or back to the queue), declining cancels, both logged;
 *  - unanswered after 2 business days: the Account Manager told, once;
 *  - who is emailed, the views, the screens, the routes; nothing left behind.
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
import { classNow, priceOverage } from '../lib/desk/charges';
import { DEFAULT_POSITIONS } from '../lib/desk/permission-catalogue';
import { notifyAuthorisationRequested, notifyStatusChanged, setNotificationSender } from '../lib/desk/notifications';
import {
  AUTH_CHASE_DAYS, AUTH_REQUEST_TEXT, authorisedInMonth, chaseUnansweredAuthorisations, getOverageSettings, loadOverageSettings, mayAuthorise, overageOutlook, updateOverageSettings,
} from '../lib/desk/overage-authorisation';
import { estimateLabel, overageBody, overageForm, overageSummary } from '../lib/desk/overage-view';
import { getTaskDetail } from '../lib/desk/task-api';
import { addTaskNote, assignTask, changeTaskStatus, createSubtask, createTask, decideAuthorisation } from '../lib/desk/tasks';
import { POST as authoriseRoute } from '../app/api/desk/tasks/[id]/authorisation/route';
import { GET as settingsGet, PUT as settingsPut } from '../app/api/desk/agencies/[id]/overage/route';

process.env.DESK_EMAIL_NOTIFICATIONS = 'off';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail: unknown = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== '' ? `  ${JSON.stringify(detail)}` : ''}`);
};
const section = (s: string) => console.log(`\n${s}`);

const TAG = `m57test${Date.now()}`;
const CODE = `M57T${TAG.slice(7)}`;
const CTX = { ip: '203.0.113.57', userAgent: 'verify-desk-overage-auth' };
const cleanup = { agencyIds: [] as string[], userIds: [] as string[] };
const DAY = 86_400_000;

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  const userId = { in: cleanup.userIds };
  const positions = (await prisma.deskPosition.findMany({ where: { code: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  const plans = (await prisma.deskPlan.findMany({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm57test' } }] }, select: { id: true } })).map((p) => p.id);
  await prisma.agencyOverageSettings.deleteMany({ where: { agencyId } });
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
  await prisma.deskInboxItem.deleteMany({ where: { OR: [{ agencyId }, { recipientId: userId }] } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: userId }, { entityId: { in: [...cleanup.agencyIds, ...plans] } }] } });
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
    section('Pure: the form and its labels');
    {
      const form = overageForm({ requireApproval: true, autoStandard: true, perRequestLimitCents: 15050, monthlyLimitCents: null, authoriserIds: ['a'] });
      ok('the form shows limits in dollars, none as empty', form.perRequest === '150.50' && form.monthly === '' && form.authoriserIds.join() === 'a');
      const built = overageBody({ ...form, perRequest: '$1,000', monthly: '' }, 'v1');
      ok('…and sends cents, none as null, with the version', 'body' in built && built.body.perRequestLimitCents === 100000 && built.body.monthlyLimitCents === null && built.body.version === 'v1');
      ok('…refuses an amount it can\'t read or above $1,000,000', 'error' in overageBody({ ...form, perRequest: '12.345' }, null) && 'error' in overageBody({ ...form, monthly: '1000000.01' }, null));
      ok('…and never sends automatic authorisation without approval required', 'body' in (overageBody({ ...form, requireApproval: false }, null)) && (overageBody({ ...form, requireApproval: false }, null) as Json).body.autoStandard === false);
      ok('the summary says what the settings do', overageSummary({ requireApproval: false, autoStandard: false, perRequestLimitCents: null, monthlyLimitCents: null, authoriserIds: [] }).startsWith('No approval needed')
        && overageSummary({ requireApproval: true, autoStandard: true, perRequestLimitCents: 10000, monthlyLimitCents: 50000, authoriserIds: [] }).includes('up to $100 a request, $500 a month'));
      ok('the expected charge: a list price, a "from" price, custom, none', estimateLabel('LISTED', 700) === '$7' && estimateLabel('MINIMUM', 17500).startsWith('From $175')
        && estimateLabel('CUSTOM', null).includes('individually') && estimateLabel('UNPRICED', null).startsWith('No listed price'));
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
    const A = await agency('Alpha'); // the work
    const N = await agency('NoPlan');
    const Z = await agency('Other');
    const person = async (n: string, role: UserRole, agencyId: string | null = null, isActive = true) => {
      // Agency users see the whole book, so each can open the requests.
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, firstName: TAG, lastName: n, role, passwordHash: `secret-${TAG}`, mustChangePassword: false, isActive, agencyId, ...(agencyId ? { bookAccess: 'ALL' as const } : {}) } });
      cleanup.userIds.push(u.id);
      return u;
    };
    const ids = new Map<string, string>();
    for (const [i, d] of DEFAULT_POSITIONS.entries()) {
      const p = await prisma.deskPosition.create({ data: { code: `${TAG}_${d.code}`, name: `${TAG} ${d.name}`, department: d.department as DeskDepartment, reach: d.reach as DeskAgencyReach, permissions: [...d.permissions], sortOrder: 900 + i } });
      ids.set(d.code, p.id);
    }
    const hold = (userId: string, code: string) => prisma.deskPositionHolder.create({ data: { userId, positionId: ids.get(code)! } });
    const dao = await person('dao', 'ACCOUNT_MANAGER'); await hold(dao.id, 'DIRECTOR_AGENCY_OPS');
    const dvo = await person('dvo', 'DESK_VA'); await hold(dvo.id, 'DIRECTOR_VIRTUAL_OPS');
    const am = await person('am', 'ACCOUNT_MANAGER'); await hold(am.id, 'AM');
    const va = await person('va', 'DESK_VA'); await hold(va.id, 'VA');
    const owner = await person('owner', 'ADMIN', A.id);
    const csr = await person('csr', 'CSR', A.id);
    const producer = await person('producer', 'AGENT', A.id);
    const gone = await person('gone', 'CSR', A.id, false);
    const otherAdmin = await person('otheradmin', 'ADMIN', Z.id);
    for (const a of [A, N, Z]) await prisma.agencyDeskAssignment.create({ data: { agencyId: a.id, primaryAmId: am.id } });
    const S = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sDao, sDvo, sAm, sVa, sOwner, sCsr, sProducer, sOther] = await Promise.all([dao, dvo, am, va, owner, csr, producer, otherAdmin].map(S));
    const denied = (u: { id: string }) => prisma.deskAuditLog.count({ where: { actorId: u.id, action: 'access.denied' } });
    const withPerms = (s: DeskScope, add: string[], drop: string[] = []) => ({ ...s, permissions: [...('permissions' in s ? s.permissions : []).filter((k) => !drop.includes(k)), ...add] }) as DeskScope;

    // A temporary plan: 1 COI a month, no renewals or new business, unlimited service work; 1 remarketing credit (maximum 3).
    const plan = await prisma.deskPlan.create({
      data: {
        code: `${CODE}_P`, name: `${TAG} plan`, monthlyPriceCents: 100n, monthlyCredits: 1, maxCreditBalance: 3,
        allowances: { create: [{ category: 'COI', monthlyUnits: 1 }, { category: 'ENDORSEMENT', monthlyUnits: 0 }, { category: 'RENEWAL', monthlyUnits: 0 }, { category: 'NEW_BUSINESS', monthlyUnits: 0 }, { category: 'SERVICE', monthlyUnits: null }] },
      },
    });
    await prisma.agencyDeskPlan.create({ data: { agencyId: A.id, planId: plan.id, startsOn: new Date(now.getTime() - 40 * DAY) } });

    const acct = async (n: string, serviceClass: 'SMALL_COMMERCIAL' | 'MIDDLE_MARKET' | 'COMPLEX_CUSTOM' | null, agencyId = A.id) => {
      const a = await prisma.insuredAccount.create({ data: { agencyId, name: `${TAG} ${n}`, nameKey: `${TAG} ${n}`.toLowerCase() } });
      if (serviceClass) await prisma.accountClassification.create({ data: { agencyId, insuredId: a.id, serviceClass, setById: am.id, setAt: new Date() } });
      return a;
    };
    const small = await acct('Small', 'SMALL_COMMERCIAL');
    const middle = await acct('Middle', 'MIDDLE_MARKET');
    const custom = await acct('Custom', 'COMPLEX_CUSTOM');
    const bare = await acct('Bare', null);
    const nAcct = await acct('NoPlan', 'SMALL_COMMERCIAL', N.id);
    const request = async (type: TaskType, insuredId: string, agencyId = A.id) => {
      const t = await createTask(prisma, sAm, { agencyId, type, title: `${TAG} ${type}`, insuredId });
      await assignTask(prisma, sAm, t.id, am.id);
      return prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    };
    const start = (t: Task) => changeTaskStatus(prisma, sAm, t.id, 'IN_PROGRESS');
    const reload = (t: Task) => prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    const settings = (body: Json, scope = sOwner) => updateOverageSettings(prisma, scope, A.id, body, CTX);
    const current = async () => (await loadOverageSettings(prisma, A.id)).version;
    const base = { requireApproval: true, autoStandard: false, perRequestLimitCents: null, monthlyLimitCents: null, authoriserIds: [] as string[] };

    section('The settings');
    {
      const d = await loadOverageSettings(prisma, A.id);
      ok('by default no approval is needed: work goes ahead, as before', !d.requireApproval && !d.autoStandard && d.version === null && d.authoriserIds.length === 0);
      const v = await getOverageSettings(prisma, sOwner, A.id, now, CTX);
      ok('the Owner / Admin sees and may change them, with the active users who could be named', v.canEdit && v.version === null
        && v.people.map((p) => p.id).sort().join() === [owner.id, csr.id, producer.id].sort().join() && v.people.find((p) => p.id === owner.id)?.always === true);
      const amView = await getOverageSettings(prisma, sAm, A.id, now, CTX);
      const daoView = await getOverageSettings(prisma, sDao, A.id, now, CTX);
      ok('its Account Manager sees them, read-only, without amounts; Desk agency setup may change them, with amounts', !amView.canEdit && amView.month.authorisedCents === null
        && daoView.canEdit && daoView.month.authorisedCents === 0);
      const before = await denied(csr) + await denied(va) + await denied(otherAdmin);
      ok('not another agency user, a VA or another agency\'s admin', await status(() => getOverageSettings(prisma, sCsr, A.id, now, CTX)) === 403
        && await status(() => getOverageSettings(prisma, sVa, A.id, now, CTX)) === 403 && await status(() => getOverageSettings(prisma, sOther, A.id, now, CTX)) === 403);
      ok('…each refusal logged', (await denied(csr) + await denied(va) + await denied(otherAdmin)) === before + 3);
      ok('the Director of Virtual Operations sees them read-only (usage, no billing)', !(await getOverageSettings(prisma, sDvo, A.id, now, CTX)).canEdit);
      ok('not staff in reach without setup, billing review or usage; never a VA, whatever it may do', await status(() => getOverageSettings(prisma, withPerms(sAm, [], ['requests.classify', 'usage.view', 'agencies.setup']), A.id, now, CTX)) === 403
        && await status(() => getOverageSettings(prisma, withPerms(sVa, ['usage.view', 'requests.classify']), A.id, now, CTX)) === 403);
      ok('another agency\'s admin may never authorise, even if named', !mayAuthorise(sOther, A.id, { authoriserIds: [otherAdmin.id] }) && mayAuthorise(sOwner, A.id, { authoriserIds: [] })
        && mayAuthorise(sCsr, A.id, { authoriserIds: [csr.id] }) && !mayAuthorise(sCsr, A.id, { authoriserIds: [] }) && !mayAuthorise(sAm, A.id, { authoriserIds: [am.id] }));

      ok('changed only by the Owner / Admin or Desk agency setup: not the AM, another user or another agency', await status(() => settings({ ...base, version: null }, sAm)) === 403
        && await status(() => settings({ ...base, version: null }, sCsr)) === 403 && await status(() => settings({ ...base, version: null }, sOther)) === 403);
      ok('every field checked: yes or no answers, limits in whole cents up to $1,000,000', await status(() => settings({ ...base, requireApproval: 'yes', version: null })) === 400
        && await status(() => settings({ ...base, autoStandard: undefined, version: null })) === 400
        && await status(() => settings({ ...base, perRequestLimitCents: -1, version: null })) === 400 && await status(() => settings({ ...base, perRequestLimitCents: 10.5, version: null })) === 400
        && await status(() => settings({ ...base, monthlyLimitCents: 100_000_001, version: null })) === 400);
      ok('authorisers: active users of this agency only, up to 20', await status(() => settings({ ...base, authoriserIds: [otherAdmin.id], version: null })) === 400
        && await status(() => settings({ ...base, authoriserIds: [gone.id], version: null })) === 400 && await status(() => settings({ ...base, authoriserIds: ['nope'], version: null })) === 400
        && await status(() => settings({ ...base, authoriserIds: [am.id], version: null })) === 400);
      ok('a stale version is refused', await status(() => settings({ ...base, version: '2020-01-01T00:00:00.000Z' })) === 409);
      const saved = await settings({ ...base, version: null });
      ok('saved by the Owner / Admin', saved.settings.requireApproval && saved.version !== null);
      ok('…a change made meanwhile is refused, not overwritten', await status(() => settings({ ...base, version: null })) === 409);
      const audit = await prisma.deskAuditLog.findFirst({ where: { action: 'agency.overage_settings_changed', agencyId: A.id }, orderBy: { createdAt: 'desc' } });
      ok('…and logged, from and to', (audit?.metadata as Json)?.from?.requireApproval === false && (audit?.metadata as Json)?.to?.requireApproval === true && audit?.actorId === owner.id);
    }

    section('Is it an overage?');
    let held: Task;
    let firstCoi: Task;
    {
      const off = await request('COI', nAcct.id, N.id);
      await prisma.agencyOverageSettings.create({ data: { agencyId: N.id, requireApproval: true } });
      ok('no plan: never asked (billing waits for one)', (await start(off)).status === 'IN_PROGRESS');
      firstCoi = await start(await request('COI', small.id));
      ok('within the month\'s allowance: work begins', firstCoi.status === 'IN_PROGRESS' && firstCoi.overageAuth === null, [firstCoi.status, firstCoi.overageAuth]);
      const service = await start(await request('OTHER', bare.id));
      ok('unlimited service work: never asked', service.status === 'IN_PROGRESS' && !service.overageAuth);
      const sub = await createSubtask(prisma, sAm, firstCoi.id, { type: 'COI', title: `${TAG} sub` });
      await assignTask(prisma, sAm, sub.id, am.id);
      ok('a subtask: never asked', (await changeTaskStatus(prisma, sAm, sub.id, 'IN_PROGRESS')).status === 'IN_PROGRESS');
      const billableSub = await createSubtask(prisma, sAm, firstCoi.id, { type: 'COI', title: `${TAG} billable sub` });
      await prisma.task.update({ where: { id: billableSub.id }, data: { nonBillable: false } });
      await assignTask(prisma, sAm, billableSub.id, am.id);
      ok('…even one marked billable: it is part of its request', (await changeTaskStatus(prisma, sAm, billableSub.id, 'IN_PROGRESS')).status === 'IN_PROGRESS');
      const nb = await request('COI', small.id);
      await prisma.task.update({ where: { id: nb.id }, data: { nonBillable: true } });
      ok('non-billable work: never asked', (await start(await reload(nb))).status === 'IN_PROGRESS');
      await changeTaskStatus(prisma, sAm, nb.id, 'CANCELLED', { reason: 'Not needed.' });
      const out = await overageOutlook(prisma, await request('COI', small.id), now, cal.timeZone);
      ok('the allowance is 1 and 1 COI is under way: the next would be an overage', out.kind === 'OVERAGE' && out.charge.pricing === 'LISTED' && out.charge.cents === 700, out);

      held = await request('COI', small.id);
      held = await start(held);
      ok('so when work begins it waits on the agency instead, its clock stopped', held.status === 'WAITING_ON_AGENCY' && held.overageAuth === 'PENDING' && !!held.slaPausedAt && !held.startedAt);
      ok('…with the expected charge and month, and when it was asked', held.overageEstimatePricing === 'LISTED' && held.overageEstimateCents === 700 && held.overageAuthPeriod === M && !!held.overageAuthRequestedAt);
      const ev = await prisma.taskEvent.findFirst({ where: { taskId: held.id, kind: 'STATUS_CHANGED' }, orderBy: { createdAt: 'desc' } });
      ok('the agency is told why, without the amount', ev?.visibility === 'AGENCY' && ev.body === AUTH_REQUEST_TEXT && !/\$|\d{3}/.test(ev.body ?? '')
        && (ev.metadata as Json)?.authorisation?.why === 'NOT_AUTOMATIC');
      ok('…and it is logged', (await prisma.deskAuditLog.count({ where: { action: 'task.authorisation_requested', entityId: held.id } })) === 1);
    }

    section('While it waits');
    {
      ok('only starting again or cancelling: no other wait', await status(() => changeTaskStatus(prisma, sAm, held.id, 'WAITING_ON_CARRIER', { reason: 'x' })) === 409);
      ok('starting again checks again: still not authorised', (await message(() => start(held))).includes('not authorised'));
      const view = (await getTaskDetail(prisma, sAm, held.id, CTX)) as Json;
      ok('the request page offers only those two', view.permissions.statusMoves.slice().sort().join() === 'CANCELLED,IN_PROGRESS', view.permissions.statusMoves);
      ok('…and says it is waiting, without the amount for an AM without prices', view.authorisation?.status === 'PENDING' && !('cents' in view.authorisation));
      ok('…the amount for someone who sees prices', ((await getTaskDetail(prisma, sDao, held.id, CTX)) as Json).authorisation?.cents === 700);
      const { resumed } = await addTaskNote(prisma, sProducer, held.id, { body: 'Any update?' }, CTX);
      ok('an agency reply isn\'t an answer: it keeps waiting', !resumed && (await reload(held)).status === 'WAITING_ON_AGENCY');
      const prod = (await getTaskDetail(prisma, sProducer, held.id, CTX)) as Json;
      const own = (await getTaskDetail(prisma, sOwner, held.id, CTX)) as Json;
      ok('the agency sees it waiting; only those who may authorise see the expected charge', prod.authorisation?.status === 'PENDING' && prod.authorisation.canDecide === false && !('estimate' in prod.authorisation)
        && own.authorisation?.canDecide === true && own.authorisation.estimate?.cents === 700 && own.authorisation.estimate?.pricing === 'LISTED');
    }

    section('The agency\'s answer');
    {
      const before = await denied(producer);
      ok('not a user it didn\'t name, nor Desk staff', await status(() => decideAuthorisation(prisma, sProducer, held.id, { decision: 'AUTHORISE' }, CTX)) === 403
        && await status(() => decideAuthorisation(prisma, sAm, held.id, { decision: 'AUTHORISE' }, CTX)) === 403);
      ok('…logged', (await denied(producer)) === before + 1);
      ok('authorise or decline, nothing else; a note up to 500 characters', await status(() => decideAuthorisation(prisma, sOwner, held.id, { decision: 'MAYBE' }, CTX)) === 400
        && await status(() => decideAuthorisation(prisma, sOwner, held.id, { decision: 'AUTHORISE', note: 'x'.repeat(501) }, CTX)) === 400);
      const a = await decideAuthorisation(prisma, sOwner, held.id, { decision: 'AUTHORISE', note: 'Go ahead.' }, CTX);
      ok('the Owner / Admin authorises: work begins, its clock running again', a.status === 'IN_PROGRESS' && a.overageAuth === 'AUTHORISED' && a.overageAuthAuto === false
        && a.overageAuthById === owner.id && !!a.overageAuthDecidedAt && !!a.startedAt && !a.slaPausedAt);
      const ev = await prisma.taskEvent.findFirst({ where: { taskId: held.id, kind: 'STATUS_CHANGED' }, orderBy: { createdAt: 'desc' } });
      ok('…in the history, with the note', ev?.actorId === owner.id && ev.body === 'Go ahead.' && (ev.metadata as Json)?.authorisation?.status === 'AUTHORISED');
      ok('…answered once', await status(() => decideAuthorisation(prisma, sOwner, held.id, { decision: 'AUTHORISE' }, CTX)) === 409);
      ok('the month\'s authorised total counts it', await authorisedInMonth(prisma, A.id, M) === 700);

      await settings({ ...base, authoriserIds: [csr.id], version: await current() });
      let t = await start(await request('COI', small.id));
      const d = await decideAuthorisation(prisma, sCsr, t.id, { decision: 'DECLINE', note: 'Not this month.' }, CTX);
      ok('a named user may answer; declining cancels the request, with the note', d.status === 'CANCELLED' && d.overageAuth === 'DECLINED' && d.overageAuthById === csr.id
        && (await prisma.taskEvent.findFirst({ where: { taskId: t.id, kind: 'STATUS_CHANGED' }, orderBy: { createdAt: 'desc' } }))?.body === 'The overage was not authorised: Not this month.');
      ok('…a declined request doesn\'t count toward the month', await authorisedInMonth(prisma, A.id, M) === 700);
      await settings({ ...base, authoriserIds: [], version: await current() });
      t = await start(await request('COI', small.id));
      ok('no longer named: may not answer', await status(() => decideAuthorisation(prisma, sCsr, t.id, { decision: 'AUTHORISE' }, CTX)) === 403);
      await assignTask(prisma, sAm, t.id, null);
      ok('released while waiting, it keeps waiting', (await reload(t)).status === 'WAITING_ON_AGENCY');
      const q = await decideAuthorisation(prisma, sOwner, t.id, { decision: 'AUTHORISE' }, CTX);
      ok('authorised with nobody holding it: back to the queue as New', q.status === 'NEW' && q.overageAuth === 'AUTHORISED');
      await assignTask(prisma, sAm, q.id, am.id);
      ok('…and never asked again when it starts', (await start(await reload(q))).status === 'IN_PROGRESS');
      // Authorised once (700) plus this one (700).
      ok('the month\'s total, both counted', await authorisedInMonth(prisma, A.id, M) === 1400);
    }

    section('Prices that are always asked, and no classification');
    {
      const r = await request('RENEWAL', bare.id);
      ok('no classification, and the price depends on it: refused until classified', (await message(() => start(r))).startsWith('Classify this request') && (await reload(r)).status === 'ASSIGNED');
      await settings({ ...base, autoStandard: true, version: await current() });
      const from = await start(await request('RENEWAL', middle.id));
      ok('a "from" price is asked even with automatic authorisation', from.status === 'WAITING_ON_AGENCY' && from.overageEstimatePricing === 'MINIMUM'
        && ((await prisma.taskEvent.findFirst({ where: { taskId: from.id, kind: 'STATUS_CHANGED' }, orderBy: { createdAt: 'desc' } }))?.metadata as Json)?.authorisation?.why === 'NOT_STANDARD');
      const cu = await start(await request('NEW_BUSINESS', custom.id));
      ok('Complex / Custom: asked, priced individually', cu.status === 'WAITING_ON_AGENCY' && cu.overageEstimatePricing === 'CUSTOM' && cu.overageEstimateCents === null);
    }

    section('Authorised automatically');
    {
      await settings({ ...base, autoStandard: true, perRequestLimitCents: 1000, monthlyLimitCents: 2500, version: await current() });
      const auto = await start(await request('COI', small.id));
      ok('a standard overage within the limits: authorised automatically, work begins', auto.status === 'IN_PROGRESS' && auto.overageAuth === 'AUTHORISED' && auto.overageAuthAuto === true
        && auto.overageEstimateCents === 700 && !auto.overageAuthById);
      ok('…in the history', ((await prisma.taskEvent.findFirst({ where: { taskId: auto.id, kind: 'STATUS_CHANGED' }, orderBy: { createdAt: 'desc' } }))?.metadata as Json)?.authorisation?.auto === true);
      const rushTask = await request('COI', small.id);
      await prisma.task.update({ where: { id: rushTask.id }, data: { rush: true } });
      const rush = await start(await reload(rushTask));
      ok('over the per-request limit (rush: $10.50 > $10): asked', rush.status === 'WAITING_ON_AGENCY' && rush.overageEstimateCents === 1050
        && ((await prisma.taskEvent.findFirst({ where: { taskId: rush.id, kind: 'STATUS_CHANGED' }, orderBy: { createdAt: 'desc' } }))?.metadata as Json)?.authorisation?.why === 'OVER_REQUEST_LIMIT');
      // 2,100 authorised so far this month; another 700 would pass 2,500.
      const month = await start(await request('COI', small.id));
      ok('over the monthly limit: asked', month.status === 'WAITING_ON_AGENCY'
        && ((await prisma.taskEvent.findFirst({ where: { taskId: month.id, kind: 'STATUS_CHANGED' }, orderBy: { createdAt: 'desc' } }))?.metadata as Json)?.authorisation?.why === 'OVER_MONTHLY_LIMIT', await authorisedInMonth(prisma, A.id, M));
      await settings({ ...base, autoStandard: true, perRequestLimitCents: 1000, monthlyLimitCents: null, version: await current() });
      const again = await start(month);
      ok('starting again after the limit was raised: authorised automatically then', again.status === 'IN_PROGRESS' && again.overageAuth === 'AUTHORISED' && again.overageAuthAuto === true);
      const total = await authorisedInMonth(prisma, A.id, M);
      await changeTaskStatus(prisma, sAm, again.id, 'CANCELLED', { reason: 'Withdrawn by the agency.' });
      ok('an authorised request later cancelled no longer counts toward the month', await authorisedInMonth(prisma, A.id, M) === total - 700, [total, await authorisedInMonth(prisma, A.id, M)]);
      await settings({ ...base, requireApproval: false, version: await current() });
      const off = await start(rush);
      ok('approval switched off: starting again goes ahead, and nothing is asked any more', off.status === 'IN_PROGRESS' && off.overageAuth === null && off.overageEstimateCents === null
        && ((await prisma.taskEvent.findFirst({ where: { taskId: off.id, kind: 'STATUS_CHANGED' }, orderBy: { createdAt: 'desc' } }))?.metadata as Json)?.authorisation?.status === 'NOT_NEEDED');
      ok('…new work beyond the plan just goes ahead', (await start(await request('COI', small.id))).status === 'IN_PROGRESS');
      await settings({ ...base, version: await current() });
    }

    section('Remarketing, by credits');
    {
      const first = await start(await request('REMARKETING', small.id));
      ok('a credit available: work begins and the credit is reserved', first.status === 'IN_PROGRESS' && first.creditsReserved === 1 && !first.overageAuth);
      const next = await start(await request('REMARKETING', small.id));
      const expected = await priceOverage(prisma, next, await classNow(prisma, next));
      ok('no credits left: asked, at the remarketing price', next.status === 'WAITING_ON_AGENCY' && next.overageEstimatePricing === 'LISTED' && next.overageEstimateCents === expected.cents && expected.cents !== null);
      const cancelled = await changeTaskStatus(prisma, sAm, next.id, 'CANCELLED', { reason: 'The agency changed its mind.' });
      ok('cancelled by staff while waiting: nothing left asked', cancelled.status === 'CANCELLED' && cancelled.overageAuth === null
        && ((await prisma.taskEvent.findFirst({ where: { taskId: next.id, kind: 'STATUS_CHANGED' }, orderBy: { createdAt: 'desc' } }))?.metadata as Json)?.authorisation?.status === 'WITHDRAWN');
    }

    section('Unanswered');
    let waiting: Task;
    {
      waiting = await start(await request('ENDORSEMENT', small.id));
      const fresh = await start(await request('ENDORSEMENT', small.id));
      await prisma.task.update({ where: { id: waiting.id }, data: { overageAuthRequestedAt: new Date(now.getTime() - 10 * DAY) } });
      const r = await chaseUnansweredAuthorisations(prisma, { now, agencyIds: [A.id] });
      const w = await reload(waiting);
      ok(`after ${AUTH_CHASE_DAYS} business days the Account Manager is told, once; a request asked today isn't`, r.chased >= 1 && !!w.overageAuthChasedAt && !(await reload(fresh)).overageAuthChasedAt);
      ok('…noted in the internal history', (await prisma.taskEvent.count({ where: { taskId: waiting.id, kind: 'NOTE', visibility: 'INTERNAL', metadata: { equals: { automatic: 'authorisation_unanswered', sentTo: 0 } } } })) === 1);
      ok('…and never again', (await chaseUnansweredAuthorisations(prisma, { now, agencyIds: [A.id] })).chased === 0);
      ok('it still waits: never authorised by silence', w.status === 'WAITING_ON_AGENCY' && w.overageAuth === 'PENDING');
      ok('the staff page says the AM was told', !!((await getTaskDetail(prisma, sAm, waiting.id, CTX)) as Json).authorisation?.chasedAt);
      ok('the settings count what is waiting', (await getOverageSettings(prisma, sOwner, A.id, now, CTX)).waiting >= 2);
    }

    section('Who is emailed');
    {
      await settings({ ...base, authoriserIds: [csr.id], version: await current() });
      const sent: { to: string; text: string }[] = [];
      process.env.DESK_EMAIL_NOTIFICATIONS = 'on';
      setNotificationSender(async (m) => { sent.push({ to: m.to, text: m.text }); return { ok: true, id: 'test' }; });
      try {
        await notifyAuthorisationRequested(prisma, waiting, am.id);
        // After a status change too (the route's own call), rather than the usual "needs your attention".
        await notifyStatusChanged(prisma, await reload(waiting), am.id);
      } finally {
        setNotificationSender(null);
        process.env.DESK_EMAIL_NOTIFICATIONS = 'off';
      }
      ok('those who may authorise: the Owner / Admin and the named user, not the others; the same after the status change', sent.map((s) => s.to).sort().join() === [owner.email, owner.email, csr.email, csr.email].sort().join(), sent.map((s) => s.to));
      ok('…without the amount', sent.every((s) => !/\$\d/.test(s.text)));
      ok('…recorded as authorisation requests', (await prisma.deskNotification.count({ where: { taskId: waiting.id, event: 'OVERAGE_AUTH_REQUESTED' } })) === 4
        && (await prisma.deskNotification.count({ where: { taskId: waiting.id, event: 'NEEDS_ATTENTION' } })) === 0);
    }

    section('Screens and routes');
    {
      const team = readFileSync('app/(desk)/desk/team/page.tsx', 'utf8');
      const detail = readFileSync('app/components/desk/agencies/AgencyDetail.tsx', 'utf8');
      const panel = readFileSync('app/components/desk/agencies/OverageSettingsPanel.tsx', 'utf8');
      ok('the settings on the agency\'s Team page and its Desk page, the panel taking only types from the server code', team.includes('<OverageSettingsPanel') && detail.includes('<OverageSettingsPanel')
        && /import type \{ OverageSettingsView \} from '@\/lib\/desk\/overage-authorisation'/.test(panel) && !/from '@\/lib\/(prisma|desk\/(overage-authorisation|access|tasks))'/.test(panel.replace(/import type[^\n]*\n/g, '')));
      const agencyPage = readFileSync('app/components/desk/tracker/AgencyRequest.tsx', 'utf8');
      ok('the agency\'s request page asks for the answer', ['desk-request-authorisation', 'desk-request-authorise', 'desk-request-decline', 'desk-request-authorisation-estimate'].every((id) => agencyPage.includes(id)));
      ok('the staff request page says it is waiting', readFileSync('app/components/desk/workspace/TaskWorkspace.tsx', 'utf8').includes('desk-task-authorisation'));
      ok('the alert check chases unanswered requests', readFileSync('lib/desk/alerts.ts', 'utf8').includes('chaseUnansweredAuthorisations('));

      const [tOwner, tCsr, tProducer, tAm] = await Promise.all([createSession(owner.id), createSession(csr.id), createSession(producer.id), createSession(am.id)]);
      const req = (url: string, method: string, token: string | null, body?: unknown) => new NextRequest(`http://localhost${url}`, {
        method, headers: { ...(token ? { cookie: `session_token=${token}` } : {}), 'content-type': 'application/json' }, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
      });
      const aParams = { params: Promise.resolve({ id: A.id }) };
      const g = await settingsGet(req(`/api/desk/agencies/${A.id}/overage`, 'GET', tOwner), aParams);
      const view = (await g.json()) as Json;
      ok('settings: 200 for the Owner / Admin, 403 for another user, 401 signed out', g.status === 200 && view.settings.requireApproval === true
        && (await settingsGet(req(`/api/desk/agencies/${A.id}/overage`, 'GET', tProducer), aParams)).status === 403
        && (await settingsGet(req(`/api/desk/agencies/${A.id}/overage`, 'GET', null), aParams)).status === 401);
      const put = await settingsPut(req(`/api/desk/agencies/${A.id}/overage`, 'PUT', tOwner, { ...base, authoriserIds: [csr.id], version: view.version }), aParams);
      ok('…changed by the Owner / Admin; refused for the AM; 400 for no body', put.status === 200
        && (await settingsPut(req(`/api/desk/agencies/${A.id}/overage`, 'PUT', tAm, { ...base, version: null }), aParams)).status === 403
        && (await settingsPut(req(`/api/desk/agencies/${A.id}/overage`, 'PUT', tOwner, 'not json'), aParams)).status === 400);
      const tParams = { params: Promise.resolve({ id: waiting.id }) };
      ok('answer: 403 for a user not named, 401 signed out, 400 for no body', (await authoriseRoute(req(`/api/desk/tasks/${waiting.id}/authorisation`, 'POST', tProducer, { decision: 'AUTHORISE' }), tParams)).status === 403
        && (await authoriseRoute(req(`/api/desk/tasks/${waiting.id}/authorisation`, 'POST', null, { decision: 'AUTHORISE' }), tParams)).status === 401
        && (await authoriseRoute(req(`/api/desk/tasks/${waiting.id}/authorisation`, 'POST', tCsr, 'not json'), tParams)).status === 400);
      const res = await authoriseRoute(req(`/api/desk/tasks/${waiting.id}/authorisation`, 'POST', tCsr, { decision: 'AUTHORISE' }), tParams);
      const body = (await res.json()) as Json;
      ok('…200 for a named user, answered with their own view of the request', res.status === 200 && body.authorisation?.status === 'AUTHORISED' && body.status === 'IN_PROGRESS' && !('pod' in body));
    }

    // firstCoi stays referenced for the fixture's story: the one COI within the allowance.
    void firstCoi;
  } catch (err) {
    console.error(err);
    fail++;
  } finally {
    await wipe();
    const left = await prisma.user.count({ where: { email: { startsWith: TAG } } })
      + await prisma.agency.count({ where: { id: { in: cleanup.agencyIds } } })
      + await prisma.task.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.insuredAccount.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.agencyOverageSettings.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.deskPlan.count({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm57test' } }] } })
      + await prisma.deskPosition.count({ where: { code: { startsWith: TAG } } })
      + await prisma.deskAuditLog.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.deskNotification.count({ where: { agencyId: { in: cleanup.agencyIds } } });
    ok('temporary records removed, audit entries and emails included', left === 0, left);
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();
