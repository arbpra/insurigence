/**
 * Module 55: the overage price list, and the charge recorded on overage work.
 *
 * Checked on temporary records in the live database. The price list is
 * shared, so the temporary price lines use only request types no real line
 * prices (the real lines are read, never changed), and the work they price
 * belongs to a temporary agency on a temporary plan:
 *  - pricing: standard / complex, small commercial / middle-market, a plan's
 *    own prices, rush, units, "from" prices, Complex / Custom, no price;
 *  - the client's prices as entered;
 *  - who sees and changes prices, refusals logged, the audit log without amounts;
 *  - creating and changing a line: every field checked, one line per type;
 *  - charges at completion: priced, kept when prices change, cleared when
 *    reopened, never on non-billable work, late classification priced with
 *    the classification recorded at completion;
 *  - rush set in the review; who sees the charge and its amount;
 *  - the client's prices entered once; the screen and the routes; nothing left behind.
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { NextRequest } from 'next/server';
import type { DeskAgencyReach, DeskDepartment, Task, TaskType, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createSession } from '../lib/auth';
import { DeskAccessError, resolveDeskScope, type DeskScope } from '../lib/desk/access';
import { classifyPendingBilling } from '../lib/desk/billing-capture';
import { CLIENT_PRICES } from '../lib/desk/defaults';
import { DEFAULT_POSITIONS } from '../lib/desk/permission-catalogue';
import { applyClientPrices, createPrice, getPrices, updatePrice } from '../lib/desk/price-admin';
import { priceCharge, type PriceLine } from '../lib/desk/pricing';
import { getTaskDetail } from '../lib/desk/task-api';
import { reviewBody } from '../lib/desk/task-workspace';
import { agencyTaskView, assignTask, changeTaskStatus, createTask, createSubtask, reviewTask } from '../lib/desk/tasks';
import { getAgencyUsage } from '../lib/desk/usage';
import { GET as listRoute, POST as createRoute } from '../app/api/desk/admin/prices/route';
import { PATCH as updateRoute } from '../app/api/desk/admin/prices/[id]/route';

process.env.DESK_EMAIL_NOTIFICATIONS = 'off';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail: unknown = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== '' ? `  ${JSON.stringify(detail)}` : ''}`);
};
const section = (s: string) => console.log(`\n${s}`);

const TAG = `m55test${Date.now()}`;
const CODE = `M55T${TAG.slice(7)}`; // codes are capitals
const MARKER = `prices:${TAG}`;
const CTX = { ip: '203.0.113.55', userAgent: 'verify-desk-prices' };
const cleanup = { agencyIds: [] as string[], userIds: [] as string[] };
/** General-service types the client's list doesn't price: the temporary lines use these. */
const SPARE: TaskType[] = ['ACORD', 'AMS_ENTRY', 'POLICY_UPDATE', 'DOCUMENT_UPLOAD', 'OTHER'];

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  const userId = { in: cleanup.userIds };
  const positions = (await prisma.deskPosition.findMany({ where: { code: { startsWith: TAG } }, select: { id: true } })).map((p) => p.id);
  // By name too: a line or plan whose code slipped past the code check is still this suite's.
  const prices = (await prisma.deskPrice.findMany({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm55test' } }] }, select: { id: true } })).map((p) => p.id);
  const plans = (await prisma.deskPlan.findMany({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm55test' } }] }, select: { id: true } })).map((p) => p.id);
  await prisma.deskPlanPrice.deleteMany({ where: { OR: [{ priceId: { in: prices } }, { planId: { in: plans } }] } });
  await prisma.deskPrice.deleteMany({ where: { id: { in: prices } } });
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
  await prisma.deskJobRun.deleteMany({ where: { id: MARKER } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskPositionHolder.deleteMany({ where: { OR: [{ userId }, { positionId: { in: positions } }] } });
  await prisma.deskPosition.deleteMany({ where: { id: { in: positions } } });
  await prisma.deskNotification.deleteMany({ where: { OR: [{ agencyId }, { recipientId: userId }] } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: userId }, { entityId: { in: [...prices, ...plans] } }] } });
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
    section('Pricing');
    {
      const line = (over: Partial<PriceLine> = {}): PriceLine => ({
        id: 'L', taskTypes: ['COI'], basis: 'COMPLEXITY', lowCents: 700, highCents: 1_500, lowIsFrom: false, highIsFrom: false, rushPercent: 50, isActive: true, planPrices: [], ...over,
      });
      const work = (over: Partial<Parameters<typeof priceCharge>[1]> = {}) => ({ type: 'COI' as TaskType, complexity: 'STANDARD' as const, rush: false, billableUnits: 1, ...over });
      const c = (lines: PriceLine[], w = work(), cls: Parameters<typeof priceCharge>[2] = null, plan: string | null = null) => priceCharge(lines, w, cls, plan);
      ok('standard and complex', c([line()]).cents === 700 && c([line()], work({ complexity: 'COMPLEX' })).cents === 1_500 && c([line()]).pricing === 'LISTED');
      const byClass = line({ basis: 'CLASSIFICATION', lowCents: 7_500, highCents: 17_500, highIsFrom: true });
      ok('small commercial and middle-market ("from": the least it costs)', c([byClass], work(), 'SMALL_COMMERCIAL').cents === 7_500 && c([byClass], work(), 'SMALL_COMMERCIAL').pricing === 'LISTED'
        && c([byClass], work(), 'MIDDLE_MARKET').cents === 17_500 && c([byClass], work(), 'MIDDLE_MARKET').pricing === 'MINIMUM');
      ok('…complexity doesn\'t matter there, and no classification means no price', c([byClass], work({ complexity: 'COMPLEX' }), 'SMALL_COMMERCIAL').cents === 7_500
        && c([byClass]).pricing === 'UNPRICED' && c([byClass]).reason === 'NO_CLASSIFICATION');
      ok('Complex / Custom is priced individually, on either basis', c([line()], work(), 'COMPLEX_CUSTOM').pricing === 'CUSTOM' && c([byClass], work(), 'COMPLEX_CUSTOM').cents === null);
      ok('no line for the type, or only one not in use: no price', c([line({ taskTypes: ['ENDORSEMENT'] })]).reason === 'NO_PRICE_LINE' && c([line({ isActive: false })]).pricing === 'UNPRICED');
      ok('a line with no amount for that tier: no price', c([line({ highCents: null })], work({ complexity: 'COMPLEX' })).reason === 'NO_AMOUNT');
      const complete = line({ planPrices: [{ planId: 'P', lowCents: 600, highCents: null }] });
      ok('a plan\'s own price, the line\'s where the plan has none', c([complete], work(), null, 'P').cents === 600 && c([complete], work({ complexity: 'COMPLEX' }), null, 'P').cents === 1_500
        && c([complete], work(), null, 'OTHER').cents === 700);
      ok('rush adds the surcharge to each unit; units multiply', c([line()], work({ rush: true })).unitCents === 1_050 && c([line()], work({ rush: true, billableUnits: 3 })).cents === 3_150);
      ok('…rounded to the cent', c([line({ lowCents: 333 })], work({ rush: true })).unitCents === 500 && c([line({ rushPercent: 0 })], work({ rush: true })).cents === 700);
    }

    section('The client\'s prices');
    {
      const by = Object.fromEntries(CLIENT_PRICES.map((p) => [p.code, p]));
      const s = (code: string) => { const p = by[code]; return [p.basis, p.taskTypes.join('+'), p.lowCents, p.highCents, p.highIsFrom ? 'from' : '', (p.plans ?? []).map((x) => `${x.code}:${x.lowCents}/${x.highCents}`).join()].join(' '); };
      ok('COI $7 standard / $15 complex', s('COI') === 'COMPLEXITY COI 700 1500  ');
      ok('endorsement $15 / $30', s('ENDORSEMENT') === 'COMPLEXITY ENDORSEMENT 1500 3000  ');
      ok('renewal $75 small commercial / from $175 middle-market', s('RENEWAL') === 'CLASSIFICATION RENEWAL 7500 17500 from ');
      ok('remarketing $175 / $450, on Complete $150 / $400', s('REMARKETING') === 'CLASSIFICATION REMARKETING 17500 45000  COMPLETE:15000/40000');
      ok('new-business submission $100 / $250; full quote management $250 / $600', s('NEW_BUSINESS_SUBMISSION') === 'CLASSIFICATION NEW_BUSINESS+SUBMISSION 10000 25000  '
        && s('QUOTE_MANAGEMENT') === 'CLASSIFICATION PROPOSAL_PREP 25000 60000  ');
      const types = CLIENT_PRICES.flatMap((p) => p.taskTypes);
      ok('no type twice, QA reviews never, and the temporary lines\' types left free', new Set(types).size === types.length && !types.includes('QA_REVIEW') && SPARE.every((t) => !types.includes(t)));
    }

    // ── Fixture ──
    const realTypes = new Set((await prisma.deskPrice.findMany({ where: { isActive: true }, select: { taskTypes: true } })).flatMap((p) => p.taskTypes));
    const free = SPARE.filter((t) => !realTypes.has(t));
    if (free.length < 4) throw new Error(`Needs 4 general-service types no real price line uses; free: ${free.join()}`);
    const [T1, T2, T3, T4] = free;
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
    const mine = (list: { prices: Json[] }) => list.prices.filter((p) => p.code.startsWith(CODE));

    section('Who sees prices and who changes them');
    {
      const cooView = await getPrices(prisma, sCoo);
      ok('the COO and the Super Admin may change them', cooView.canEdit && (await getPrices(prisma, sSa)).canEdit);
      ok('the Director of Agency Operations and the Senior AM see them, read-only', !(await getPrices(prisma, sDao)).canEdit && !(await getPrices(prisma, sSam)).canEdit);
      ok('the Director of Virtual Operations, the AM, a VA and the agency see none', await status(() => getPrices(prisma, sDvo)) === 403
        && await status(() => getPrices(prisma, sAm)) === 403 && await status(() => getPrices(prisma, sVa)) === 403 && await status(() => getPrices(prisma, sOwner)) === 403);
      ok('without prices, managing plans isn\'t enough to see them; without plans, read-only', await status(() => getPrices(prisma, without(sCoo, 'billing.prices'))) === 403
        && !(await getPrices(prisma, without(sCoo, 'plans.manage'))).canEdit);
      ok('the plans are offered for a plan\'s own prices', cooView.plans.some((p) => p.code === 'COMPLETE'));
      const d0 = await denied(dao);
      ok('the Director of Agency Operations can\'t create one, refused and logged',
        await status(() => createPrice(prisma, sDao, { code: `${CODE}_X`, name: 'x', taskTypes: [T3], basis: 'COMPLEXITY' }, CTX)) === 403 && (await denied(dao)) === d0 + 1
        && (await prisma.deskPrice.count({ where: { code: `${CODE}_X` } })) === 0);
    }

    // A temporary plan: no general-service work is included, so all of it is overage.
    const plan = await prisma.deskPlan.create({ data: { code: `${CODE}_PLAN`, name: `${TAG} plan`, monthlyPriceCents: 100n, allowances: { create: [{ category: 'SERVICE', monthlyUnits: 0 }] } } });
    await prisma.agencyDeskPlan.create({ data: { agencyId: A.id, planId: plan.id, startsOn: new Date() } });
    let L1: Json, L2: Json;

    section('Creating a price');
    {
      const make = (body: Json) => status(() => createPrice(prisma, sCoo, { code: `${CODE}_B`, name: `${TAG} b`, taskTypes: [T3], basis: 'COMPLEXITY', ...body }, CTX));
      ok('the code: capitals, digits and underscores', await make({ code: 'x' }) === 400 && await make({ code: '9AB' }) === 400 && await make({ code: 'A B' }) === 400);
      ok('a name, the request types and the basis are required', await make({ name: undefined }) === 400 && await make({ name: '  ' }) === 400
        && await make({ taskTypes: undefined }) === 400 && await make({ taskTypes: [] }) === 400 && await make({ basis: undefined }) === 400 && await make({ basis: 'SIZE' }) === 400);
      ok('QA reviews are never charged', (await message(() => createPrice(prisma, sCoo, { code: `${CODE}_B`, name: 'b', taskTypes: ['QA_REVIEW'], basis: 'COMPLEXITY' }, CTX))).includes('never charged'));
      ok('an unknown type, or one twice, refused', await make({ taskTypes: ['NOPE'] }) === 400 && await make({ taskTypes: [T3, T3] }) === 400);
      ok('amounts: whole cents up to $100,000', await make({ lowCents: -1 }) === 400 && await make({ lowCents: 1.5 }) === 400 && await make({ highCents: 10_000_001 }) === 400 && await make({ lowCents: '700' }) === 400);
      ok('rush: a whole percentage up to 500; "from" true or false', await make({ rushPercent: 501 }) === 400 && await make({ rushPercent: 12.5 }) === 400 && await make({ highIsFrom: 'yes' }) === 400);
      ok('a plan\'s own prices: a known plan, once', await make({ planPrices: [{ planId: '0123456789abcdef01234567', lowCents: 1 }] }) === 400
        && (await message(() => createPrice(prisma, sCoo, { code: `${CODE}_B`, name: 'b', taskTypes: [T3], basis: 'COMPLEXITY',
          planPrices: [{ planId: plan.id, lowCents: 1 }, { planId: plan.id, lowCents: 2 }] }, CTX))).includes('only one set')
        && await make({ planPrices: 'x' }) === 400);
      ok('nothing created by the refusals', (await prisma.deskPrice.count({ where: { code: `${CODE}_B` } })) === 0);

      const a0 = await prisma.deskAuditLog.count({ where: { action: 'price.created', actorId: coo.id } });
      L1 = (await createPrice(prisma, sCoo, { code: ` ${CODE.toLowerCase()}_one `, name: `${TAG}  One `, taskTypes: [T1], basis: 'COMPLEXITY', lowCents: 700, highCents: 1_500,
        planPrices: [{ planId: plan.id, lowCents: 600, highCents: null }, { planId: (await prisma.deskPlan.findFirstOrThrow({ where: { code: 'CORE' } })).id, lowCents: null, highCents: null }] }, CTX)).price;
      ok('created: code in capitals, name tidied, rush 50 % by default, a plan\'s own price', L1.code === `${CODE}_ONE` && L1.name === `${TAG} One` && L1.rushPercent === 50
        && L1.planPrices.length === 1 && L1.planPrices[0].planId === plan.id && L1.planPrices[0].lowCents === 600 && L1.planPrices[0].highCents === null && L1.isActive);
      const audit = await prisma.deskAuditLog.findFirst({ where: { action: 'price.created', entityId: L1.id } });
      ok('audited, without amounts', (await prisma.deskAuditLog.count({ where: { action: 'price.created', actorId: coo.id } })) === a0 + 1
        && !/700|1500|600/.test(JSON.stringify({ ...(audit?.metadata as Json), code: undefined })) && (audit?.metadata as Json)?.code === `${CODE}_ONE`);
      L2 = (await createPrice(prisma, sCoo, { code: `${CODE}_TWO`, name: `${TAG} Two`, taskTypes: [T2], basis: 'CLASSIFICATION', lowCents: 7_500, highCents: 17_500, highIsFrom: true }, CTX)).price;
      ok('a duplicate code: 409', await status(() => createPrice(prisma, sCoo, { code: `${CODE}_TWO`, name: 'x', taskTypes: [T3], basis: 'COMPLEXITY' }, CTX)) === 409);
      ok('a type already priced by a line in use: 409, naming it', (await message(() => createPrice(prisma, sCoo, { code: `${CODE}_DUP`, name: `${TAG} dup`, taskTypes: [T3, T1], basis: 'COMPLEXITY' }, CTX))).includes(`${TAG} One`));
      const off = (await createPrice(prisma, sCoo, { code: `${CODE}_OFF`, name: `${TAG} off`, taskTypes: [T1], basis: 'COMPLEXITY', lowCents: 1, isActive: false }, CTX)).price;
      ok('…but a line not in use may list it', !off.isActive && (await getPrices(prisma, sCoo)).prices.filter((p) => p.code.startsWith(CODE)).length === 3);
      ok('…and can\'t be switched on while the other prices it', await status(() => updatePrice(prisma, sCoo, off.id, { isActive: true }, CTX)) === 409);
      // A line not in use doesn't hold its types, so a line in use may still price them.
      await createPrice(prisma, sCoo, { code: `${CODE}_OFF2`, name: `${TAG} off2`, taskTypes: [T4], basis: 'COMPLEXITY', isActive: false }, CTX);
      ok('…nor stops a line in use from pricing its types', await status(() => createPrice(prisma, sCoo, { code: `${CODE}_ON2`, name: `${TAG} on2`, taskTypes: [T4], basis: 'COMPLEXITY' }, CTX)) === 200);
      await prisma.deskPrice.deleteMany({ where: { code: { in: [`${CODE}_OFF2`, `${CODE}_ON2`] } } });
    }

    section('Changing a price');
    {
      const before = (await getPrices(prisma, sCoo)).prices.find((p) => p.id === L2.id)!;
      const r = await updatePrice(prisma, sCoo, L2.id, { version: before.version, rushPercent: 100, planPrices: [{ planId: plan.id, lowCents: 5_000 }] }, CTX);
      ok('only what is sent changes', r.price.rushPercent === 100 && r.price.lowCents === 7_500 && r.price.highIsFrom && r.price.planPrices[0]?.lowCents === 5_000);
      ok('…and says recorded charges keep their price', r.notices.some((n) => n.includes('keep the price')));
      const audit = await prisma.deskAuditLog.findFirst({ where: { action: 'price.changed', entityId: L2.id }, orderBy: { createdAt: 'desc' } });
      ok('audited: the fields changed, never the amounts', JSON.stringify((audit?.metadata as Json)?.changed) === JSON.stringify(['rushPercent', 'planPrices'])
        && Object.keys((audit?.metadata as Json) ?? {}).sort().join() === 'changed,code' && !/5000|100\b/.test(JSON.stringify(audit?.metadata)));
      ok('a stale page: 409', await status(() => updatePrice(prisma, sCoo, L2.id, { version: before.version, rushPercent: 50 }, CTX)) === 409);
      const n0 = await prisma.deskAuditLog.count({ where: { action: 'price.changed', entityId: L2.id } });
      const same = await updatePrice(prisma, sCoo, L2.id, { rushPercent: 100, taskTypes: [T2], planPrices: [{ planId: plan.id, lowCents: 5_000, highCents: null }] }, CTX);
      ok('the same values: nothing changed, nothing audited', same.notices[0] === 'Nothing has changed.' && (await prisma.deskAuditLog.count({ where: { action: 'price.changed', entityId: L2.id } })) === n0);
      ok('the code is fixed; an unknown price is 404', await status(() => updatePrice(prisma, sCoo, L2.id, { code: 'OTHER' }, CTX)) === 400
        && await status(() => updatePrice(prisma, sCoo, '0123456789abcdef01234567', { name: 'x' }, CTX)) === 404 && await status(() => updatePrice(prisma, sCoo, 'nope', { name: 'x' }, CTX)) === 404);
      ok('taking a type another line prices: 409', await status(() => updatePrice(prisma, sCoo, L2.id, { taskTypes: [T2, T1] }, CTX)) === 409);
      await updatePrice(prisma, sCoo, L2.id, { rushPercent: 50, planPrices: [] }, CTX);
      ok('a plan\'s own prices removed', (await prisma.deskPlanPrice.count({ where: { priceId: L2.id } })) === 0);
      const d0 = await denied(sam);
      ok('the Senior AM: refused and logged', await status(() => updatePrice(prisma, sSam, L2.id, { name: 'x' }, CTX)) === 403 && (await denied(sam)) === d0 + 1);
    }

    section('Charges at completion');
    let charged: Task;
    {
      const small = await prisma.insuredAccount.create({ data: { agencyId: A.id, name: `${TAG} Small Co`, nameKey: `${TAG} small co` } });
      const custom = await prisma.insuredAccount.create({ data: { agencyId: A.id, name: `${TAG} Custom Co`, nameKey: `${TAG} custom co` } });
      const bare = await prisma.insuredAccount.create({ data: { agencyId: A.id, name: `${TAG} Bare Co`, nameKey: `${TAG} bare co` } });
      for (const [acct, serviceClass] of [[small, 'SMALL_COMMERCIAL'], [custom, 'COMPLEX_CUSTOM']] as const) {
        await prisma.accountClassification.create({ data: { agencyId: A.id, insuredId: acct.id, serviceClass, setById: am.id, setAt: new Date() } });
      }
      const working = async (type: TaskType, over: { complexity?: string; insuredId?: string } = {}) => {
        const t = await createTask(prisma, sAm, { agencyId: A.id, type, title: `${TAG} ${type}`, ...over });
        await assignTask(prisma, sAm, t.id, am.id);
        return changeTaskStatus(prisma, sAm, t.id, 'IN_PROGRESS');
      };
      const complete = (t: Task) => changeTaskStatus(prisma, sAm, t.id, 'COMPLETED');
      const fields = (t: Task) => [t.billingClass, t.chargePricing, t.chargeUnitCents, t.chargeCents, t.billedServiceClass].join(' ');

      const std = await complete(await working(T1));
      ok('standard overage on the plan\'s own price ($6, not $7)', fields(std) === `OVERAGE LISTED 600 600 ` && std.chargePriceId === L1.id);
      let cx = await working(T1, { complexity: 'COMPLEX', insuredId: bare.id });
      cx = await reviewTask(prisma, sAm, cx.id, { rush: true, billableUnits: 2, reason: 'The agency asked for it today.' }, CTX);
      charged = await complete(cx);
      ok('complex, rush, 2 units: 2 × ($15 + 50 %) = $45', fields(charged) === `OVERAGE LISTED 2250 4500 `);
      const sm = await complete(await working(T2, { insuredId: small.id }));
      ok('by classification: small commercial $75, the classification recorded', fields(sm) === 'OVERAGE LISTED 7500 7500 SMALL_COMMERCIAL');
      let own = await working(T2, { insuredId: small.id });
      await prisma.task.update({ where: { id: own.id }, data: { serviceClass: 'MIDDLE_MARKET' } });
      own = await complete(own);
      ok('the request\'s own classification wins: from $175, to be reviewed', fields(own) === 'OVERAGE MINIMUM 17500 17500 MIDDLE_MARKET');
      const none = await complete(await working(T2, { insuredId: bare.id }));
      ok('no classification: recorded without a price', fields(none) === 'OVERAGE UNPRICED   ' && none.chargePriceId === L2.id);
      const cust = await complete(await working(T1, { insuredId: custom.id }));
      ok('Complex / Custom: priced individually, no amount', fields(cust) === 'OVERAGE CUSTOM   COMPLEX_CUSTOM');
      const unl = await complete(await working(T3));
      ok('a type with no price line: overage without a price', fields(unl) === 'OVERAGE UNPRICED   ' && unl.chargePriceId === null);

      let nb = await working(T1, { insuredId: small.id });
      nb = await reviewTask(prisma, sAm, nb.id, { nonBillable: true, reason: 'Correcting our own mistake on an earlier request.' }, CTX);
      nb = await complete(nb);
      ok('work marked non-billable (a correction of our own work) is never charged', fields(nb) === 'NON_BILLABLE    SMALL_COMMERCIAL' && nb.chargePriceId === null);
      const parent = await working(T1);
      const sub = await createSubtask(prisma, sAm, parent.id, { type: T1, title: `${TAG} sub` });
      await assignTask(prisma, sAm, sub.id, am.id);
      await changeTaskStatus(prisma, sAm, sub.id, 'IN_PROGRESS');
      const subDone = await changeTaskStatus(prisma, sAm, sub.id, 'COMPLETED');
      ok('a subtask is never charged', subDone.billingClass === 'NON_BILLABLE' && subDone.chargeCents === null && subDone.chargePricing === null);
      const parentDone = await complete(parent);
      ok('…and its request is charged once', parentDone.chargeCents === 600);

      const event = await prisma.taskEvent.findFirst({ where: { taskId: charged.id, kind: 'STATUS_CHANGED', toStatus: 'COMPLETED' } });
      const audit = (await prisma.deskAuditLog.findMany({ where: { action: 'task.status_changed', entityId: charged.id } })).find((a) => (a.metadata as Json)?.to === 'COMPLETED');
      ok('the history and audit log say how it was priced, never the amount', (event?.metadata as Json)?.billing?.pricing === 'LISTED' && (audit?.metadata as Json)?.billing?.pricing === 'LISTED'
        && !/2250|4500/.test(JSON.stringify([event?.metadata, audit?.metadata])));

      await updatePrice(prisma, sCoo, L1.id, { highCents: 2_000 }, CTX);
      ok('a price change leaves a recorded charge alone', (await prisma.task.findUniqueOrThrow({ where: { id: charged.id } })).chargeCents === 4_500);
      const reopened = await changeTaskStatus(prisma, sAm, charged.id, 'IN_PROGRESS', { reason: 'The agency sent a correction.' });
      ok('reopened: the charge and classification cleared', fields(reopened) === '    ' && reopened.chargePriceId === null && reopened.rush);
      charged = await complete(reopened);
      ok('completed again: charged once, at the price now', fields(charged) === 'OVERAGE LISTED 3000 6000 ');

      // Completed before the agency had an allowance, with the classification recorded then.
      const late = await prisma.task.create({ data: {
        reference: 970_000_000 + (Date.now() % 9_000_000), agencyId: A.id, type: T2, title: `${TAG} late`, amId: am.id, createdById: am.id, restrictedToUserIds: [],
        insuredId: small.id, status: 'COMPLETED', completedAt: new Date(), billingPeriod: charged.billingPeriod, serviceCategory: 'SERVICE', billableUnits: 1, billedServiceClass: 'MIDDLE_MARKET',
      } });
      await classifyPendingBilling(prisma, { agencyId: A.id });
      const lateDone = await prisma.task.findUniqueOrThrow({ where: { id: late.id } });
      ok('classified later: priced with the classification recorded at completion', fields(lateDone) === 'OVERAGE MINIMUM 17500 17500 MIDDLE_MARKET');
      const lateAudit = await prisma.deskAuditLog.findFirst({ where: { action: 'task.billing_classified', entityId: late.id } });
      ok('…audited with its pricing, without the amount', (lateAudit?.metadata as Json)?.pricing === 'MINIMUM' && !/17500/.test(JSON.stringify(lateAudit?.metadata)));
    }

    section('Rush');
    {
      const t = await createTask(prisma, sAm, { agencyId: A.id, type: T3, title: `${TAG} rush` });
      ok('a reason is required', await status(() => reviewTask(prisma, sAm, t.id, { rush: true }, CTX)) === 400);
      ok('true or false only', await status(() => reviewTask(prisma, sAm, t.id, { rush: 'yes', reason: 'x' }, CTX)) === 400);
      ok('needs "Reclassify and review billing"', await status(() => reviewTask(prisma, without(sAm, 'requests.classify'), t.id, { rush: true, reason: 'x' }, CTX)) === 403
        && await status(() => reviewTask(prisma, without(sAm, 'requests.classify'), t.id, { rush: true, serviceClass: 'SMALL_COMMERCIAL', reason: 'x' }, CTX)) === 403);
      const r = await reviewTask(prisma, sAm, t.id, { rush: true, reason: 'Asked by phone.' }, CTX);
      const ev = await prisma.taskEvent.findFirst({ where: { taskId: t.id, kind: 'RECLASSIFIED' } });
      ok('set, in the internal history with its reason', r.rush && ev?.body === 'Asked by phone.' && JSON.stringify((ev?.metadata as Json)?.to) === '{"rush":true}');
      ok('the agency sees that it is handled as rush', agencyTaskView(r).rush === true);
      const sub = await createSubtask(prisma, sAm, t.id, { type: T3, title: `${TAG} rush sub` });
      ok('not on a subtask', await status(() => reviewTask(prisma, sAm, sub.id, { rush: true, reason: 'x' }, CTX)) === 400);
      ok('the form sends rush only when it changes', JSON.stringify(reviewBody({ complexity: 'STANDARD', priority: 'NORMAL', billing: { units: 1, nonBillable: false, rush: false } },
        { complexity: 'STANDARD', priority: 'NORMAL', billableUnits: '1', nonBillable: false, rush: true, reason: 'r' })) === '{"body":{"rush":true,"reason":"r"}}'
        && 'problem' in reviewBody({ complexity: 'STANDARD', priority: 'NORMAL', billing: { units: 1, nonBillable: false, rush: true } },
          { complexity: 'STANDARD', priority: 'NORMAL', billableUnits: '1', nonBillable: false, rush: true, reason: 'r' }));
    }

    section('Who sees the charge');
    {
      const amView = (await getTaskDetail(prisma, sAm, charged.id)) as Json;
      ok('the AM: how it was priced and rush, not the amount', amView.billing?.charge?.pricing === 'LISTED' && amView.billing.rush === true && !('cents' in amView.billing.charge));
      const daoView = (await getTaskDetail(prisma, sDao, charged.id)) as Json;
      ok('the Director of Agency Operations (prices): the amount', daoView.billing?.charge?.cents === 6_000 && daoView.billing.charge.unitCents === 3_000);
      const agencyView = (await getTaskDetail(prisma, sOwner, charged.id)) as Json;
      ok('the agency: rush, no billing and no charge', agencyView.rush === true && !('billing' in agencyView) && !/chargeCents|chargePricing|6000/.test(JSON.stringify(agencyView)));
      const usage = await getAgencyUsage(prisma, sDao, A.id, { period: charged.billingPeriod });
      const row = usage.tasks.find((t) => t.id === charged.id);
      const expected = 600 + 6_000 + 7_500 + 17_500 + 600 + 17_500;
      ok('usage: each overage\'s charge, and the month\'s total', row?.charge?.cents === 6_000 && row.rush && usage.charges.cents === expected, usage.charges);
      ok('…with those still to be priced counted (custom, or no price)', usage.charges.toPrice === 3, usage.charges);
      const hidden = await getAgencyUsage(prisma, without(sDao, 'billing.prices'), A.id, { period: charged.billingPeriod });
      ok('…amounts hidden without prices', !hidden.showsPrices && hidden.charges.cents === null && hidden.tasks.every((t) => !t.charge || t.charge.cents === null));
    }

    section('The client\'s prices entered once');
    {
      // Never against the shared list: a fault here would enter the client's prices into it.
      const runs = new Map<string, Json>();
      const made: Json[] = [];
      const own: Json[] = [];
      const fake: Json = {
        deskJobRun: { findUnique: async ({ where }: Json) => runs.get(where.id) ?? null, create: async ({ data }: Json) => { runs.set(data.id, data); return data; } },
        deskPrice: { count: async () => made.length, create: async ({ data }: Json) => { const r = { ...data, id: `p${made.length}` }; made.push(r); return r; } },
        deskPlan: { findMany: async () => [{ id: 'plan-complete', code: 'COMPLETE' }] },
        deskPlanPrice: { createMany: async ({ data }: Json) => { own.push(...data); return { count: data.length }; } },
      };
      fake.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(fake);
      made.push({ id: 'existing', code: 'EXISTING' });
      ok('not while the list has lines: recorded, nothing added', (await applyClientPrices(fake as never, CLIENT_PRICES, 'w')).length === 0
        && runs.has('w') && made.length === 1 && !own.length);
      made.length = 0;
      const entered = await applyClientPrices(fake as never, CLIENT_PRICES, 'm');
      ok('into an empty list: all six, in order, rush 50 %', entered.join() === 'COI,ENDORSEMENT,RENEWAL,REMARKETING,NEW_BUSINESS_SUBMISSION,QUOTE_MANAGEMENT'
        && made.every((p, i) => p.sortOrder === i + 1 && p.rushPercent === 50) && made[2].highIsFrom === true);
      ok('…with Complete\'s remarketing prices', own.length === 1 && own[0].planId === 'plan-complete' && own[0].priceId === 'p3' && own[0].lowCents === 15_000 && own[0].highCents === 40_000);
      ok('…recorded, and never again', (runs.get('m')?.result as Json)?.prices?.length === 6 && (await applyClientPrices(fake as never, CLIENT_PRICES, 'm')).length === 0 && made.length === 6);
      made.length = 0;
      ok('…even once the list is empty again', (await applyClientPrices(fake as never, CLIENT_PRICES, 'm')).length === 0 && made.length === 0);
      ok('the seed enters them', /applyClientPrices\(prisma\)/.test(readFileSync('script/seed-desk.ts', 'utf8')));
    }

    section('Screen and routes');
    {
      const screen = readFileSync('app/components/desk/admin/PriceManager.tsx', 'utf8');
      ok('the screen takes only types from the server code', /import type \{ getPrices, PriceView \} from '@\/lib\/desk\/price-admin'/.test(screen)
        && !/from '@\/lib\/(prisma|desk\/(access|price-admin|plan-admin|agency-setup|audit|charges|tasks))'/.test(screen.replace(/import type[^\n]*\n/g, '')));
      ok('on the Plans page, below the plans', /<PlanManager \/>[\s\S]*<PriceManager \/>/.test(readFileSync('app/(main)/super-admin/desk/plans/page.tsx', 'utf8')));
      const workspace = readFileSync('app/components/desk/workspace/TaskWorkspace.tsx', 'utf8');
      ok('the request page shows the charge and offers rush', workspace.includes('desk-task-charge') && workspace.includes('desk-task-review-rush'));

      const req = (url: string, token: string | null, method: string, body?: unknown) => new NextRequest(`http://localhost${url}`, {
        method, headers: { ...(token ? { cookie: `session_token=${token}` } : {}), 'content-type': 'application/json' }, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
      });
      const params = (id: string) => ({ params: Promise.resolve({ id }) });
      const [tCoo, tDao, tAm] = await Promise.all([createSession(coo.id), createSession(dao.id), createSession(am.id)]);
      const g = await listRoute(req('/api/desk/admin/prices', tCoo, 'GET'));
      ok('list: 200 for the COO, 403 for the AM, 401 signed out', g.status === 200 && mine((await g.json()) as { prices: Json[] }).length === 3
        && (await listRoute(req('/api/desk/admin/prices', tAm, 'GET'))).status === 403 && (await listRoute(req('/api/desk/admin/prices', null, 'GET'))).status === 401);
      const c = await createRoute(req('/api/desk/admin/prices', tCoo, 'POST', { code: `${CODE}_ROUTE`, name: `${TAG} route`, taskTypes: [T3], basis: 'COMPLEXITY', lowCents: 100 }));
      const cj = (await c.json()) as Json;
      ok('create: 201 for the COO, 403 for the Director of Agency Operations, 400 for no body', c.status === 201 && cj.price.code === `${CODE}_ROUTE` && mine(cj.list).length === 4
        && (await createRoute(req('/api/desk/admin/prices', tDao, 'POST', { code: `${CODE}_R2`, name: 'x', taskTypes: [T3], basis: 'COMPLEXITY' }))).status === 403
        && (await createRoute(req('/api/desk/admin/prices', tCoo, 'POST', 'not json'))).status === 400);
      const u = await updateRoute(req(`/api/desk/admin/prices/${cj.price.id}`, tCoo, 'PATCH', { version: cj.price.version, lowCents: 200 }), params(cj.price.id));
      ok('change: 200, then 409 for the same stale page', u.status === 200 && ((await u.json()) as Json).price.lowCents === 200
        && (await updateRoute(req(`/api/desk/admin/prices/${cj.price.id}`, tCoo, 'PATCH', { version: cj.price.version, lowCents: 300 }), params(cj.price.id))).status === 409);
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
      + await prisma.deskPrice.count({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm55test' } }] } })
      + await prisma.deskPlan.count({ where: { OR: [{ code: { startsWith: CODE } }, { name: { startsWith: 'm55test' } }] } })
      + await prisma.agencyDeskPlan.count({ where: { agencyId: { in: cleanup.agencyIds } } })
      + await prisma.deskCounter.count({ where: { id: { startsWith: `allowance:${cleanup.agencyIds[0] ?? 'none'}:` } } })
      + await prisma.deskJobRun.count({ where: { id: MARKER } })
      + await prisma.deskPosition.count({ where: { code: { startsWith: TAG } } })
      + await prisma.deskAuditLog.count({ where: { OR: [{ actorId: { in: cleanup.userIds } }, { agencyId: { in: cleanup.agencyIds } }] } });
    ok('temporary records removed, audit entries included', left === 0, left);
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();
