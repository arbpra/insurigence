/**
 * The Desk, Module 68: the pre-launch walkthrough.
 *
 * Seeds the test agency (Module 67) on a temporary domain and walks the
 * client's scenarios through the same services the pages and routes call,
 * signed in as each person in turn: the request's way through the team, the
 * agency authorising overages, a charge flagged, verified, reviewed and
 * approved within each position's limit, remarketing credits, classification,
 * escalation and alerts, renewals filed from the book, cover and
 * reassignment, a legal hold, the dashboards and the inbox. Removes it all at
 * the end. Run on a test database only:
 *   /h/mongodb-test/testdb.sh npx tsx script/verify-desk-walkthrough.ts
 */
import 'dotenv/config';
import { prisma } from '../lib/prisma';
import { DeskAccessError, resolveDeskScope, type DeskScope } from '../lib/desk/access';
import { findDemo, removeDemo } from '../lib/desk/demo';
import { seedTestAgency } from '../lib/desk/test-agency';
import { authoriseTask, getTaskDetail, reviewTaskFields, setTaskAssignee, setTaskEscalation, setTaskStatus, submitTask } from '../lib/desk/task-api';
import { actOnCharge, approvalOf, listCharges } from '../lib/desk/charge-approval';
import { creditTotals, syncCredits } from '../lib/desk/credits';
import { classifyAccount, flagClassification } from '../lib/desk/classification';
import { runAlertCheck } from '../lib/desk/alerts';
import { runRenewalJob } from '../lib/desk/renewals';
import { updateAgencySetup } from '../lib/desk/agency-setup';
import { arrangeCover, reassignAgency } from '../lib/desk/supervision';
import { liftLegalHold, placeLegalHold } from '../lib/desk/retention-admin';
import { getDashboards } from '../lib/desk/dashboards';
import { listInbox, unreadCount } from '../lib/desk/inbox';
import { setNotificationSender } from '../lib/desk/notifications';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail?: unknown) => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== undefined ? `  → ${JSON.stringify(detail)}` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};
const section = (s: string) => console.log(s);
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const TAG = `m68walk${Date.now()}`;
const DOMAIN = `${TAG}.invalid`;
const PASSWORD = 'Lakeshore-walkthrough-2027';
const DAY = 86_400_000;
const CTX = { ip: '10.0.0.68', userAgent: 'verify-walkthrough' };

const status = async (fn: () => Promise<unknown>) => {
  try { await fn(); return 200; } catch (e) { if (e instanceof DeskAccessError) return e.status; throw e; }
};
const message = async (fn: () => Promise<unknown>) => {
  try { await fn(); return ''; } catch (e) { if (e instanceof DeskAccessError) return e.message; throw e; }
};

// Notices on, as on the live site; no email leaves: every address is on a .invalid domain, and the sender is a stub besides.
delete process.env.DESK_EMAIL_NOTIFICATIONS;
const outbox: { to: string }[] = [];
setNotificationSender(async (p: Json) => { outbox.push({ to: p.to }); return { ok: true, id: `stub-${outbox.length}` }; });

