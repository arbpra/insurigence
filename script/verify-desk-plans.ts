/**
 * Module 54: the plan catalogue.
 *
 * Plans with monthly prices, managed accounts, allowances, remarketing
 * credits and their maximum balance, and the one-time implementation fee;
 * custom plans; an agency's own credits and fee; the client's figures entered
 * once. Checked on temporary plans and records in the live database (the real
 * plans are read, never changed):
 *  - who sees plans and prices, who changes them, refusals logged;
 *  - creating and changing a plan: every field checked, only what is sent
 *    changes, a stale page refused, the audit log without amounts;
 *  - remarketing counted in credits, never as a unit allowance;
 *  - an agency on a plan: its own credits, cap and fee, prices hidden from
 *    those who may not see them, waiting work classified once allowances exist;
 *  - the client's figures, entered once and only into untouched plans;
 *  - the screen, the navigation and the routes; nothing left behind.
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { NextRequest } from 'next/server';
import type { DeskAgencyReach, DeskDepartment, Prisma, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createSession } from '../lib/auth';
import { DeskAccessError, resolveDeskScope, type DeskScope } from '../lib/desk/access';
import { getAgencySetup, updateAgencySetup } from '../lib/desk/agency-setup';
import { CLIENT_PLAN_FIGURES, DEFAULT_PLANS } from '../lib/desk/defaults';
import { navAccess, navFor } from '../lib/desk/navigation';
import { DEFAULT_POSITIONS } from '../lib/desk/permission-catalogue';
import { applyPlanFigures, createPlan, getPlans, updatePlan } from '../lib/desk/plan-admin';
import { PLAN_CATEGORIES, dollars, toCents, toWhole } from '../lib/desk/plan-view';
import { GET as listRoute, POST as createRoute } from '../app/api/desk/admin/plans/route';
import { PATCH as updateRoute } from '../app/api/desk/admin/plans/[id]/route';

process.env.DESK_EMAIL_NOTIFICATIONS = 'off';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail: unknown = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== '' ? `  ${JSON.stringify(detail)}` : ''}`);
};
const section = (s: string) => console.log(`\n${s}`);

const TAG = `m54test${Date.now()}`;
const CODE = `M54T${TAG.slice(7)}`; // plan codes are capitals
const MARKER = `plan-figures:${TAG}`;
const CTX = { ip: '203.0.113.54', userAgent: 'verify-desk-plans' };
const cleanup = { agencyIds: [] as string[], userIds: [] as string[] };

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  const userId = { in: cleanup.userIds };
  const positions = (await prisma.deskPosition.findMany({ where: { code: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  // By name too: a plan whose code slipped past the code check (as under a
  // fault check) is still this suite's, from this run or an earlier one.
  const plans = (await prisma.deskPlan.findMany({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm54test' } }] }, select: { id: true } })).map((p) => p.id);
  await prisma.task.deleteMany({ where: { agencyId } });
  const agencyPlans = (await prisma.agencyDeskPlan.findMany({ where: { OR: [{ agencyId }, { planId: { in: plans } }] }, select: { id: true } })).map((p) => p.id);
  await prisma.agencyAllowanceOverride.deleteMany({ where: { agencyDeskPlanId: { in: agencyPlans } } });
  await prisma.agencyDeskPlan.deleteMany({ where: { id: { in: agencyPlans } } });
  await prisma.deskPlanAllowance.deleteMany({ where: { planId: { in: plans } } });
  await prisma.deskPlan.deleteMany({ where: { id: { in: plans } } });
  await prisma.deskJobRun.deleteMany({ where: { id: MARKER } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskPositionHolder.deleteMany({ where: { OR: [{ userId }, { positionId: { in: positions } }] } });
  await prisma.deskPosition.deleteMany({ where: { id: { in: positions } } });
  await prisma.deskNotification.deleteMany({ where: { OR: [{ agencyId }, { recipientId: userId }] } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: userId }, { entityId: { in: plans } }] } });
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { OR: [{ id: userId }, { email: { startsWith: TAG } }] } });
  // Module 56: credits caught up for its agencies (opening usage, or remarketing work).
  await prisma.deskCreditEntry.deleteMany({ where: { agencyId } });
  await prisma.deskCreditLot.deleteMany({ where: { agencyId } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
}

const message = async (fn: () => Promise<unknown>) => {
  try { await fn(); return ''; } catch (e) { if (e instanceof DeskAccessError) return e.message; throw e; }
};
const status = async (fn: () => Promise<unknown>) => {
  try { await fn(); return 200; } catch (e) { if (e instanceof DeskAccessError) return e.status; throw e; }
};
type Json = Record<string, any>;
const without = (s: DeskScope, key: string) => ({ ...s, permissions: ('permissions' in s ? s.permissions : []).filter((k) => k !== key) }) as DeskScope;

(async () => {
  try {
    const A = await prisma.agency.create({ data: { name: `${TAG} Alpha`, deskEnabled: true } });
    cleanup.agencyIds.push(A.id);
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
    const sa = await person('sa', 'SUPER_ADMIN');
    const coo = await person('coo', 'DESK_ADMIN'); await hold(coo.id, 'COO');
    const dvo = await person('dvo', 'DESK_VA'); await hold(dvo.id, 'DIRECTOR_VIRTUAL_OPS');
    const dao = await person('dao', 'ACCOUNT_MANAGER'); await hold(dao.id, 'DIRECTOR_AGENCY_OPS');
    const sam = await person('sam', 'ACCOUNT_MANAGER'); await hold(sam.id, 'SENIOR_AM');
    const am = await person('am', 'ACCOUNT_MANAGER'); await hold(am.id, 'AM');
    const va = await person('va', 'DESK_VA'); await hold(va.id, 'VA');
    const owner = await person('owner', 'ADMIN', A.id);
    await prisma.agencyDeskAssignment.create({ data: { agencyId: A.id, primaryAmId: am.id } });
    const S = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sSa, sCoo, sDvo, sDao, sSam, sAm, sVa, sOwner] = await Promise.all([sa, coo, dvo, dao, sam, am, va, owner].map(S));
    const denied = (u: { id: string }) => prisma.deskAuditLog.count({ where: { actorId: u.id, action: 'access.denied' } });
    const mine = (setup: { plans: Json[] }) => setup.plans.filter((p) => p.code.startsWith(CODE));

    section('Who sees plans and who changes them');
    {
      ok('changing plans: by default the COO only (and the Super Admin, above positions)', DEFAULT_POSITIONS.filter((p) => p.permissions.includes('plans.manage')).map((p) => p.code).join() === 'COO');
      const cooView = await getPlans(prisma, sCoo);
      const saView = await getPlans(prisma, sSa);
      ok('the COO and the Super Admin may change them, with prices', cooView.canEdit && cooView.showsPrices && saView.canEdit && saView.showsPrices);
      const daoView = await getPlans(prisma, sDao);
      const real = daoView.plans.find((p) => p.code === 'CORE');
      ok('the Director of Agency Operations sees them with prices, read-only', !daoView.canEdit && daoView.showsPrices && (!real || real.monthlyPriceCents !== null));
      ok('the Senior AM sees them read-only', !(await getPlans(prisma, sSam)).canEdit);
      ok('the Director of Virtual Operations, the AM, a VA and the agency see none', await status(() => getPlans(prisma, sDvo)) === 403
        && await status(() => getPlans(prisma, sAm)) === 403 && await status(() => getPlans(prisma, sVa)) === 403 && await status(() => getPlans(prisma, sOwner)) === 403);
      const noPrices = await getPlans(prisma, without(sCoo, 'billing.prices'));
      ok('managing plans without prices: no prices and no changes', !noPrices.canEdit && !noPrices.showsPrices && noPrices.plans.every((p) => p.monthlyPriceCents === null && p.implementationFeeCents === null));
      const d0 = await denied(dao);
      ok('the Director of Agency Operations can\'t create or change one, refused and logged', await status(() => createPlan(prisma, sDao, { code: `${CODE}_X`, name: 'x', monthlyPriceCents: 1 }, CTX)) === 403
        && (await denied(dao)) === d0 + 1);
    }

    section('Creating a plan');
    let planId = '';
    {
      const created = await createPlan(prisma, sCoo, {
        code: `${CODE}_custom`, name: `  ${TAG}   Custom Acme `, monthlyPriceCents: 325_000, priceIsStartingAt: false, managedAccounts: 180,
        allowances: [{ category: 'COI', monthlyUnits: 40 }, { category: 'SERVICE', monthlyUnits: null }], monthlyCredits: 2, maxCreditBalance: 6, implementationFeeCents: 50_000,
      }, CTX);
      const p = created.plan;
      planId = p.id;
      ok('a custom plan with all its figures', p.code === `${CODE}_CUSTOM` && p.name === `${TAG} Custom Acme` && p.monthlyPriceCents === 325_000 && p.managedAccounts === 180
        && p.monthlyCredits === 2 && p.maxCreditBalance === 6 && p.implementationFeeCents === 50_000 && p.isActive && p.agencies === 0);
      ok('…its allowances, unlimited included', JSON.stringify(p.allowances) === JSON.stringify([{ category: 'COI', monthlyUnits: 40 }, { category: 'SERVICE', monthlyUnits: null }]));
      ok('…at the end of the list', p.sortOrder > Math.max(...(await getPlans(prisma, sCoo)).plans.filter((x) => x.id !== p.id).map((x) => x.sortOrder)));
      const au = await prisma.deskAuditLog.findFirst({ where: { action: 'plan.created', entityId: p.id } });
      ok('…audited without its amounts', !!au && au.actorId === coo.id && (au.metadata as Json).code === `${CODE}_CUSTOM` && !/325000|50000|3250|500\b/.test(JSON.stringify(au.metadata)));
      const make = (body: Json) => status(() => createPlan(prisma, sCoo, { code: `${CODE}_B`, name: `${TAG} b`, monthlyPriceCents: 100, ...body }, CTX));
      ok('the code: letters, digits, underscores, and only once', await make({ code: 'x' }) === 400 && await make({ code: '9LIVES' }) === 400 && await make({ code: 'HAS SPACE' }) === 400
        && await make({ code: `${CODE}_CUSTOM` }) === 409);
      ok('a name and a price are required', await make({ name: undefined }) === 400 && await make({ name: '  ' }) === 400 && await make({ monthlyPriceCents: undefined }) === 400 && await make({ monthlyPriceCents: null }) === 400);
      ok('amounts are whole cents within range', await make({ monthlyPriceCents: 12.5 }) === 400 && await make({ monthlyPriceCents: -1 }) === 400
        && await make({ monthlyPriceCents: 100_000_001 }) === 400 && await make({ implementationFeeCents: '1000' }) === 400);
      ok('counts are whole numbers', await make({ managedAccounts: 1.5 }) === 400 && await make({ monthlyCredits: -2 }) === 400 && await make({ maxCreditBalance: 10_001 }) === 400);
      ok('remarketing is counted in credits, never as an allowance', await make({ allowances: [{ category: 'REMARKETING', monthlyUnits: 3 }] }) === 400
        && (await message(() => createPlan(prisma, sCoo, { code: `${CODE}_B`, name: 'b', monthlyPriceCents: 1, allowances: [{ category: 'REMARKETING', monthlyUnits: 3 }] }, CTX))).includes('credits'));
      const hiddenPlan = mine(await getPlans(prisma, without(sCoo, 'billing.prices'))).find((x) => x.id === p.id)!;
      ok('without prices: its price and fee hidden, the rest shown', hiddenPlan.monthlyPriceCents === null && hiddenPlan.implementationFeeCents === null && hiddenPlan.monthlyCredits === 2);
      ok('…an unknown service, or one twice, is refused', await make({ allowances: [{ category: 'GOLD', monthlyUnits: 3 }] }) === 400
        && await make({ allowances: [{ category: 'COI', monthlyUnits: 3 }, { category: 'COI', monthlyUnits: 4 }] }) === 400 && await make({ allowances: 'COI' }) === 400);
      ok('the maximum balance can\'t be below the monthly credits', await make({ monthlyCredits: 4, maxCreditBalance: 3 }) === 400);
      ok('nothing created by the refusals', (await prisma.deskPlan.count({ where: { code: `${CODE}_B` } })) === 0);
    }

    section('Changing a plan');
    {
      const load = async () => (await getPlans(prisma, sCoo)).plans.find((p) => p.id === planId)!;
      const before = await load();
      const r = await updatePlan(prisma, sCoo, planId, { version: before.version, name: `${TAG} Custom Acme 2`, monthlyPriceCents: 350_000, allowances: [{ category: 'COI', monthlyUnits: 45 }] }, CTX);
      ok('name, price and allowances changed', r.plan.name === `${TAG} Custom Acme 2` && r.plan.monthlyPriceCents === 350_000 && JSON.stringify(r.plan.allowances) === '[{"category":"COI","monthlyUnits":45}]');
      ok('…the rest as it was', r.plan.managedAccounts === 180 && r.plan.monthlyCredits === 2 && r.plan.maxCreditBalance === 6 && r.plan.implementationFeeCents === 50_000);
      const au = await prisma.deskAuditLog.findFirst({ where: { action: 'plan.changed', entityId: planId }, orderBy: { createdAt: 'desc' } });
      ok('…audited: which fields, not the amounts', JSON.stringify((au?.metadata as Json)?.changed) === '["name","monthlyPriceCents","allowances"]' && !/350000|325000/.test(JSON.stringify(au?.metadata)));
      ok('a stale page is refused', await status(() => updatePlan(prisma, sCoo, planId, { version: before.version, managedAccounts: 1 }, CTX)) === 409);
      const audits = () => prisma.deskAuditLog.count({ where: { action: 'plan.changed', entityId: planId } });
      const n = await audits();
      const same = await updatePlan(prisma, sCoo, planId, { name: `${TAG} Custom Acme 2`, monthlyPriceCents: 350_000 }, CTX);
      ok('the same values: nothing changed, nothing audited', same.notices.join() === 'Nothing has changed.' && (await audits()) === n);
      await updatePlan(prisma, sCoo, planId, { monthlyCredits: 3 }, CTX);
      ok('only the fields sent change', (await load()).monthlyCredits === 3 && (await load()).maxCreditBalance === 6 && (await load()).monthlyPriceCents === 350_000);
      ok('the maximum balance checked against what is stored', await status(() => updatePlan(prisma, sCoo, planId, { monthlyCredits: 7 }, CTX)) === 400
        && await status(() => updatePlan(prisma, sCoo, planId, { maxCreditBalance: 2 }, CTX)) === 400);
      ok('the code never changes; the price can\'t be removed', await status(() => updatePlan(prisma, sCoo, planId, { code: 'OTHER' }, CTX)) === 400
        && await status(() => updatePlan(prisma, sCoo, planId, { monthlyPriceCents: null }, CTX)) === 400);
      await updatePlan(prisma, sCoo, planId, { managedAccounts: null, implementationFeeCents: null, allowances: [] }, CTX);
      const cleared = await load();
      ok('figures can be cleared back to not set', cleared.managedAccounts === null && cleared.implementationFeeCents === null && cleared.allowances.length === 0);
      ok('an unknown plan: 404; the Senior AM: refused and logged', await status(() => updatePlan(prisma, sCoo, '0123456789abcdef01234567', { name: 'x' }, CTX)) === 404
        && await status(() => updatePlan(prisma, sCoo, 'nope', { name: 'x' }, CTX)) === 404
        && await (async () => { const d = await denied(sam); return await status(() => updatePlan(prisma, sSam, planId, { name: 'x' }, CTX)) === 403 && (await denied(sam)) === d + 1; })());
    }

    section('An agency on a plan');
    {
      // Completed work waiting for an allowance: COI has none on the plan now.
      let ref = 960_000_000 + (Date.now() % 9_000_000);
      const mkTask = (data: Partial<Prisma.TaskUncheckedCreateInput>) => prisma.task.create({ data: {
        reference: ++ref, agencyId: A.id, type: 'COI', title: `${TAG} coi`, amId: am.id, createdById: owner.id, restrictedToUserIds: [], ...data,
      } });
      const done = await mkTask({ status: 'COMPLETED', completedAt: new Date('2026-11-10T15:00:00Z'), billingPeriod: '2026-11', serviceCategory: 'COI', billableUnits: 1, nonBillable: false });

      await updatePlan(prisma, sCoo, planId, { implementationFeeCents: 40_000 }, CTX);
      const setup0 = await getAgencySetup(prisma, sCoo, A.id);
      const offered = setup0.options.plans.find((p) => p.id === planId)!;
      ok('agency setup offers the plan with its credits and fee', offered.monthlyCredits === 3 && offered.maxCreditBalance === 6 && offered.implementationFeeCents === 40_000);
      const put = (scope: DeskScope, plan: Json, version?: string) => updateAgencySetup(prisma, scope, A.id, { ...(version ? { version } : {}), plan: { planId, startsOn: '2026-11-01', ...plan } as never }, CTX);
      ok('remarketing can\'t be given units for an agency', await status(() => put(sCoo, { overrides: [{ category: 'REMARKETING', monthlyUnits: 2 }] })) === 400);
      ok('an agency\'s maximum balance can\'t be below its credits (its own or the plan\'s)', await status(() => put(sCoo, { monthlyCreditsOverride: 7 })) === 400
        && await status(() => put(sCoo, { monthlyCreditsOverride: 4, maxCreditBalanceOverride: 3 })) === 400
        && await status(() => put(sCoo, { maxCreditBalanceOverride: 2 })) === 400);
      const saved = await put(sCoo, { monthlyCreditsOverride: 4, maxCreditBalanceOverride: 12, implementationFeeCents: 0 });
      ok('its own credits, cap and fee (0 = waived)', saved.setup.plan?.monthlyCreditsOverride === 4 && saved.setup.plan.maxCreditBalanceOverride === 12 && saved.setup.plan.implementationFeeCents === 0);
      const stored = await prisma.agencyDeskPlan.findUnique({ where: { agencyId: A.id } });
      ok('…stored', stored?.monthlyCreditsOverride === 4 && stored.maxCreditBalanceOverride === 12 && stored.implementationFeeCents === BigInt(0));
      const ups = () => prisma.deskAuditLog.count({ where: { action: 'agency.desk_updated', agencyId: A.id } });
      const u0 = await ups();
      await put(sCoo, { monthlyCreditsOverride: 4, maxCreditBalanceOverride: 12, implementationFeeCents: 0 }, (await getAgencySetup(prisma, sCoo, A.id)).version);
      ok('saving the same again changes nothing', (await ups()) === u0);
      await put(sCoo, { monthlyCreditsOverride: 4, maxCreditBalanceOverride: 12, implementationFeeCents: 75_000 });
      ok('…a different fee is a change', (await ups()) === u0 + 1 && (await prisma.agencyDeskPlan.findUnique({ where: { agencyId: A.id } }))?.implementationFeeCents === BigInt(75_000));
      await put(sCoo, { monthlyCreditsOverride: 5, maxCreditBalanceOverride: 12, implementationFeeCents: 75_000 });
      ok('…and so are different credits', (await ups()) === u0 + 2 && (await prisma.agencyDeskPlan.findUnique({ where: { agencyId: A.id } }))?.monthlyCreditsOverride === 5);
      const hidden = await getAgencySetup(prisma, without(sDao, 'billing.prices'), A.id);
      ok('without prices, the agreed fee and the plans\' fees are hidden', hidden.plan?.implementationFeeCents === null && hidden.plan.monthlyCreditsOverride === 5
        && hidden.options.plans.every((p) => p.implementationFeeCents === null));
      ok('the Director of Agency Operations sees them but can\'t change them', (await getAgencySetup(prisma, sDao, A.id)).plan?.implementationFeeCents === 75_000
        && await status(() => put(sDao, { monthlyCreditsOverride: 5 })) === 403);

      ok('the waiting COI waits while the plan has no COI allowance', (await prisma.task.findUnique({ where: { id: done.id } }))?.billingClass == null);
      const r = await updatePlan(prisma, sCoo, planId, { allowances: [{ category: 'COI', monthlyUnits: 10 }] }, CTX);
      ok('giving the plan an allowance classifies it', (await prisma.task.findUnique({ where: { id: done.id } }))?.billingClass === 'INCLUDED'
        && r.notices.some((x) => x.startsWith('1 completed request')));
      ok('…and says the agency is on the plan', r.notices.some((x) => x.startsWith('1 agency is on this plan')) && r.plan.agencies === 1);
      await updatePlan(prisma, sCoo, planId, { isActive: false }, CTX);
      const later = await getAgencySetup(prisma, sCoo, A.id);
      ok('no longer offered: the agency keeps it', later.plan?.planId === planId && later.options.plans.some((p) => p.id === planId && !p.isActive));
      ok('…and still listed on the Plans page', (await getPlans(prisma, sCoo)).plans.some((p) => p.id === planId && !p.isActive));
    }

    section('The client\'s figures');
    {
      const by = Object.fromEntries(CLIENT_PLAN_FIGURES.map((f) => [f.code, f]));
      const line = (c: string) => { const f = by[c]; const u = (k: string) => f.allowances.find((a) => a.category === k)?.monthlyUnits; return [f.managedAccounts, u('COI'), u('ENDORSEMENT'), u('RENEWAL'), f.monthlyCredits, f.maxCreditBalance, f.implementationFeeCents].join(); };
      ok('Core: 100 accounts, 30 COIs, 15 endorsements, 10 renewals, 1 credit (max 3), $1,000 fee', line('CORE') === '100,30,15,10,1,3,100000');
      ok('Growth: 250, 75, 30, 25, 3 (max 9), $1,000', line('GROWTH') === '250,75,30,25,3,9,100000');
      ok('Complete: 500, 150, 60, 50, 6 (max 18), $1,000', line('COMPLETE') === '500,150,60,50,6,18,100000');
      ok('no remarketing, new-business or general-service allowance guessed', CLIENT_PLAN_FIGURES.every((f) => f.allowances.every((a) => ['COI', 'ENDORSEMENT', 'RENEWAL'].includes(a.category))));
      ok('the plan prices are the client\'s: $1,500, $2,500, from $4,000', DEFAULT_PLANS.map((p) => `${p.code}:${p.monthlyPriceCents}:${p.priceIsStartingAt}`).join() === 'CORE:150000:false,GROWTH:250000:false,COMPLETE:400000:true');

      const fresh = await createPlan(prisma, sCoo, { code: `${CODE}_FRESH`, name: `${TAG} fresh`, monthlyPriceCents: 1 }, CTX);
      const filled = await createPlan(prisma, sCoo, { code: `${CODE}_FILLED`, name: `${TAG} filled`, monthlyPriceCents: 1, managedAccounts: 7 }, CTX);
      const figs = [
        { ...by.CORE, code: `${CODE}_FRESH` },
        { ...by.GROWTH, code: `${CODE}_FILLED` },
        { ...by.COMPLETE, code: `${CODE}_MISSING` },
      ];
      const entered = await applyPlanFigures(prisma, figs, MARKER);
      const f1 = await prisma.deskPlan.findUnique({ where: { id: fresh.plan.id }, include: { allowances: true } });
      ok('entered into a plan as first created', entered.join() === `${CODE}_FRESH` && f1?.managedAccounts === 100 && f1.monthlyCredits === 1 && f1.maxCreditBalance === 3
        && f1.implementationFeeCents === BigInt(100_000) && f1.allowances.length === 3);
      ok('…a plan someone filled in is left alone', (await prisma.deskPlan.findUnique({ where: { id: filled.plan.id }, include: { allowances: true } }))?.managedAccounts === 7
        && (await prisma.deskPlanAllowance.count({ where: { planId: filled.plan.id } })) === 0);
      ok('…recorded once', JSON.stringify(((await prisma.deskJobRun.findUnique({ where: { id: MARKER } }))?.result as Json)?.plans) === JSON.stringify([`${CODE}_FRESH`]));
      await updatePlan(prisma, sCoo, fresh.plan.id, { managedAccounts: null, monthlyCredits: null, maxCreditBalance: null, implementationFeeCents: null, allowances: [] }, CTX);
      ok('…and never again, so a later change stays', (await applyPlanFigures(prisma, figs, MARKER)).length === 0
        && (await prisma.deskPlan.findUnique({ where: { id: fresh.plan.id } }))?.managedAccounts === null);
      ok('the seed enters them', /applyPlanFigures\(prisma\)/.test(readFileSync('script/seed-desk.ts', 'utf8')));
    }

    section('Screen, navigation and routes');
    {
      ok('Plans in Desk setup for the COO and the Director of Agency Operations', navFor('ADMIN', navAccess(sCoo)).some((i) => i.href === '/super-admin/desk/plans')
        && navFor('ADMIN', navAccess(sDao)).some((i) => i.href === '/super-admin/desk/plans'));
      ok('…not for the Director of Virtual Operations or a VA', !navFor('ADMIN', navAccess(sDvo)).some((i) => i.href === '/super-admin/desk/plans')
        && !navFor('ADMIN', navAccess(sVa)).some((i) => i.href === '/super-admin/desk/plans'));
      const screen = readFileSync('app/components/desk/admin/PlanManager.tsx', 'utf8');
      ok('the screen takes only types from the server code', /import type \{ getPlans, PlanView \} from '@\/lib\/desk\/plan-admin'/.test(screen)
        && !/from '@\/lib\/(prisma|desk\/(access|plan-admin|agency-setup|audit))'(?<!import type[^\n]*)/.test(screen.replace(/import type[^\n]*\n/g, '')));
      ok('money and numbers read from the form', toCents('1,500') === 150_000 && toCents('$1500.5') === 150_050 && toCents('') === null && Number.isNaN(toCents('1.234'))
        && toWhole('30') === 30 && Number.isNaN(toWhole('3.5')) && dollars(150_000) === '$1,500' && dollars(150_050) === '$1,500.50' && dollars(null) === '—');
      ok('every allowance service but remarketing', PLAN_CATEGORIES.join() === 'COI,ENDORSEMENT,RENEWAL,NEW_BUSINESS,SERVICE');

      const req = (url: string, token: string | null, method: string, body?: unknown) => new NextRequest(`http://localhost${url}`, {
        method, headers: { ...(token ? { cookie: `session_token=${token}` } : {}), 'content-type': 'application/json' }, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
      });
      const params = (id: string) => ({ params: Promise.resolve({ id }) });
      const [tCoo, tDao, tDvo] = await Promise.all([createSession(coo.id), createSession(dao.id), createSession(dvo.id)]);
      const g = await listRoute(req('/api/desk/admin/plans', tCoo, 'GET'));
      ok('list: 200 for the COO, 403 for the Director of Virtual Operations, 401 signed out', g.status === 200 && mine((await g.json()) as Json as { plans: Json[] }).length === 3
        && (await listRoute(req('/api/desk/admin/plans', tDvo, 'GET'))).status === 403 && (await listRoute(req('/api/desk/admin/plans', null, 'GET'))).status === 401);
      const c = await createRoute(req('/api/desk/admin/plans', tCoo, 'POST', { code: `${CODE}_ROUTE`, name: `${TAG} route`, monthlyPriceCents: 9_900 }));
      const cj = (await c.json()) as Json;
      ok('create: 201 for the COO, 403 for the Director of Agency Operations, 400 for no body', c.status === 201 && cj.plan.code === `${CODE}_ROUTE`
        && (await createRoute(req('/api/desk/admin/plans', tDao, 'POST', { code: `${CODE}_R2`, name: 'x', monthlyPriceCents: 1 }))).status === 403
        && (await createRoute(req('/api/desk/admin/plans', tCoo, 'POST', 'not json'))).status === 400);
      const u = await updateRoute(req(`/api/desk/admin/plans/${cj.plan.id}`, tCoo, 'PATCH', { version: cj.plan.version, monthlyCredits: 2 }), params(cj.plan.id));
      ok('change: 200, then 409 for the same stale page', u.status === 200 && ((await u.json()) as Json).plan.monthlyCredits === 2
        && (await updateRoute(req(`/api/desk/admin/plans/${cj.plan.id}`, tCoo, 'PATCH', { version: cj.plan.version, monthlyCredits: 1 }), params(cj.plan.id))).status === 409);
    }
  } catch (err) {
    console.error(err);
    fail++;
  } finally {
    await wipe();
    const left = await prisma.user.count({ where: { email: { startsWith: TAG } } })
      + await prisma.agency.count({ where: { id: { in: cleanup.agencyIds } } })
      + await prisma.task.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.deskPlan.count({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm54test' } }] } })
      + await prisma.agencyDeskPlan.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.deskJobRun.count({ where: { id: MARKER } })
      + await prisma.deskPosition.count({ where: { code: { startsWith: TAG } } })
      + await prisma.deskAuditLog.count({ where: { OR: [{ actorId: { in: cleanup.userIds } }, { agencyId: { in: cleanup.agencyIds } }] } });
    ok('temporary records removed, audit entries included', left === 0, left);
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();
