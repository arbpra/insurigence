/**
 * Module 34: the Account Manager's overview.
 *
 *   npx tsx script/verify-desk-am-dashboard.ts
 *
 * The counts (open, overdue, due soon, waiting on agencies, to review,
 * renewals), the lists and their order, each agency's row, upcoming renewals
 * with their renewal requests, an AM limited to their own agencies, VAs and
 * agencies refused and logged, the real route, the screens and their tabs
 * (UAT, 19 December). Against the
 * shared database, with temporary agencies, people, accounts, policies and
 * requests, all removed at the end.
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { NextRequest } from 'next/server';
import type { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createSession } from '../lib/auth';
import { DeskAccessError, resolveDeskScope } from '../lib/desk/access';
import { managerDashboard } from '../lib/desk/manager-dashboard';
import { OVERVIEW_TABS, OVERVIEW_TAB_LABELS, daysLeftLabel, lateBy, overviewHref, parseOverviewTab, parseRenewalWindow, sentAgo } from '../lib/desk/dashboard-view';
import { GET as dashboardRoute } from '../app/api/desk/dashboard/route';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail ? `  [${detail}]` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};

const TAG = `m34test${Date.now()}`;
const cleanup = { agencyIds: [] as string[], userIds: [] as string[], podIds: [] as string[] };
let ref = 995_000_000 + Math.floor(Math.random() * 1_000_000);
const read = (p: string) => readFileSync(p, 'utf8');
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  await prisma.taskEvent.deleteMany({ where: { agencyId } });
  await prisma.task.updateMany({ where: { agencyId }, data: { parentTaskId: null } });
  await prisma.task.deleteMany({ where: { agencyId } });
  await prisma.policy.deleteMany({ where: { agencyId } });
  await prisma.insuredAccount.deleteMany({ where: { agencyId } });
  await prisma.agencyPodAccess.deleteMany({ where: { OR: [{ agencyId }, { podId: { in: cleanup.podIds } }] } });
  await prisma.podMember.deleteMany({ where: { podId: { in: cleanup.podIds } } });
  await prisma.pod.deleteMany({ where: { id: { in: cleanup.podIds } } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: { in: cleanup.userIds } }] } });
  await prisma.session.deleteMany({ where: { userId: { in: cleanup.userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
}

const req = (url: string, token?: string) =>
  new NextRequest(`http://local.test${url}`, { headers: token ? { cookie: `session_token=${token}` } : {} });
const status = async (fn: () => Promise<unknown>) => {
  try { await fn(); return 200; } catch (e) { if (e instanceof DeskAccessError) return e.status; throw e; }
};

function pureLogic() {
  console.log('Wording');
  ok('renewal window from the address, 60 by default', parseRenewalWindow('30') === 30 && parseRenewalWindow('90') === 90 && parseRenewalWindow(undefined) === 60 && parseRenewalWindow('45') === 60 && parseRenewalWindow(['90', '30']) === 90);
  ok('days left', daysLeftLabel(0) === 'Expires today' && daysLeftLabel(1) === 'Expires tomorrow' && daysLeftLabel(12) === 'Expires in 12 days');
  const now = new Date('2026-11-10T12:00:00Z');
  ok('how late', lateBy('2026-11-10T11:15:00Z', now) === '45 min' && lateBy('2026-11-10T09:00:00Z', now) === '3 h' && lateBy('2026-11-07T12:00:00Z', now) === '3 days');
  ok('never "late" by a negative amount', lateBy('2026-11-10T13:00:00Z', now) === '0 min');
  ok('how long ago a request was sent', sentAgo('2026-11-10T11:59:40Z', now) === 'just now' && sentAgo('2026-11-10T11:59:00Z', now) === '1 minute ago'
    && sentAgo('2026-11-10T11:35:00Z', now) === '25 minutes ago' && sentAgo('2026-11-10T11:00:00Z', now) === '1 hour ago' && sentAgo('2026-11-10T09:00:00Z', now) === '3 hours ago'
    && sentAgo('2026-11-09T12:00:00Z', now) === '1 day ago' && sentAgo('2026-11-07T11:00:00Z', now) === '3 days ago' && sentAgo('2026-11-10T13:00:00Z', now) === 'just now');

  console.log('Tabs (UAT, 19 December)');
  ok('five tabs, in order', OVERVIEW_TABS.join() === 'new,review,overdue,agencies,renewals'
    && OVERVIEW_TABS.map((t) => OVERVIEW_TAB_LABELS[t]).join('|') === 'New requests|To review|Overdue|Your agencies|Renewals');
  ok('tab from the address, New requests by default', parseOverviewTab('overdue') === 'overdue' && parseOverviewTab('renewals') === 'renewals'
    && parseOverviewTab(undefined) === 'new' && parseOverviewTab('settings') === 'new' && parseOverviewTab('') === 'new' && parseOverviewTab(['review', 'new']) === 'review');
  ok('address keeps the tab and window, leaving out the defaults', overviewHref('new', 60) === '/desk-ops' && overviewHref('review', 60) === '/desk-ops?tab=review'
    && overviewHref('new', 30) === '/desk-ops?renewals=30' && overviewHref('renewals', 90) === '/desk-ops?tab=renewals&renewals=90');
  ok('every tab survives the trip through the address', OVERVIEW_TABS.every((t) => parseOverviewTab(new URL(overviewHref(t, 30), 'http://x').searchParams.get('tab') ?? undefined) === t));
}

(async () => {
  try {
    pureLogic();

    const mkAgency = async (n: string, deskEnabled = true) => { const a = await prisma.agency.create({ data: { name: `${TAG} ${n}`, deskEnabled } }); cleanup.agencyIds.push(a.id); return a; };
    const mkUser = async (n: string, role: UserRole, agencyId: string | null = null) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, role, agencyId, firstName: `${TAG}${n}`, passwordHash: 'x', mustChangePassword: false } });
      cleanup.userIds.push(u.id); return u;
    };
    // Named to sort last, so "busiest first" can't pass by being alphabetical.
    const A = await mkAgency('Zeta');
    const B = await mkAgency('Beta');
    const C = await mkAgency('Gamma (someone else\'s)');
    const D = await mkAgency('Delta (Desk off)', false);
    const am = await mkUser('am', 'ACCOUNT_MANAGER');
    const otherAm = await mkUser('otheram', 'ACCOUNT_MANAGER');
    const ops = await mkUser('ops', 'DESK_ADMIN');
    const va = await mkUser('va', 'DESK_VA');
    const agencyAdmin = await mkUser('admin', 'ADMIN', A.id);
    await prisma.agencyDeskAssignment.createMany({ data: [
      { agencyId: A.id, primaryAmId: am.id },
      { agencyId: B.id, primaryAmId: otherAm.id, backupAmId: am.id },
      { agencyId: C.id, primaryAmId: otherAm.id },
      { agencyId: D.id, primaryAmId: am.id },
    ] });
    const pod = await prisma.pod.create({ data: { code: TAG, name: `${TAG} Pod` } }); cleanup.podIds.push(pod.id);
    await prisma.podMember.create({ data: { podId: pod.id, userId: va.id } });
    await prisma.agencyPodAccess.createMany({ data: [A, B, C].map((a) => ({ agencyId: a.id, podId: pod.id })) });

    const [sAm, sOther, sOps, sVa, sAdmin] = await Promise.all([am, otherAm, ops, va, agencyAdmin].map((u) => resolveDeskScope(prisma, u.id)));
    const hours = (h: number) => new Date(Date.now() + h * 3_600_000);
    const mk = (agencyId: string, title: string, data: Partial<Prisma.TaskUncheckedCreateInput> = {}) =>
      prisma.task.create({ data: { reference: ref++, agencyId, type: 'COI', title: `${TAG} ${title}`, status: 'IN_PROGRESS', podId: pod.id, assigneeId: va.id, dueAt: hours(48), restrictedToUserIds: [], ...data } });

    await mk(A.id, 'normal');
    const lateA = await mk(A.id, 'late five hours', { dueAt: hours(-5) });
    await mk(A.id, 'late but waiting on carrier', { status: 'WAITING_ON_CARRIER', dueAt: hours(-10), slaPausedAt: hours(-11) });
    await mk(A.id, 'due in an hour', { dueAt: hours(1) });
    await mk(A.id, 'waiting on agency', { status: 'WAITING_ON_AGENCY', dueAt: hours(-3), slaPausedAt: hours(-4) });
    const qa = await mk(A.id, 'in QA', { status: 'QA_REVIEW', createdAt: hours(-30) });
    const escalated = await mk(A.id, 'escalated', { escalated: true, escalationReason: 'Client called twice', createdAt: hours(-2) });
    const unrouted = await mk(A.id, 'not routed', { status: 'NEW', podId: null, assigneeId: null, createdAt: hours(-50) });
    await mk(A.id, 'done but was late', { status: 'COMPLETED', completedAt: hours(-1), dueAt: hours(-20) });
    const lateB = await mk(B.id, 'late one hour', { dueAt: hours(-1) });
    await mk(C.id, 'someone else\'s, late', { dueAt: hours(-30) });
    await mk(D.id, 'Desk off, late', { dueAt: hours(-30) });

    // Policies: calendar days at midnight UTC.
    const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
    const inDays = (n: number) => new Date(today.getTime() + n * 86_400_000);
    const mkInsured = (agencyId: string, name: string, extra: object = {}) => prisma.insuredAccount.create({ data: { agencyId, name: `${TAG} ${name}`, nameKey: `${TAG} ${name}`.toLowerCase(), ...extra } });
    const acme = await mkInsured(A.id, 'Acme');
    const closedShop = await mkInsured(A.id, 'Closed Shop', { status: 'INACTIVE' });
    const bravo = await mkInsured(B.id, 'Bravo');
    const gamma = await mkInsured(C.id, 'Gamma Co');
    const pol = (agencyId: string, insuredId: string, number: string, expires: Date | null, extra: object = {}) =>
      prisma.policy.create({ data: { agencyId, insuredId, policyNumber: `${TAG}-${number}`, lineOfBusiness: 'General liability', carrierName: 'Hartwell', expirationDate: expires, ...extra } });
    const p10 = await pol(A.id, acme.id, 'P10', inDays(10));
    const p45 = await pol(A.id, acme.id, 'P45', inDays(45));
    await pol(A.id, acme.id, 'P60', inDays(60)); // the window's last day
    await pol(B.id, bravo.id, 'P75', inDays(75));
    await pol(A.id, acme.id, 'P0', inDays(0));
    await pol(A.id, acme.id, 'EXPIRED-YESTERDAY', inDays(-1));
    await pol(A.id, acme.id, 'CANCELLED', inDays(5), { status: 'CANCELLED' });
    await pol(A.id, closedShop.id, 'INACTIVE-ACCOUNT', inDays(5));
    await pol(A.id, acme.id, 'NO-DATE', null);
    await pol(C.id, gamma.id, 'OTHERS', inDays(5));
    const renewal10 = await mk(A.id, 'renew P10', { type: 'RENEWAL', policyId: p10.id, insuredId: acme.id, createdAt: hours(-200) });
    await mk(A.id, 'renew P45, cancelled', { type: 'RENEWAL', policyId: p45.id, insuredId: acme.id, status: 'CANCELLED', cancelledAt: hours(-1), createdAt: hours(-200) });

    console.log('An Account Manager\'s counts');
    const d = await managerDashboard(prisma, sAm);
    const c = d.counts;
    // A: normal, late, waiting-carrier, due soon, waiting-agency, QA, escalated, unrouted, renew P10 = 9; B: late = 1.
    ok('open requests: their agencies only, open only', c.open === 10, String(c.open));
    ok('overdue: late and not waiting', c.overdue === 2, String(c.overdue));
    ok('due soon: within four hours', c.dueSoon === 1, String(c.dueSoon));
    ok('waiting on agencies', c.waitingOnAgency === 1);
    ok('to review: QA, escalated, not routed', c.review === 3 && c.unrouted === 1, `${c.review}/${c.unrouted}`);
    ok('renewals in 60 days: today, 10, 45 and the 60th day', c.renewals === 4, String(c.renewals));
    ok('two agencies: primary and backup, not one with the Desk off', c.agencies === 2 && d.agencies.map((a) => a.id).sort().join() === [A.id, B.id].sort().join());

    console.log('The lists');
    ok('to review: escalations first, then oldest', d.review.map((t) => t.id).join() === [escalated.id, unrouted.id, qa.id].join(), d.review.map((t) => t.title).join());
    ok('each with why', JSON.stringify(d.review.map((t) => t.reasons)) === JSON.stringify([['ESCALATED'], ['UNROUTED'], ['QA']]) && d.review[0].escalationReason === 'Client called twice');
    ok('most overdue first, with who has it', d.overdue.map((t) => t.id).join() === [lateA.id, lateB.id].join() && d.overdue[0].assignee === `${TAG}va`);
    const a = d.agencies.find((x) => x.id === A.id)!;
    const b = d.agencies.find((x) => x.id === B.id)!;
    ok('agency rows add up', a.open === 9 && a.overdue === 1 && a.waitingOnAgency === 1 && a.review === 3 && a.renewals === 4 && b.open === 1 && b.overdue === 1 && b.renewals === 0, JSON.stringify([a, b]));
    ok('agencies needing most attention first, not by name', d.agencies[0].id === A.id && d.agencies[0].name > d.agencies[1].name);

    console.log('Renewals');
    ok('soonest first, the window\'s edges right', d.renewals.map((p) => p.policyNumber).join() === [`${TAG}-P0`, `${TAG}-P10`, `${TAG}-P45`, `${TAG}-P60`].join(), d.renewals.map((p) => p.policyNumber).join());
    ok('days left and the calendar day', d.renewals[1].daysLeft === 10 && d.renewals[1].expirationDate === inDays(10).toISOString().slice(0, 10) && d.renewals[0].daysLeft === 0);
    ok('with its renewal request', d.renewals[1].renewalTask?.id === renewal10.id && d.renewals[1].renewalTask.statusLabel === 'In progress');
    ok('a cancelled renewal request doesn\'t count', d.renewals[2].renewalTask === null);
    ok('expired, cancelled, inactive accounts and other agencies left out', !d.renewals.some((p) => /EXPIRED|CANCELLED|INACTIVE|OTHERS|NO-DATE/.test(p.policyNumber ?? '')));
    const d30 = await managerDashboard(prisma, sAm, { renewalDays: '30' });
    const d90 = await managerDashboard(prisma, sAm, { renewalDays: 90 });
    ok('30 days: today and 10', d30.counts.renewals === 2 && d30.renewalDays === 30);
    ok('90 days: adds the backup agency\'s 75', d90.counts.renewals === 5 && d90.renewals.at(-1)?.policyNumber === `${TAG}-P75`);
    ok('another window: 400', await status(() => managerDashboard(prisma, sAm, { renewalDays: '45' })) === 400 && await status(() => managerDashboard(prisma, sAm, { renewalDays: 'all' })) === 400);

    console.log('Each manager sees their own');
    const o = await managerDashboard(prisma, sOther);
    ok('the other AM: Beta and Gamma, not Alpha', o.agencies.map((x) => x.id).sort().join() === [B.id, C.id].sort().join() && o.counts.overdue === 2);
    ok('nothing from Alpha in any list', !JSON.stringify(o).includes(A.id));
    const p = await managerDashboard(prisma, sOps, { renewalDays: 90 });
    const has = (id: string) => p.agencies.some((x) => x.id === id);
    ok('an Operations Manager: every Desk agency', has(A.id) && has(B.id) && has(C.id) && !has(D.id));
    ok('and at least everything the AMs see', p.counts.open >= 11 && p.counts.overdue >= 3);
    ok('a Desk-off agency\'s work never counted', !JSON.stringify(p).includes('Desk off, late'));

    console.log('Refused, and logged');
    for (const [name, s, u] of [['a VA', sVa, va], ['an agency admin', sAdmin, agencyAdmin]] as const) {
      const code = await status(() => managerDashboard(prisma, s, {}, { ip: '203.0.113.8' }));
      const log = await prisma.deskAuditLog.findFirst({ where: { actorId: u.id, action: 'access.denied' }, orderBy: { createdAt: 'desc' } });
      ok(`${name}: 404, logged`, code === 404 && (log?.metadata as Json)?.op === 'dashboard' && log?.ipAddress === '203.0.113.8');
    }

    console.log('The real route');
    const [tAm, tVa] = await Promise.all([am, va].map((u) => createSession(u.id)));
    const r = await dashboardRoute(req('/api/desk/dashboard', tAm));
    const body = await r.json() as Json;
    ok('200, 60 days by default', r.status === 200 && body.renewalDays === 60 && body.counts.open === 10);
    ok('?renewals=90', (await (await dashboardRoute(req('/api/desk/dashboard?renewals=90', tAm))).json() as Json).counts.renewals === 5);
    ok('a bad window: 400', (await dashboardRoute(req('/api/desk/dashboard?renewals=7', tAm))).status === 400);
    ok('a VA: 404', (await dashboardRoute(req('/api/desk/dashboard', tVa))).status === 404);
    ok('signed out: 401', (await dashboardRoute(req('/api/desk/dashboard'))).status === 401);

    console.log('New requests (UAT, 19 December)');
    {
      // Never assigned at all: no assigneeId field, as an agency's request arrives.
      const fromAgency = await mk(A.id, 'sent by the agency', { status: 'NEW', assigneeId: undefined, source: 'AGENCY', createdById: agencyAdmin.id, priority: 'URGENT', createdAt: hours(-1) });
      const automatic = await mk(A.id, 'opened automatically', { status: 'NEW', assigneeId: null, source: 'SYSTEM', createdAt: hours(-3) });
      await mk(A.id, 'picked up', { status: 'ASSIGNED', createdAt: hours(-0.5) });
      await mk(A.id, 'new but someone holds it', { status: 'NEW', createdAt: hours(-0.6) });
      await mk(A.id, 'a subtask, new', { status: 'NEW', assigneeId: null, parentTaskId: renewal10.id, createdAt: hours(-0.2) });
      await mk(A.id, 'cancelled before pickup', { status: 'CANCELLED', assigneeId: null, cancelledAt: hours(-0.1), createdAt: hours(-0.3) });
      const others = await mk(C.id, 'someone else\'s, new', { status: 'NEW', assigneeId: null, createdAt: hours(-0.4) });
      await mk(D.id, 'Desk off, new', { status: 'NEW', assigneeId: null, createdAt: hours(-0.4) });
      const n = await managerDashboard(prisma, sAm);
      ok('counted: new and nobody on it, their agencies only, not subtasks', n.counts.new === 3, String(n.counts.new));
      ok('listed newest first', n.fresh.map((t) => t.id).join() === [fromAgency.id, automatic.id, unrouted.id].join(), n.fresh.map((t) => t.title).join(' | '));
      const [f1, f2, f3] = n.fresh;
      ok('with who sent it: the agency person', f1.sentBy === `${TAG}admin` && f1.fromAgency && f1.priority === 'URGENT' && f1.pod === `${TAG} Pod` && f1.agency.id === A.id && f1.typeLabel === 'COI');
      ok('…or that the Desk opened it', f2.sentBy === 'Opened automatically' && !f2.fromAgency);
      ok('…and one not routed yet shows no pod', f3.pod === null && f3.sentBy === null);
      ok('the other AM sees theirs, not these', (await managerDashboard(prisma, sOther)).fresh.map((t) => t.id).join() === others.id);
      const ops_ = await managerDashboard(prisma, sOps);
      ok('an Operations Manager sees every Desk agency\'s, not a Desk-off one', [fromAgency.id, automatic.id, others.id].every((id) => ops_.fresh.some((t) => t.id === id)) && !JSON.stringify(ops_.fresh).includes('Desk off, new'));
      await prisma.task.update({ where: { id: fromAgency.id }, data: { assigneeId: va.id, status: 'ASSIGNED' } });
      ok('picked up: off the list', !(await managerDashboard(prisma, sAm)).fresh.some((t) => t.id === fromAgency.id));
      const routed = await (await dashboardRoute(req('/api/desk/dashboard', tAm))).json() as Json;
      ok('the real route sends them', routed.counts.new === 2 && routed.fresh.length === 2);
    }

    console.log('The screens');
    const page = read('app/(desk)/desk-ops/page.tsx');
    ok('a VA gets their own overview, managers the dashboard', page.includes("access.scope.kind === 'VA'") && page.includes('<VaOverview />') && page.includes('<ManagerDashboard'));
    ok('the page opens the tab named in the address', page.includes('initialTab={parseOverviewTab(query.tab)}') && page.includes('initialWindow={parseRenewalWindow(query.renewals)}'));
    const va_ = read('app/components/desk/dashboard/VaOverview.tsx');
    ok('the VA overview reads only the queue\'s own counts', va_.includes("'/api/desk/queue'") && !va_.includes('/api/desk/dashboard'));
    const dash = read('app/components/desk/dashboard/ManagerDashboard.tsx');
    ok('requests open in the workspace', (dash.match(/href=\{`\/desk-ops\/tasks\/\$\{/g) ?? []).length === 4);
    ok('new requests: a tile and a list, with an empty message', dash.includes("key: 'new', label: 'New requests'") && dash.includes('data-testid="desk-dash-new"') && dash.includes('No new requests: everything sent in has been picked up.'));
    ok('says targets are internal', dash.includes('Due dates here are internal targets. Agencies never see them.'));
    ok('the renewal window and the tab are kept in the address', dash.includes("replaceState(null, '', overviewHref(tab, days))") && dash.includes("replaceState(null, '', overviewHref(next, window_))"));
    const panels = ['new', 'review', 'overdue', 'agencies', 'renewals'];
    ok('each list is its own tab panel, shown only on its tab', panels.every((k) => dash.includes(`{tab === '${k}' && <section className={CARD} {...panel('${k}')} data-testid="desk-dash-${k}">`)));
    ok('no list shows outside a tab', (dash.match(/<section /g) ?? []).length === panels.length);
    ok('a tab bar screen readers understand', dash.includes('role="tablist"') && dash.includes('role="tab"') && dash.includes('aria-selected={tab === k}')
      && dash.includes("tabIndex={tab === k ? 0 : -1}") && dash.includes("role: 'tabpanel'") && dash.includes('onKeyDown={moveTab}'));
    ok('arrow keys, Home and End move between tabs', ['ArrowRight', 'ArrowLeft', "'Home'", "'End'"].every((k) => dash.includes(k)));
    ok('each tab shows its count', dash.includes('{ new: c.new, review: c.review, overdue: c.overdue, agencies: c.agencies, renewals: c.renewals }') && dash.includes('tabCounts[k].toLocaleString'));
    ok('the New requests, Overdue, To review and Renewals tiles open their tab', ["tab: 'new' }", "tab: 'overdue' }", "tab: 'review' }", "tab: 'renewals' }"].every((t) => dash.includes(t)) && dash.includes('onClick={() => chooseTab(tileTab)}'));
  } catch (err) {
    fail++;
    console.error(err);
  } finally {
    await wipe();
    const left = await prisma.task.count({ where: { title: { startsWith: TAG } } }) + await prisma.user.count({ where: { email: { startsWith: TAG } } }) + await prisma.policy.count({ where: { policyNumber: { startsWith: TAG } } });
    ok('nothing left behind', left === 0);
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