(async () => {
  try {
    if (!/127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '')) throw new Error('The walkthrough runs on a local test database only.');
    await ensureClean();
    const now = new Date();
    const seeded = await seedTestAgency(prisma, { password: PASSWORD, domain: DOMAIN, now });
    const agencyId = seeded.agency.id;
    const users = await prisma.user.findMany({ where: { email: { endsWith: `@${DOMAIN}` } } });
    const by = (local: string) => users.find((u) => u.email === `${local}@${DOMAIN}`)!;
    const scopes = new Map<string, DeskScope>();
    const as = async (local: string) => scopes.get(local) ?? scopes.set(local, await resolveDeskScope(prisma, by(local).id)).get(local)!;
    const account = (name: string) => prisma.insuredAccount.findFirstOrThrow({ where: { agencyId, name } });
    const reload = (t: { id: string }) => prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    const podCode = async (t: { podId: string | null }) => (t.podId ? (await prisma.pod.findUniqueOrThrow({ where: { id: t.podId } })).code : null);
    const file = async (local: string, type: string, title: string, insuredName: string, extra: Json = {}) =>
      (await submitTask(prisma, await as(local), { type, title: `${TAG} ${title}`, insuredId: (await account(insuredName)).id, ...extra }, CTX)) as Json;
    const pickUp = async (local: string, t: { id: string }) => setTaskAssignee(prisma, await as(local), t.id, { assigneeId: by(local).id }, CTX);
    const move = async (local: string, t: { id: string }, to: string, reason?: string) => setTaskStatus(prisma, await as(local), t.id, { status: to, reason }, CTX);
    const inbox = async (local: string) => unreadCount(prisma, await as(local));
    const maple = await account('Maple Street Bakery');

    section('1. The team in place');
    {
      const kinds = Object.fromEntries(await Promise.all(['avery.coo', 'morgan.dao', 'renee.sam', 'theo.am', 'jordan.dvo', 'sofia.lead', 'eli.va', 'claire.owner'].map(async (l) => [l, (await as(l)).kind])));
      ok('each person signs in to their side: Desk staff, Account Managers, the agency', kinds['eli.va'] === 'VA' && kinds['theo.am'] === 'ACCOUNT_MANAGER' && kinds['claire.owner'] === 'AGENCY'
        && kinds['avery.coo'] !== 'AGENCY' && kinds['jordan.dvo'] !== 'AGENCY', kinds);
      ok('the agency\'s Account Manager is Theo, Renee the backup', (await prisma.agencyDeskAssignment.findUniqueOrThrow({ where: { agencyId } })).primaryAmId === by('theo.am').id);
    }

    section('2. A certificate, filed by the producer and worked by the Service VA');
    const coi = await file('dana.producer', 'COI', 'Certificate for the farmers market', 'Maple Street Bakery');
    {
      const t = await reload(coi);
      ok('filed by the producer on their own account; routed to Service / AMS', t.agencyId === agencyId && await podCode(t) === 'SERVICE_AMS' && t.status === 'NEW');
      ok('the Account Manager is attached and has a due date from the service level', t.amId === by('theo.am').id && !!t.dueAt);
      ok('the other producer can\'t file on that account', await status(() => file('ben.producer', 'COI', 'not mine', 'Maple Street Bakery')) >= 400);
      ok('the Renewals VA can\'t pick it up: not their pod', await status(() => pickUp('maya.va', coi)) >= 400);
      const unreadBefore = await inbox('eli.va');
      await pickUp('eli.va', coi);
      ok('the Service VA picks it up', (await reload(coi)).assigneeId === by('eli.va').id && (await reload(coi)).status === 'ASSIGNED');
      ok('the VA can\'t hand it to someone else', await status(async () => setTaskAssignee(prisma, await as('eli.va'), coi.id, { assigneeId: by('maya.va').id }, CTX)) === 403);
      await move('eli.va', coi, 'IN_PROGRESS');
      const done = await move('eli.va', coi, 'COMPLETED') as Json;
      const c = await reload(coi);
      ok('worked and completed; within the plan\'s 75 a month, so included', c.status === 'COMPLETED' && c.billingClass === 'INCLUDED' && !c.overageAuth, { status: c.status, billing: c.billingClass });
      ok('…and nothing to approve', c.chargeApproval === null && !!done);
      const seen = await getTaskDetail(prisma, await as('dana.producer'), coi.id, CTX) as Json;
      ok('the producer sees it completed, with no billing on their side', seen.status === 'COMPLETED' && !JSON.stringify(seen).match(/billingClass|chargeCents/), seen.status);
      ok('the VA\'s own pick-up isn\'t a notice to themselves', (await inbox('eli.va')) === unreadBefore);
    }

    section('3. The plan agreed: no endorsements or renewals included (the COO sets it)');
    {
      const growth = await prisma.deskPlan.findUniqueOrThrow({ where: { code: 'GROWTH' } });
      const startsOn = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
      const plan = { planId: growth.id, startsOn, overrides: [{ category: 'ENDORSEMENT' as const, monthlyUnits: 0 }, { category: 'RENEWAL' as const, monthlyUnits: 0 }] };
      ok('the Account Manager can\'t change the plan', await status(async () => updateAgencySetup(prisma, await as('theo.am'), agencyId, { plan }, CTX)) === 403);
      ok('the Director of Virtual Operations can\'t either', await status(async () => updateAgencySetup(prisma, await as('jordan.dvo'), agencyId, { plan }, CTX)) === 403);
      await updateAgencySetup(prisma, await as('avery.coo'), agencyId, { plan, autoRenewals: true }, CTX);
      const saved = await prisma.agencyDeskPlan.findUniqueOrThrow({ where: { agencyId }, include: { allowanceOverrides: true } });
      ok('the COO saves it: endorsements and renewals are overages from now on; renewals filed automatically', saved.allowanceOverrides.length === 2 && saved.allowanceOverrides.every((o) => o.monthlyUnits === 0)
        && (await prisma.agency.findUniqueOrThrow({ where: { id: agencyId } })).deskAutoRenewals === true);
    }

    section('4. Overages: listed prices go ahead within the limits, the rest wait for the agency');
    let complex: Json, declined: Json, standardEnd: Json, held: Json;
    {
      standardEnd = await file('claire.owner', 'ENDORSEMENT', 'Add a delivery van', 'Maple Street Bakery');
      await setTaskAssignee(prisma, await as('sofia.lead'), standardEnd.id, { assigneeId: by('eli.va').id }, CTX);
      ok('the Pod Leader assigns it to the Service VA', (await reload(standardEnd)).assigneeId === by('eli.va').id);
      await move('eli.va', standardEnd, 'IN_PROGRESS');
      const s = await reload(standardEnd);
      ok('a standard endorsement within $250: authorised automatically, work begins', s.status === 'IN_PROGRESS' && s.overageAuth === 'AUTHORISED' && s.overageAuthAuto === true, { status: s.status, auth: s.overageAuth });

      complex = await file('claire.owner', 'ENDORSEMENT', 'Add a second location', 'Maple Street Bakery', { complexity: 'COMPLEX' });
      await pickUp('eli.va', complex);
      await move('eli.va', complex, 'IN_PROGRESS');
      const c = await reload(complex);
      ok('a complex endorsement has a listed price too ($30): also automatic ("standard" means a listed price)', c.status === 'IN_PROGRESS' && c.overageAuthAuto === true && c.overageEstimateCents === 3_000,
        { status: c.status, auth: c.overageAuth, cents: c.overageEstimateCents });

      // A Middle-Market renewal is priced "from" $175: never automatic, the agency decides.
      held = await file('claire.owner', 'RENEWAL', 'Renew the clinic package', 'Cherry Hill Pediatrics');
      ok('a renewal goes to the Renewals pod', await podCode(await reload(held)) === 'RENEWALS');
      await pickUp('maya.va', held);
      const ownerUnread = await inbox('claire.owner');
      await move('maya.va', held, 'IN_PROGRESS');
      const h = await reload(held);
      ok('a renewal priced "from": it waits on the agency, its clock stopped', h.status === 'WAITING_ON_AGENCY' && h.overageAuth === 'PENDING' && !!h.slaPausedAt && h.overageEstimatePricing !== 'LISTED',
        { status: h.status, auth: h.overageAuth, pricing: h.overageEstimatePricing });
      ok('the Owner / Admin is told in the app', (await inbox('claire.owner')) > ownerUnread);
      const ownerView = await getTaskDetail(prisma, await as('claire.owner'), held.id, CTX) as Json;
      ok('…and sees what it would cost, and may decide', ownerView.authorisation?.status === 'PENDING' && ownerView.authorisation.canDecide === true && !!ownerView.authorisation.estimate, ownerView.authorisation);
      const amView = await getTaskDetail(prisma, await as('theo.am'), held.id, CTX) as Json;
      ok('the Account Manager sees it waiting, without the amount', amView.authorisation?.status === 'PENDING' && !JSON.stringify(amView.authorisation).match(/cents|estimate/i), amView.authorisation);
      ok('a producer can\'t authorise it', await status(async () => authoriseTask(prisma, await as('dana.producer'), held.id, { decision: 'AUTHORISE' }, CTX)) === 403);
      ok('nor can the Desk', await status(async () => authoriseTask(prisma, await as('theo.am'), held.id, { decision: 'AUTHORISE' }, CTX)) === 403);
      await authoriseTask(prisma, await as('claire.owner'), held.id, { decision: 'AUTHORISE', note: 'Go ahead.' }, CTX);
      const a = await reload(held);
      ok('the Owner / Admin authorises: work begins again', a.status === 'IN_PROGRESS' && a.overageAuth === 'AUTHORISED' && a.overageAuthById === by('claire.owner').id && !a.slaPausedAt);

      declined = await file('pat.csr', 'RENEWAL', 'Renew the brewery', 'Lakeview Brewing Company');
      await pickUp('maya.va', declined);
      await move('maya.va', declined, 'IN_PROGRESS');
      ok('another waits', (await reload(declined)).status === 'WAITING_ON_AGENCY');
      await authoriseTask(prisma, await as('pat.csr'), declined.id, { decision: 'DECLINE', note: 'Not this month.' }, CTX);
      const d = await reload(declined);
      ok('the CSR, named by the agency, declines: the request is cancelled', d.status === 'CANCELLED' && d.overageAuth === 'DECLINED');
      await move('maya.va', held, 'COMPLETED');
      const hc = await reload(held);
      ok('the authorised renewal completes as an overage priced "from"', hc.billingClass === 'OVERAGE' && hc.chargePricing === 'MINIMUM' && approvalOf(hc) === 'PENDING', [hc.billingClass, hc.chargePricing, approvalOf(hc)]);

      await move('eli.va', standardEnd, 'COMPLETED');
      await move('eli.va', complex, 'COMPLETED');
      const [se, ce] = [await reload(standardEnd), await reload(complex)];
      ok('both completed as overages with a listed charge', se.billingClass === 'OVERAGE' && ce.billingClass === 'OVERAGE' && se.chargePricing === 'LISTED' && ce.chargeCents === 3_000,
        { se: [se.billingClass, se.chargeCents], ce: [ce.billingClass, ce.chargeCents] });
    }

    section('5. The charge chain: flagged, verified, reviewed, approved');
    {
      const act = async (local: string, t: { id: string }, body: Json) => actOnCharge(prisma, await as(local), t.id, body, CTX);
      ok('a flag needs a note', await status(() => act('eli.va', complex, { action: 'FLAG' })) === 400);
      await act('eli.va', complex, { action: 'FLAG', note: 'The second location was a short form, not complex.' });
      ok('the VA who did the work flags it', !!(await reload(complex)).chargeFlaggedAt);
      ok('a VA can\'t verify', await status(() => act('maya.va', complex, { action: 'VERIFY' })) >= 400);
      await act('sofia.lead', complex, { action: 'VERIFY', note: 'Agreed, it was standard.' });
      ok('the Pod Leader verifies the flag', !!(await reload(complex)).chargeVerifiedAt);
      await act('theo.am', complex, { action: 'REVIEW', note: 'Recommend the standard price.' });
      ok('the Account Manager reviews it', !!(await reload(complex)).chargeReviewedAt);
      ok('…but can\'t approve: no prices', await status(() => act('theo.am', complex, { action: 'APPROVE' })) === 403);
      const amList = await listCharges(prisma, await as('theo.am'), { tab: 'FLAGGED' }) as Json;
      ok('the Account Manager\'s list shows no amounts', !JSON.stringify(amList).match(/"(cents|chargeCents|finalCents)":\s*\d/), amList);
      ok('the Director of Virtual Operations can\'t approve', await status(() => act('jordan.dvo', complex, { action: 'APPROVE' })) >= 400);
      ok('a reduction needs a reason', await status(() => act('renee.sam', complex, { action: 'APPROVE', cents: 1_500 })) === 400);
      await act('renee.sam', complex, { action: 'APPROVE', cents: 1_500, note: 'Billed at the standard price.' });
      const r = await reload(complex);
      ok('the Senior AM approves it at $15, $15 taken off', r.chargeApproval === 'APPROVED' && r.chargeFinalCents === 1_500 && r.chargeReductionCents === 1_500 && r.chargeDecidedById === by('renee.sam').id);
      const raised = await message(() => act('renee.sam', standardEnd, { action: 'APPROVE', cents: 9_000, note: 'Extra work.' }));
      ok('a listed charge can\'t be raised, even with a reason', raised.includes('or less'), raised);

      // The Senior AM's limit is $100 a month off this agency's charges: build up more to take off.
      const more: Json[] = [];
      for (let i = 0; i < 4; i++) {
        const t = await file('claire.owner', 'ENDORSEMENT', `Complex change ${i}`, 'Harborline Dental Studio', { complexity: 'COMPLEX' });
        await pickUp('eli.va', t);
        await move('eli.va', t, 'IN_PROGRESS');
        await move('eli.va', t, 'COMPLETED');
        more.push(t);
      }
      await act('renee.sam', more[0], { action: 'WAIVE', note: 'Our mistake on the first attempt.' });
      await act('renee.sam', more[1], { action: 'WAIVE', note: 'Goodwill.' });
      ok('the Senior AM waives two ($60 off, $75 this month)', (await reload(more[1])).chargeApproval === 'WAIVED');
      const over = await message(() => act('renee.sam', more[2], { action: 'WAIVE', note: 'Goodwill again.' }));
      ok('a third would take $105: beyond the Senior AM\'s $100, refused saying so', over.includes('$100'), over);
      await act('morgan.dao', more[2], { action: 'WAIVE', note: 'Agreed with the agency.' });
      ok('the Director of Agency Operations, with $500, waives it', (await reload(more[2])).chargeDecidedById === by('morgan.dao').id);
      await act('avery.coo', more[3], { action: 'APPROVE' });
      ok('the COO approves the last at its price', (await reload(more[3])).chargeFinalCents === 3_000 && (await reload(more[3])).chargeReductionCents === 0);
      ok('the standard endorsement approved at its price by the Senior AM, without a note', (await act('renee.sam', standardEnd, { action: 'APPROVE' }), (await reload(standardEnd)).chargeFinalCents === 1_500));
      const fromMsg = await message(() => act('renee.sam', held, { action: 'APPROVE' }));
      ok('a charge priced "from": the Senior AM can\'t decide it, and is told who can', fromMsg.includes('Director of Agency Operations'), fromMsg);
      await act('morgan.dao', held, { action: 'APPROVE', cents: 21_000, note: 'Three policies, as quoted.' });
      ok('the Director of Agency Operations sets its amount', (await reload(held)).chargeFinalCents === 21_000 && (await reload(held)).chargeApproval === 'APPROVED');
      const log = await prisma.deskAuditLog.findMany({ where: { agencyId, action: { startsWith: 'charge.' } } });
      ok('every step is logged, without amounts or notes', log.length >= 10 && !JSON.stringify(log.map((l) => l.metadata)).match(/Goodwill|1500|3000/), log.length);
    }

    section('6. Remarketing credits');
    {
      await syncCredits(prisma, agencyId, now);
      const start = await creditTotals(prisma, agencyId);
      ok('the Growth plan issues 3 credits this month', start.issued === 3 && start.available === 3, start);
      const rm = await file('claire.owner', 'REMARKETING', 'Remarket the bakery', 'Maple Street Bakery');
      ok('remarketing goes to the Renewals pod', await podCode(await reload(rm)) === 'RENEWALS');
      await pickUp('maya.va', rm);
      await move('maya.va', rm, 'IN_PROGRESS');
      ok('started: 1 credit held for a Small Commercial account', (await reload(rm)).creditsReserved === 1 && (await creditTotals(prisma, agencyId)).reserved === 1);
      await move('maya.va', rm, 'COMPLETED');
      const after = await creditTotals(prisma, agencyId);
      ok('completed: the credit is used, 2 left, no charge', after.used === 1 && after.available === 2 && (await reload(rm)).billingClass !== 'OVERAGE', after);
      const rm2 = await file('claire.owner', 'REMARKETING', 'Remarket the landscaper', 'Pinecrest Landscaping');
      await pickUp('maya.va', rm2);
      await move('maya.va', rm2, 'IN_PROGRESS');
      ok('another holds 1', (await creditTotals(prisma, agencyId)).reserved === 1);
      await move('maya.va', rm2, 'CANCELLED', 'The client renewed as is.');
      ok('cancelled: it is given back', (await creditTotals(prisma, agencyId)).reserved === 0 && (await creditTotals(prisma, agencyId)).available === 2);
    }

    section('7. Classification');
    {
      const marina = await account('Brightwater Marina');
      ok('the Account Manager can\'t change a classification already set', await status(async () => classifyAccount(prisma, await as('theo.am'), marina.id, { serviceClass: 'COMPLEX_CUSTOM', reason: 'Bigger than we thought.' }, CTX)) === 403);
      const req = await file('claire.owner', 'COI', 'Marina certificate', 'Brightwater Marina');
      await pickUp('eli.va', req);
      await flagClassification(prisma, await as('eli.va'), req.id, { target: 'ACCOUNT', suggested: 'COMPLEX_CUSTOM', reason: 'Twelve locations and a fleet of boats.' }, CTX);
      ok('the VA flags it for review instead', (await prisma.classificationFlag.count({ where: { taskId: req.id, closedAt: null } })) === 1);
      await classifyAccount(prisma, await as('renee.sam'), marina.id, { serviceClass: 'COMPLEX_CUSTOM', reason: 'Twelve locations: complex.' }, CTX);
      ok('the Senior AM changes it, with a reason kept', (await prisma.accountClassification.findFirstOrThrow({ where: { insuredId: marina.id } })).serviceClass === 'COMPLEX_CUSTOM'
        && (await prisma.accountClassificationChange.count({ where: { insuredId: marina.id } })) === 1);
      ok('…which settles the flag', (await prisma.classificationFlag.count({ where: { taskId: req.id, closedAt: null } })) === 0);
      await reviewTaskFields(prisma, await as('theo.am'), req.id, { priority: 'HIGH', reason: 'Needed for a closing on Friday.' }, CTX);
      ok('the Account Manager raises the priority, with a reason', (await reload(req)).priority === 'HIGH');
      ok('…a VA can\'t', await status(async () => reviewTaskFields(prisma, await as('eli.va'), req.id, { priority: 'LOW', reason: 'x' }, CTX)) === 403);
    }

    section('8. Escalation and alerts');
    {
      const late = await file('claire.owner', 'COI', 'Certificate for a contract', 'Riverside Auto Body');
      await pickUp('eli.va', late);
      ok('a VA can\'t escalate', await status(async () => setTaskEscalation(prisma, await as('eli.va'), late.id, { escalate: true, reason: 'Stuck.' }, CTX)) === 403);
      await setTaskEscalation(prisma, await as('theo.am'), late.id, { escalate: true, reason: 'The client calls daily.' }, CTX);
      ok('the Account Manager escalates it, with a reason', (await reload(late)).escalated === true);
      const told = await prisma.deskInboxItem.findMany({ where: { taskId: late.id, event: 'TASK_ESCALATED' } });
      ok('…and the managers over it hear in the app, not the one who escalated, nor the VA', told.length >= 1 && told.every((i) => i.recipientId !== by('theo.am').id && i.recipientId !== by('eli.va').id),
        told.map((i) => users.find((u) => u.id === i.recipientId)?.email));
      ok('the VA sees it escalated, not why', !JSON.stringify(await getTaskDetail(prisma, await as('eli.va'), late.id, CTX)).includes('calls daily'));
      const run = await runAlertCheck(prisma, { agencyIds: [agencyId], jobId: `${TAG}-alerts`, now: new Date(Date.now() + 5 * DAY) });
      ok('five days on, the alert check takes this agency\'s late work up the ladder', run.ran && run.checked >= 1 && run.escalated >= 1 && run.autoEscalated >= 1 && run.failed === 0, run);
      ok('…escalating work nobody had flagged yet', (await prisma.task.count({ where: { agencyId, escalated: true } })) >= 2);
    }

    section('9. Renewals from the book');
    {
      // The agency already filed one renewal itself, for a policy in the 90–120 day window, and one for a policy 47 days out.
      const policy = (n: string) => prisma.policy.findFirstOrThrow({ where: { agencyId, policyNumber: n } });
      const own = await file('claire.owner', 'RENEWAL', 'Renew the marine package', 'Northshore Marine Repair', { policyId: (await policy('GL-880341')).id });
      const soon = await file('claire.owner', 'RENEWAL', 'Renew the bakery', 'Maple Street Bakery', { policyId: (await policy('BOP-410022')).id });
      const r = await runRenewalJob(prisma, { agencyIds: [agencyId], jobId: `${TAG}-renewals` });
      ok('renewal requests filed for policies 90–120 days out; not for the one the agency filed', r.agencies === 1 && r.renewals >= 4 && r.alreadyFiled >= 1 && r.failed === 0, r);
      const prep = await prisma.task.findMany({ where: { parentTaskId: soon.id } });
      ok('remarketing preparation opened under the renewal 47 days out', r.preparations >= 1 && prep.length === 1 && prep[0].type === 'REMARKETING', { r, prep: prep.length });
      ok('none under the one still 118 days out', (await prisma.task.count({ where: { parentTaskId: own.id } })) === 0);
      const again = await runRenewalJob(prisma, { agencyIds: [agencyId], jobId: `${TAG}-renewals` });
      ok('run again: nothing filed twice', again.renewals === 0 && again.preparations === 0 && again.failed === 0, again);
      const filed = await prisma.task.findMany({ where: { agencyId, type: 'RENEWAL', parentTaskId: null, createdById: null } });
      ok('they go to the Renewals pod, with the Account Manager', filed.length >= 2 && (await Promise.all(filed.map(podCode))).every((c) => c === 'RENEWALS') && filed.every((t) => t.amId === by('theo.am').id),
        filed.map((t) => [t.type, t.amId === by('theo.am').id]));
      ok('the Renewals VA sees them; the Service VA doesn\'t', await status(async () => getTaskDetail(prisma, await as('maya.va'), filed[0].id, CTX)) === 200
        && await status(async () => getTaskDetail(prisma, await as('eli.va'), filed[0].id, CTX)) === 404);
    }

    section('10. Cover and reassignment');
    {
      ok('a VA can\'t arrange cover', await status(async () => arrangeCover(prisma, await as('eli.va'), { absentUserId: by('theo.am').id, coverUserId: by('renee.sam').id, endsAt: new Date(Date.now() + 3 * DAY).toISOString() }, CTX)) === 403);
      const cover = await arrangeCover(prisma, await as('morgan.dao'), { absentUserId: by('theo.am').id, coverUserId: by('renee.sam').id, endsAt: new Date(Date.now() + 3 * DAY).toISOString(), note: 'Theo on leave.' }, CTX);
      ok('the Director of Agency Operations arranges cover for the Account Manager', !!cover.id && (await prisma.deskCoverage.count({ where: { absentUserId: by('theo.am').id } })) === 1);
      const agency = await prisma.agency.findUniqueOrThrow({ where: { id: agencyId } });
      const moved = await reassignAgency(prisma, await as('morgan.dao'), agencyId, { primaryAmId: by('renee.sam').id, backupAmId: by('theo.am').id, version: agency.updatedAt.toISOString() }, CTX);
      const open = await prisma.task.findMany({ where: { agencyId, status: { notIn: ['COMPLETED', 'CANCELLED'] } } });
      ok('then reassigns the agency: its open work follows the new Account Manager', moved.openTasksMoved >= 1 && open.every((t) => t.amId === by('renee.sam').id), moved);
      ok('…and the old one no longer looks after it, the backup still sees it', (await prisma.agencyDeskAssignment.findUniqueOrThrow({ where: { agencyId } })).primaryAmId === by('renee.sam').id);
    }

    section('11. A legal hold');
    {
      const t = await reload(coi);
      ok('only Desk operations place a hold', await status(async () => placeLegalHold(prisma, await as('theo.am'), { agencyId, reference: `#${t.reference}`, reason: 'Claim dispute.' }, CTX)) === 403);
      const hold = await placeLegalHold(prisma, await as('avery.coo'), { agencyId, reference: `#${t.reference}`, reason: 'Claim dispute with the farmers market.' }, CTX);
      const view = await getTaskDetail(prisma, await as('renee.sam'), coi.id, CTX) as Json;
      ok('the COO holds the certificate request; staff see it on the request', !!view.legalHold, view.legalHold);
      ok('the agency doesn\'t see the hold', !('legalHold' in (await getTaskDetail(prisma, await as('claire.owner'), coi.id, CTX) as Json)));
      ok('lifting needs a note', await status(async () => liftLegalHold(prisma, await as('avery.coo'), hold.id, {}, CTX)) === 400);
      await liftLegalHold(prisma, await as('avery.coo'), hold.id, { note: 'Dispute settled.' }, CTX);
      ok('lifted with a note', !!(await prisma.deskLegalHold.findUniqueOrThrow({ where: { id: hold.id } })).liftedAt);
    }

    section('12. Dashboards and the inbox');
    {
      const dvo = await getDashboards(prisma, await as('jordan.dvo'), {}, CTX);
      const dvoText = JSON.stringify(dvo);
      ok('the Director of Virtual Operations sees the dashboards, never prices', !!dvo && !/[Cc]ents"|\$\d/.test(dvoText));
      const coo = await getDashboards(prisma, await as('avery.coo'), {}, CTX);
      ok('the COO sees the agency side too', JSON.stringify(coo).includes(agencyId) || JSON.stringify(coo).includes('Lakeshore'));
      ok('a VA has no dashboards', await status(async () => getDashboards(prisma, await as('eli.va'), {}, CTX)) === 403);
      const items = await listInbox(prisma, await as('claire.owner')) as Json;
      const list = items.items ?? items;
      ok('the Owner / Admin\'s inbox holds their notices, the overage authorisation among them', Array.isArray(list) && list.length >= 1
        && (await prisma.deskInboxItem.count({ where: { recipientId: by('claire.owner').id, taskId: held.id } })) >= 1, items);
      ok('…and none of it internal: no escalation or charge notice reached the agency', (await prisma.deskInboxItem.count({ where: { recipientId: { in: ['claire.owner', 'pat.csr', 'dana.producer', 'ben.producer'].map((l) => by(l).id) }, event: { in: ['TASK_ESCALATED'] } } })) === 0);
      ok('the producer hears nothing about the overage: financial notices go to authorised users only', (await prisma.deskInboxItem.count({ where: { recipientId: by('dana.producer').id, taskId: held.id } })) === 0);
      ok('no email reached anyone: every address is undeliverable', outbox.every((m) => m.to.endsWith('.invalid') || m.to.includes(DOMAIN)), outbox.slice(0, 3));
    }
  } catch (err) {
    console.error(err);
    fail++;
  } finally {
    try {
      await ensureClean();
      const left = await findDemo(prisma, DOMAIN);
      ok('nothing left behind', left.agencies.length === 0 && left.users.length === 0);
      await prisma.deskJobRun.deleteMany({ where: { id: { in: [`${TAG}-alerts`, `${TAG}-renewals`] } } }).catch(() => undefined);
    } catch (e) {
      console.error('cleanup failed', e);
      fail++;
    }
    setNotificationSender(null);
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();

async function ensureClean() {
  const f = await findDemo(prisma, DOMAIN);
  if (f.agencies.length || f.users.length) await removeDemo(prisma, DOMAIN);
}
