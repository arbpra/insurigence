/**
 * Module 63: renewal work opened automatically from policy expirations.
 *
 *   npx tsx script/verify-desk-renewals.ts
 *
 * The windows (from the renewal and remarketing targets, else 120 / 90 and
 * 60 / 45 days); the title; the per-agency switch (off by default, who may
 * change it, audited); the run: a renewal request for each active policy
 * entering its window, by nobody, routed and targeted like any other,
 * billable, with the agency's Owner / Admins and its Account Manager told;
 * never for a policy not yet due, already past its target, cancelled, of an
 * inactive account, with no expiration, already filed this term, of an
 * agency with it off or without The Desk; once per term, even with two runs
 * at once, and not again once cancelled; the remarketing preparation subtask
 * (never billed, no credit, once, under manual renewals too, not under a
 * closed one); the run record; the scheduler; the screens. With temporary
 * agencies, people, accounts, policies and requests, all removed at the end.
 * No email is sent: a stand-in sender takes them.
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import type { ServiceLevelTarget, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { DeskAccessError, resolveDeskScope } from '../lib/desk/access';
import { getAgencySetup, updateAgencySetup } from '../lib/desk/agency-setup';
import { getTaskDetail, setTaskStatus, submitTask } from '../lib/desk/task-api';
import { setNotificationSender } from '../lib/desk/notifications';
import { NOTIFICATION_KINDS, eventsForSide } from '../lib/desk/notification-catalogue';
import { DEFAULT_WINDOWS, inWindow, PREP_TITLE, RENEWAL_BATCH_MAX, renewalTitle, runRenewalJob, windowsFrom } from '../lib/desk/renewals';
import { eventTitle, type StaffEvent } from '../lib/desk/task-workspace';

process.env.RESEND_API_KEY = '';
delete process.env.DESK_EMAIL_NOTIFICATIONS;

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail ? `  [${detail}]` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};

const TAG = `m63test${Date.now()}`;
const JOB = `${TAG}-renewals`;
const DAY = 86_400_000;
const cleanup = { agencyIds: [] as string[], userIds: [] as string[] };
const read = (p: string) => readFileSync(p, 'utf8');
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Mail { to: string; subject: string; html: string }
const outbox: Mail[] = [];
setNotificationSender(async (p) => { outbox.push(p); return { ok: true, id: `stub-${outbox.length}` }; });
const take = () => outbox.splice(0, outbox.length);

const refusal = async (fn: () => Promise<unknown>) => {
  try { await fn(); return null; } catch (err) { return err instanceof DeskAccessError ? { status: err.status, message: err.message } : { status: -1, message: String(err) }; }
};

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  const userId = { in: cleanup.userIds };
  await prisma.deskNotification.deleteMany({ where: { OR: [{ agencyId }, { recipientId: userId }] } });
  await prisma.deskInboxItem.deleteMany({ where: { OR: [{ agencyId }, { recipientId: userId }] } });
  await prisma.deskAutoTaskClaim.deleteMany({ where: { agencyId } });
  await prisma.taskEvent.deleteMany({ where: { agencyId } });
  await prisma.task.deleteMany({ where: { agencyId, parentTaskId: { not: null } } });
  await prisma.task.deleteMany({ where: { agencyId } });
  await prisma.policy.deleteMany({ where: { agencyId } });
  await prisma.insuredAccount.deleteMany({ where: { agencyId } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskJobRun.deleteMany({ where: { id: { startsWith: TAG } } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: userId }] } });
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
}

function pureLogic() {
  console.log('Windows');
  const t = (o: Partial<ServiceLevelTarget>) => ({ kind: 'BEFORE_EXPIRATION', opensDaysBeforeExpiration: null, dueDaysBeforeExpiration: null, ...o }) as ServiceLevelTarget;
  ok('no targets: 120 / 90 for renewals, 60 / 45 for remarketing preparation', JSON.stringify(windowsFrom(null, null)) === JSON.stringify({ renewalOpens: 120, renewalDue: 90, prepOpens: 60, prepDue: 45 })
    && DEFAULT_WINDOWS.renewalOpens === 120 && DEFAULT_WINDOWS.prepDue === 45);
  const w = windowsFrom(t({ opensDaysBeforeExpiration: 150, dueDaysBeforeExpiration: 100 }), t({ opensDaysBeforeExpiration: 70, dueDaysBeforeExpiration: 50 }));
  ok('the targets\' opening and due days', w.renewalOpens === 150 && w.renewalDue === 100 && w.prepOpens === 70 && w.prepDue === 50, JSON.stringify(w));
  ok('a target with no opening day opens on its due day', windowsFrom(t({ dueDaysBeforeExpiration: 100 }), null).renewalOpens === 100);
  ok('a business-time target: the defaults', windowsFrom(t({ kind: 'BUSINESS_TIME', dueDaysBeforeExpiration: null }), null).renewalOpens === 120);
  const now = new Date('2026-12-09T12:00:00Z');
  const exp = (days: number) => new Date(now.getTime() + days * DAY);
  ok('in the window: on the opening day, and up to just before the due day', inWindow(exp(120), now, 120, 90) && inWindow(exp(91), now, 120, 90) && inWindow(exp(90.01), now, 120, 90));
  ok('not before it opens, nor once its due day has come', !inWindow(exp(120.01), now, 120, 90) && !inWindow(exp(90), now, 120, 90) && !inWindow(exp(30), now, 120, 90));

  console.log('Titles and history');
  ok('the account, line and policy number', renewalTitle('Acme Trucking', { lineOfBusiness: 'General Liability', policyNumber: 'GL-1001' }) === 'Renewal: Acme Trucking, General Liability (GL-1001)');
  ok('what is known, and clipped', renewalTitle('Acme', { lineOfBusiness: null, policyNumber: null }) === 'Renewal: Acme' && renewalTitle('x'.repeat(300), { lineOfBusiness: null, policyNumber: null }).length === 200);
  const e = (details: Record<string, unknown>) => ({ id: 'x', kind: 'CREATED', visibility: 'AGENCY', actorName: null, body: null, fromStatus: null, toStatus: null, details, createdAt: '' }) as unknown as StaffEvent;
  ok('"Opened automatically", "Added automatically", else as before', eventTitle(e({ automatic: 'renewal' })) === 'Opened automatically: the policy nears expiration'
    && eventTitle(e({ automatic: 'renewal_prep' })) === 'Added automatically: the remarketing window opened' && eventTitle(e({})) === 'Request filed');

  console.log('The notification');
  const k = NOTIFICATION_KINDS.RENEWAL_STARTED;
  ok('"Renewal started": the agency\'s, under Requests, by email and in-app, not financial, can be turned off', k.side === 'AGENCY' && k.group === 'Requests' && k.email && k.inApp && !k.financial && !k.mandatory);
  ok('never a staff kind', !eventsForSide('STAFF').includes('RENEWAL_STARTED') && eventsForSide('AGENCY').includes('RENEWAL_STARTED'));
  ok('a batch limit per run', RENEWAL_BATCH_MAX === 200);
}

(async () => {
  try {
    pureLogic();

    const mkAgency = async (n: string, deskEnabled = true) => { const a = await prisma.agency.create({ data: { name: `${TAG} ${n}`, deskEnabled } }); cleanup.agencyIds.push(a.id); return a; };
    const mkUser = async (n: string, role: UserRole, agencyId: string | null = null) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, role, agencyId, firstName: `${TAG}${n}`, lastName: 'Q', passwordHash: 'x', mustChangePassword: false } });
      cleanup.userIds.push(u.id); return u;
    };
    const A = await mkAgency('Harbor');
    const B = await mkAgency('Off');
    const C = await mkAgency('No Desk', false);
    const owner = await mkUser('owner', 'ADMIN', A.id);
    const producer = await mkUser('producer', 'AGENT', A.id);
    const am = await mkUser('am', 'ACCOUNT_MANAGER');
    const ops = await mkUser('ops', 'DESK_ADMIN');
    const va = await mkUser('va', 'DESK_VA');
    await prisma.agencyDeskAssignment.createMany({ data: [A, B, C].map((a) => ({ agencyId: a.id, primaryAmId: am.id })) });
    const scope = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sOwner, sAm, sOps, sVa] = await Promise.all([owner, am, ops, va].map(scope));
    const now = new Date();
    const exp = (days: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + days * DAY);
    const mkInsured = (agencyId: string, n: string, status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE') =>
      prisma.insuredAccount.create({ data: { agencyId, name: `${TAG} ${n}`, nameKey: `${TAG} ${n}`.toLowerCase(), status } });
    const acme = await mkInsured(A.id, 'Acme Trucking');
    const gone = await mkInsured(A.id, 'Gone', 'INACTIVE');
    const mkPolicy = (agencyId: string, insuredId: string, n: string, expirationDate: Date | null, status: 'ACTIVE' | 'CANCELLED' = 'ACTIVE') =>
      prisma.policy.create({ data: { agencyId, insuredId, policyNumber: `${TAG}-${n}`, lineOfBusiness: 'General Liability', expirationDate, status } });
    const p1 = await mkPolicy(A.id, acme.id, 'P1', exp(100));
    await mkPolicy(A.id, acme.id, 'NOTYET', exp(130));
    await mkPolicy(A.id, acme.id, 'LATE', exp(80));
    await mkPolicy(A.id, acme.id, 'CANCELLED', exp(100), 'CANCELLED');
    await mkPolicy(A.id, gone.id, 'INACTIVE', exp(100));
    await mkPolicy(A.id, acme.id, 'NOEXP', null);
    const pManual = await mkPolicy(A.id, acme.id, 'MANUAL', exp(105));
    const insuredB = await mkInsured(B.id, 'Bee');
    await mkPolicy(B.id, insuredB.id, 'B', exp(100));
    const insuredC = await mkInsured(C.id, 'Cee');
    await mkPolicy(C.id, insuredC.id, 'C', exp(100));
    const manual = await submitTask(prisma, sOwner, { type: 'RENEWAL', title: `${TAG} our own renewal`, insuredId: acme.id, policyId: pManual.id }) as Json;
    const run = (when = new Date()) => runRenewalJob(prisma, { now: when, agencyIds: cleanup.agencyIds, jobId: JOB });
    const autoTasks = (agencyId: string) => prisma.task.findMany({ where: { agencyId, source: 'SYSTEM' }, orderBy: { reference: 'asc' } });

    console.log('The switch');
    ok('off by default', (await getAgencySetup(prisma, sOps, A.id)).autoRenewals === false);
    const nothing = await run();
    ok('while off, nothing is opened', nothing.agencies === 0 && nothing.renewals === 0 && (await autoTasks(A.id)).length === 0, JSON.stringify(nothing));
    ok('an Account Manager or VA can\'t turn it on', (await refusal(() => updateAgencySetup(prisma, sVa, A.id, { autoRenewals: true })))?.status === 403
      && (await refusal(() => updateAgencySetup(prisma, sOwner, A.id, { autoRenewals: true })))?.status === 403);
    ok('only true or false', (await refusal(() => updateAgencySetup(prisma, sOps, A.id, { autoRenewals: 'yes' as unknown as boolean })))?.status === 400);
    const saved = await updateAgencySetup(prisma, sOps, A.id, { autoRenewals: true });
    ok('an Operations Manager turns it on', saved.setup.autoRenewals === true);
    const audit = await prisma.deskAuditLog.findFirst({ where: { action: 'agency.desk_updated', entityId: A.id }, orderBy: { createdAt: 'desc' } });
    ok('audited', JSON.stringify((audit?.metadata as Json)?.autoRenewals) === '{"from":false,"to":true}' && audit?.actorId === ops.id, JSON.stringify(audit?.metadata));
    await updateAgencySetup(prisma, sOps, C.id, { autoRenewals: true });

    console.log('Renewal requests');
    take();
    const r1 = await run();
    ok('one opened: the policy 100 days out; the one filed already counted as filed', r1.agencies === 1 && r1.renewals === 1 && r1.alreadyFiled === 1 && r1.failed === 0, JSON.stringify(r1));
    const [renewal] = await autoTasks(A.id);
    ok('for that policy and account', renewal?.policyId === p1.id && renewal.insuredId === acme.id && renewal.type === 'RENEWAL' && !renewal.parentTaskId);
    ok('titled with the account, line and policy number', renewal?.title === `Renewal: ${TAG} Acme Trucking, General Liability (${TAG}-P1)`, renewal?.title);
    ok('made by The Desk: no person', renewal?.source === 'SYSTEM' && renewal.createdById === null);
    const target = renewal?.slaTarget as Json;
    ok('due by the renewal target, from the expiration', target?.kind === 'BEFORE_EXPIRATION' && !!renewal?.dueAt && renewal.dueAt.getTime() <= p1.expirationDate!.getTime() - 89 * DAY && renewal.dueAt.getTime() > p1.expirationDate!.getTime() - 93 * DAY, `${renewal?.dueAt?.toISOString()} ${JSON.stringify(target)}`);
    ok('with its Account Manager, and billable like any renewal', renewal?.amId === am.id && renewal.nonBillable !== true);
    ok('the description says when the policy expires', !!renewal?.description?.startsWith('Opened automatically: this policy expires on '));
    const created = await prisma.taskEvent.findFirst({ where: { taskId: renewal?.id, kind: 'CREATED' } });
    ok('its history: by nobody, automatic, shown to the agency', created?.actorId === null && (created?.metadata as Json)?.automatic === 'renewal' && created.visibility === 'AGENCY');
    const createdAudit = await prisma.deskAuditLog.findFirst({ where: { action: 'task.created', entityId: renewal?.id } });
    ok('audited with no actor', !!createdAudit && createdAudit.actorId === null && (createdAudit.metadata as Json)?.automatic === 'renewal');
    const claim = await prisma.deskAutoTaskClaim.findFirst({ where: { policyId: p1.id, kind: 'RENEWAL' } });
    ok('claimed for this policy\'s term', claim?.taskId === renewal?.id && claim.expiration.getTime() === p1.expirationDate!.getTime());

    console.log('Who is told');
    const mails = take();
    const ownerItem = await prisma.deskInboxItem.findFirst({ where: { recipientId: owner.id, event: 'RENEWAL_STARTED' } });
    ok('the agency\'s Owner / Admin: "Renewal started", linking to the request', ownerItem?.headline === `Renewal started: request #${renewal?.reference}` && ownerItem.link === `/desk/requests/${renewal?.id}`);
    ok('…without the title or policy', !ownerItem?.detail.includes('Acme') && !mails.some((m) => `${m.subject} ${m.html}`.includes(`${TAG}-P1`) || `${m.subject} ${m.html}`.includes('Acme Trucking')));
    const amItem = await prisma.deskInboxItem.findFirst({ where: { recipientId: am.id, taskId: renewal?.id } });
    ok('the Account Manager: "Renewal request #N opened"', amItem?.event === 'REQUEST_RECEIVED' && amItem.headline.startsWith(`Renewal request #${renewal?.reference} opened for `));
    ok('emailed to both, nobody else', mails.map((m) => m.to).sort().join() === [owner.email, am.email].sort().join(), mails.map((m) => m.to).join());
    ok('the producer isn\'t told', (await prisma.deskInboxItem.count({ where: { recipientId: producer.id } })) === 0);
    const detail = await getTaskDetail(prisma, sOwner, renewal!.id) as Json;
    ok('the agency sees it as its own request', detail?.id === renewal?.id && detail.title === renewal?.title);

    console.log('Never twice');
    const r2 = await run();
    ok('run again: nothing new', r2.renewals === 0 && (await autoTasks(A.id)).length === 1);
    const p8 = await mkPolicy(A.id, acme.id, 'P8', exp(110));
    const [c1, c2] = await Promise.all([run(), run()]);
    ok('two runs at once: one request', c1.renewals + c2.renewals === 1 && (await prisma.task.count({ where: { policyId: p8.id } })) === 1, JSON.stringify([c1, c2]));
    const p8task = await prisma.task.findFirstOrThrow({ where: { policyId: p8.id } });
    await setTaskStatus(prisma, sAm, p8task.id, { status: 'CANCELLED', reason: `${TAG} not renewing` });
    ok('cancelled: not opened again', (await run()).renewals === 0 && (await prisma.task.count({ where: { policyId: p8.id } })) === 1);
    ok('another agency with it off, or without The Desk: nothing', (await autoTasks(B.id)).length === 0 && (await autoTasks(C.id)).length === 0);

    console.log('Remarketing preparation');
    // A renewal filed by hand and cancelled, for a policy reaching the window with P1.
    const pClosed = await mkPolicy(A.id, acme.id, 'CLOSED', p1.expirationDate);
    const closed = await submitTask(prisma, sOwner, { type: 'RENEWAL', title: `${TAG} cancelled renewal`, insuredId: acme.id, policyId: pClosed.id }) as Json;
    await setTaskStatus(prisma, sAm, closed.id, { status: 'CANCELLED', reason: `${TAG} lost the account` });
    take();
    const before = await run(new Date(p1.expirationDate!.getTime() - 61 * DAY));
    ok('not before 60 days', before.preparations === 0);
    const at = new Date(p1.expirationDate!.getTime() - 55 * DAY);
    take();
    const r3 = await run(at);
    const preps = await prisma.task.findMany({ where: { agencyId: A.id, type: 'REMARKETING', parentTaskId: { not: null } }, orderBy: { reference: 'asc' } });
    ok('55 days before: one under the automatic renewal and one under the one filed by hand', r3.preparations === 2 && r3.failed === 0 && preps.map((p) => p.parentTaskId).sort().join() === [renewal!.id, manual.id].sort().join(), JSON.stringify(r3));
    const prep = preps.find((p) => p.parentTaskId === renewal?.id)!;
    ok(`"${PREP_TITLE}", a subtask by nobody`, prep?.title === PREP_TITLE && prep.source === 'SYSTEM' && prep.createdById === null && prep.policyId === p1.id);
    ok('never billed, so no remarketing credit is used', prep?.nonBillable === true && !prep.creditsReserved && !prep.creditsUsed);
    ok('due by the remarketing target (45 days before)', (prep?.slaTarget as Json)?.kind === 'BEFORE_EXPIRATION' && !!prep.dueAt && prep.dueAt.getTime() <= p1.expirationDate!.getTime() - 45 * DAY + DAY && prep.dueAt.getTime() > p1.expirationDate!.getTime() - 48 * DAY, prep?.dueAt?.toISOString());
    const sub = await prisma.taskEvent.findFirst({ where: { taskId: renewal?.id, kind: 'SUBTASK_CREATED' } });
    ok('the renewal\'s history records it, by nobody', sub?.actorId === null && (sub?.metadata as Json)?.subtaskId === prep?.id && (sub?.metadata as Json)?.automatic === 'renewal_prep');
    ok('nobody is emailed about it', r3.renewals === 0 && take().length === 0, JSON.stringify(r3));
    ok('run again: no second one', (await run(at)).preparations === 0);
    ok('none under a cancelled renewal, even in its window', !preps.some((p) => p.parentTaskId === p8task.id || p.parentTaskId === closed.id)
      && (await prisma.deskAutoTaskClaim.count({ where: { policyId: pClosed.id } })) === 0);
    const agencyView = JSON.stringify(await getTaskDetail(prisma, sOwner, renewal!.id));
    ok('the agency never sees it', !agencyView.includes(PREP_TITLE));

    console.log('The run record and the scheduler');
    const record = await prisma.deskJobRun.findUnique({ where: { id: JOB } });
    ok('each run is recorded, counts only', !!record && typeof (record.result as Json)?.renewals === 'number' && record.error === null);
    const cron = read('app/api/desk/cron/alerts/route.ts');
    ok('the scheduled check runs it, for every agency', cron.includes('const renewals = await runRenewalJob(prisma);') && cron.includes('renewals }'));
    const timer = read('instrumentation.ts');
    ok('the in-app timer (what the live site uses), in its own try, after the credits', /runCreditJob\(prisma\)[\s\S]*\}\s*try \{[\s\S]*runRenewalJob\(prisma\)/.test(timer) && timer.includes("import('./lib/desk/renewals')"));
    ok('and the one-off script', read('script/desk-alert-check.ts').includes('await runRenewalJob(prisma)') && read('script/desk-alert-check.ts').includes('r.renewals.failed'));

    console.log('Screens');
    const form = read('app/components/desk/admin/AgencySetupForm.tsx');
    ok('Desk setup has the switch', form.includes('data-testid="desk-auto-renewals"') && form.includes('autoRenewals: f.autoRenewals'));
  } catch (err) {
    fail++;
    console.error(err);
  } finally {
    await wipe();
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();
