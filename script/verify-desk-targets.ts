/**
 * Module 62: the client's targets, follow-ups while waiting, and the context
 * shown beside a waiting status.
 *
 *   npx tsx script/verify-desk-targets.ts
 *
 * The client's 17 internal targets (18 rows: AMS entry and policy updates,
 * and submissions and new business, share one each; the loss-run follow-up
 * rides on the loss-run row) and the seed adding only what is missing, never
 * changing an admin's own; the target editor's follow-up field (1 to 30
 * business days, or none) and how a target reads; the follow-up date (set on
 * starting to wait on the carrier or insured, kept between them, cleared on
 * leaving, never for waiting on the agency or a target without follow-ups);
 * the reminders (to whoever has the request, else its Account Manager, once
 * each even with two checks at once, with history and the next date; none
 * when notifications are off; limited to the agencies given; stopping when
 * the target stops asking; part of the alert check); total time open and the
 * policy expiration beside a waiting status; never shown to the agency; the
 * screens. With temporary agencies, people, pods, requests and targets, all
 * removed at the end. No email is sent: a stand-in sender takes them.
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import type { Prisma, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { DeskAccessError, resolveDeskScope, type DeskScope } from '../lib/desk/access';
import { getTaskDetail, listTasks, setTaskAssignee, setTaskStatus, submitTask } from '../lib/desk/task-api';
import { setNotificationSender } from '../lib/desk/notifications';
import { NOTIFICATION_KINDS, eventsForSide } from '../lib/desk/notification-catalogue';
import { setPreference } from '../lib/desk/inbox';
import { removeTarget, saveTarget } from '../lib/desk/routing-admin';
import { describeTarget, MAX_FOLLOW_UP_DAYS, validateTarget } from '../lib/desk/service-levels';
import { DEFAULT_SERVICE_LEVELS, ensureDeskDefaults } from '../lib/desk/defaults';
import { CHASING_STATUSES, FOLLOW_UP_BATCH_MAX, runFollowUpReminders } from '../lib/desk/chasing';
import { runAlertCheck } from '../lib/desk/alerts';
import { waitingContext } from '../lib/desk/queue-view';
import { eventLines, eventTitle, type StaffEvent } from '../lib/desk/task-workspace';
import { addBusinessDays, loadBusinessCalendar } from '../lib/desk/business-time';

// Belt and braces: nothing here may reach a real inbox.
process.env.RESEND_API_KEY = '';
delete process.env.DESK_EMAIL_NOTIFICATIONS;

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail ? `  [${detail}]` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};

const TAG = `m62test${Date.now()}`;
const JOB = `${TAG}-alerts`;
const cleanup = { agencyIds: [] as string[], userIds: [] as string[], podIds: [] as string[], targetIds: [] as string[] };
// Desk-wide targets taken out for a seed test, put back however the run ends.
let parkedTargets: Prisma.ServiceLevelTargetCreateManyInput[] = [];
const read = (p: string) => readFileSync(p, 'utf8');
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Mail { to: string; subject: string; html: string; text?: string }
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
  await prisma.deskNotificationPreference.deleteMany({ where: { userId } });
  await prisma.taskEvent.deleteMany({ where: { agencyId } });
  await prisma.task.deleteMany({ where: { agencyId, parentTaskId: { not: null } } });
  await prisma.task.deleteMany({ where: { agencyId } });
  await prisma.serviceLevelTarget.deleteMany({ where: { OR: [{ agencyId }, { id: { in: cleanup.targetIds } }] } });
  if (parkedTargets.length) { await prisma.serviceLevelTarget.createMany({ data: parkedTargets }); parkedTargets = []; }
  await prisma.policy.deleteMany({ where: { agencyId } });
  await prisma.insuredAccount.deleteMany({ where: { agencyId } });
  await prisma.agencyPodAccess.deleteMany({ where: { OR: [{ agencyId }, { podId: { in: cleanup.podIds } }] } });
  await prisma.podMember.deleteMany({ where: { podId: { in: cleanup.podIds } } });
  await prisma.pod.deleteMany({ where: { id: { in: cleanup.podIds } } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskJobRun.deleteMany({ where: { id: { startsWith: TAG } } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: userId }] } });
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
}

function pureLogic() {
  console.log('The client\'s targets');
  const d = (type: string, complexity: string | null = null) => DEFAULT_SERVICE_LEVELS.find((t) => t.taskType === type && t.complexity === complexity);
  ok('18 rows: the first eleven and the seven received on 24 November', DEFAULT_SERVICE_LEVELS.length === 18);
  ok('no type and complexity twice', new Set(DEFAULT_SERVICE_LEVELS.map((t) => `${t.taskType}/${t.complexity}`)).size === 18);
  const bh = (t: Json) => t?.kind === 'BUSINESS_TIME' ? (t.businessHours ? `${t.businessHours}h` : `${t.businessDays}d`) : null;
  ok('ACORD: 1 business day', bh(d('ACORD')) === '1d');
  ok('loss runs: sent within 4 business hours, then a follow-up every 3 business days', bh(d('LOSS_RUNS')) === '4h' && d('LOSS_RUNS')?.followUpBusinessDays === 3);
  ok('proposals: standard 1 day, complex 2', bh(d('PROPOSAL_PREP', 'STANDARD')) === '1d' && bh(d('PROPOSAL_PREP', 'COMPLEX')) === '2d');
  ok('QA review: standard 4 hours, complex 1 day', bh(d('QA_REVIEW', 'STANDARD')) === '4h' && bh(d('QA_REVIEW', 'COMPLEX')) === '1d');
  ok('other work: 2 business days', bh(d('OTHER')) === '2d');
  ok('the first eleven unchanged (COI 4h/1d, endorsements 2d/3d, renewal 90–120, remarketing 45–60)',
    bh(d('COI', 'STANDARD')) === '4h' && bh(d('COI', 'COMPLEX')) === '1d' && bh(d('ENDORSEMENT', 'STANDARD')) === '2d' && bh(d('ENDORSEMENT', 'COMPLEX')) === '3d'
    && (d('RENEWAL') as Json)?.dueDaysBeforeExpiration === 90 && (d('RENEWAL') as Json)?.opensDaysBeforeExpiration === 120
    && (d('REMARKETING') as Json)?.dueDaysBeforeExpiration === 45 && (d('REMARKETING') as Json)?.opensDaysBeforeExpiration === 60);
  ok('only loss runs follow up', DEFAULT_SERVICE_LEVELS.filter((t) => t.followUpBusinessDays).map((t) => t.taskType).join() === 'LOSS_RUNS');
  ok('every default is a valid target', DEFAULT_SERVICE_LEVELS.every((t) => validateTarget({
    kind: t.kind, businessHours: (t as Json).businessHours ?? null, businessDays: (t as Json).businessDays ?? null,
    opensDaysBeforeExpiration: (t as Json).opensDaysBeforeExpiration ?? null, dueDaysBeforeExpiration: (t as Json).dueDaysBeforeExpiration ?? null, followUpBusinessDays: t.followUpBusinessDays ?? null,
  }) === null));

  console.log('How a target reads');
  const base = { kind: 'BUSINESS_TIME' as const, businessHours: 4, businessDays: null, opensDaysBeforeExpiration: null, dueDaysBeforeExpiration: null };
  ok('with follow-ups', describeTarget({ ...base, followUpBusinessDays: 3 }) === '4 business hours; follow up every 3 business days while waiting', describeTarget({ ...base, followUpBusinessDays: 3 }));
  ok('one day, singular', describeTarget({ ...base, followUpBusinessDays: 1 }).endsWith('follow up every 1 business day while waiting'));
  ok('without, as before', describeTarget({ ...base, followUpBusinessDays: null }) === '4 business hours' && describeTarget(base as Json) === '4 business hours');
  ok('an expiration target can follow up too', describeTarget({ kind: 'BEFORE_EXPIRATION', businessHours: null, businessDays: null, opensDaysBeforeExpiration: 60, dueDaysBeforeExpiration: 45, followUpBusinessDays: 5 })
    === 'due 45 days before expiration (opens at 60); follow up every 5 business days while waiting');

  console.log('Checking a target');
  ok('follow-ups from 1 to 30 business days', validateTarget({ ...base, followUpBusinessDays: 1 }) === null && validateTarget({ ...base, followUpBusinessDays: MAX_FOLLOW_UP_DAYS }) === null && MAX_FOLLOW_UP_DAYS === 30);
  const msg = 'Follow-ups must be every 1 to 30 business days, or none.';
  ok('not 0, 31, a fraction or a negative', [0, 31, 2.5, -3].every((n) => validateTarget({ ...base, followUpBusinessDays: n }) === msg));
  ok('none is fine', validateTarget({ ...base, followUpBusinessDays: null }) === null);

  console.log('Beside a waiting status');
  const now = new Date('2026-12-09T15:00:00Z');
  const t = (extra: object = {}) => ({ waitingSince: '2026-12-08T15:00:00Z', createdAt: '2026-12-04T15:00:00Z', status: 'WAITING_ON_CARRIER' as const, ...extra });
  const w = waitingContext(t({ policy: { expirationDate: '2027-01-05T00:00:00Z' }, followUpDueAt: '2026-12-11T15:00:00Z' }), now);
  ok('total time open, waiting included (received 5 days ago)', w?.open === 'Open 5 days in all', w?.open);
  ok('the policy expiration, with how far off', w?.policy === 'Policy expires Jan 5, 2027 (in 27 days)' && w.policyTone === 'soon', `${w?.policy} ${w?.policyTone}`);
  ok('the next follow-up', w?.followUp === 'Next follow-up in 2 days', w?.followUp);
  const far = waitingContext(t({ policy: { expirationDate: '2027-06-30T00:00:00Z' } }), now);
  ok('over 30 days off: plain; no follow-up: none said', far?.policyTone === 'normal' && far.policy?.startsWith('Policy expires Jun 30, 2027 (in ') === true && far.followUp === null);
  ok('expired', waitingContext(t({ policy: { expirationDate: '2026-12-01T00:00:00Z' } }), now)?.policy === 'Policy expired Dec 1, 2026'
    && waitingContext(t({ policy: { expirationDate: '2026-12-01T00:00:00Z' } }), now)?.policyTone === 'expired');
  ok('today and tomorrow', waitingContext(t({ policy: { expirationDate: '2026-12-09T00:00:00Z' } }), now)?.policy === 'Policy expires Dec 9, 2026 (today)'
    && waitingContext(t({ policy: { expirationDate: '2026-12-10T00:00:00Z' } }), now)?.policy === 'Policy expires Dec 10, 2026 (tomorrow)');
  ok('a calendar date, not shifted by time zone', waitingContext(t({ policy: { expirationDate: '2027-01-05T23:30:00Z' } }), now)?.policy === 'Policy expires Jan 5, 2027 (in 27 days)');
  ok('no policy: nothing about one', waitingContext(t({ policy: null }), now)?.policy === null && waitingContext(t(), now)?.policyTone === null);
  ok('a follow-up that has come due', waitingContext(t({ followUpDueAt: '2026-12-09T14:00:00Z' }), now)?.followUp === 'Follow-up due now');
  ok('waiting on the agency counts too', waitingContext(t({ status: 'WAITING_ON_AGENCY' }), now)?.open === 'Open 5 days in all');
  ok('nothing when not waiting, or closed', waitingContext(t({ waitingSince: null, status: 'IN_PROGRESS' }), now) === null
    && waitingContext(t({ status: 'COMPLETED' }), now) === null && waitingContext(t({ status: 'CANCELLED' }), now) === null);

  console.log('History');
  const e = (details: Record<string, unknown>) => ({ id: 'x', kind: 'FOLLOW_UP_DUE', visibility: 'INTERNAL', actorName: null, body: null, fromStatus: null, toStatus: null, details, createdAt: '' }) as unknown as StaffEvent;
  ok('"Follow-up due with the carrier" / "…the insured"', eventTitle(e({ status: 'WAITING_ON_CARRIER' })) === 'Follow-up due with the carrier' && eventTitle(e({ status: 'WAITING_ON_INSURED' })) === 'Follow-up due with the insured');
  ok('with how long it has waited and the next reminder', eventLines(e({ waitedBusinessDays: 3, nextAt: '2026-12-14T15:00:00Z' })).join('|') === 'Waiting 3 business days so far|Next reminder Dec 14', eventLines(e({ waitedBusinessDays: 3, nextAt: '2026-12-14T15:00:00Z' })).join('|'));
  ok('one day, singular; nothing known, nothing said', eventLines(e({ waitedBusinessDays: 1 })).join() === 'Waiting 1 business day so far' && eventLines(e({})).length === 0);

  console.log('The notification');
  const k = NOTIFICATION_KINDS.FOLLOW_UP_DUE;
  ok('a staff kind under Deadlines, by email and in-app, which people may turn off', k.side === 'STAFF' && k.group === 'Deadlines' && k.email && k.inApp && !k.mandatory);
  ok('never an agency kind', !eventsForSide('AGENCY').includes('FOLLOW_UP_DUE') && eventsForSide('STAFF').includes('FOLLOW_UP_DUE'));
  ok('chasing means the carrier or the insured, not the agency', CHASING_STATUSES.join() === 'WAITING_ON_CARRIER,WAITING_ON_INSURED' && FOLLOW_UP_BATCH_MAX > 0);
}

(async () => {
  try {
    pureLogic();

    const mkAgency = async (n: string) => { const a = await prisma.agency.create({ data: { name: `${TAG} ${n}`, deskEnabled: true } }); cleanup.agencyIds.push(a.id); return a; };
    const mkUser = async (n: string, role: UserRole, agencyId: string | null = null) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, role, agencyId, firstName: `${TAG}${n}`, lastName: 'Q', passwordHash: 'x', mustChangePassword: false } });
      cleanup.userIds.push(u.id); return u;
    };
    const A = await mkAgency('Harbor');
    const B = await mkAgency('Other');
    const owner = await mkUser('owner', 'ADMIN', A.id);
    const ownerB = await mkUser('ownerb', 'ADMIN', B.id);
    const am = await mkUser('am', 'ACCOUNT_MANAGER');
    const ops = await mkUser('ops', 'DESK_ADMIN');
    const va = await mkUser('va', 'DESK_VA');
    await prisma.agencyDeskAssignment.createMany({ data: [{ agencyId: A.id, primaryAmId: am.id }, { agencyId: B.id, primaryAmId: am.id }] });
    const pod = await prisma.pod.create({ data: { code: TAG, name: `${TAG} Pod` } }); cleanup.podIds.push(pod.id);
    await prisma.podMember.create({ data: { podId: pod.id, userId: va.id } });
    await prisma.agencyPodAccess.createMany({ data: [{ agencyId: A.id, podId: pod.id }, { agencyId: B.id, podId: pod.id }] });
    const scope = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sOwner, sOwnerB, sAm, sOps, sVa] = await Promise.all([owner, ownerB, am, ops, va].map(scope));
    const cal = await loadBusinessCalendar(prisma);
    const row = (id: string) => prisma.task.findUniqueOrThrow({ where: { id } });

    const insured = await prisma.insuredAccount.create({ data: { agencyId: A.id, name: `${TAG} Acme`, nameKey: `${TAG} acme` } });
    const policy = await prisma.policy.create({ data: { agencyId: A.id, insuredId: insured.id, policyNumber: `${TAG}-GL`, expirationDate: new Date('2027-01-05T00:00:00Z') } });

    console.log('The target editor');
    const targetFor = (agencyId: string, extra: object = {}) => saveTarget(prisma, sOps, { taskType: 'LOSS_RUNS', agencyId, kind: 'BUSINESS_TIME', businessHours: 4, followUpBusinessDays: 3, ...extra });
    for (const [bad, why] of [[0, 'zero'], [31, '31'], [2.5, 'a fraction'], ['3', 'text']] as const) {
      const r = await refusal(() => targetFor(A.id, { followUpBusinessDays: bad }));
      ok(`follow-ups of ${why} are refused`, r?.status === 400 && r.message === 'Follow-up days must be a whole number from 1 to 30.', JSON.stringify(r));
    }
    ok('an Account Manager can\'t set targets', (await refusal(() => saveTarget(prisma, sAm, { taskType: 'LOSS_RUNS', agencyId: A.id, kind: 'BUSINESS_TIME', businessHours: 4, followUpBusinessDays: 3 })))?.status === 403);
    const { id: targetA } = await targetFor(A.id);
    const { id: targetB } = await targetFor(B.id);
    const savedA = await prisma.serviceLevelTarget.findUniqueOrThrow({ where: { id: targetA } });
    ok('an agreement target with follow-ups every 3 business days', savedA.followUpBusinessDays === 3 && savedA.agencyId === A.id && savedA.businessHours === 4);
    const audit = await prisma.deskAuditLog.findFirst({ where: { action: 'service_level.changed', entityId: targetA } });
    ok('audited, with the follow-up', (audit?.metadata as Json)?.to === '4 business hours; follow up every 3 business days while waiting', JSON.stringify(audit?.metadata));
    await saveTarget(prisma, sOps, { id: targetA, kind: 'BUSINESS_TIME', businessHours: 4, followUpBusinessDays: '' });
    ok('emptied: no follow-ups', (await prisma.serviceLevelTarget.findUniqueOrThrow({ where: { id: targetA } })).followUpBusinessDays === null);
    await saveTarget(prisma, sOps, { id: targetA, kind: 'BUSINESS_TIME', businessHours: 4, followUpBusinessDays: 3 });

    console.log('The follow-up date');
    const file = async (s: DeskScope, title: string, type = 'LOSS_RUNS', extra: object = {}) => {
      const view = await submitTask(prisma, s, { type, title: `${TAG} ${title}`, ...extra }) as Json;
      await prisma.task.update({ where: { id: view.id }, data: { podId: pod.id } });
      return view.id as string;
    };
    const status = (s: DeskScope, id: string, to: string) => setTaskStatus(prisma, s, id, { status: to, reason: `${TAG} reason` }) as Promise<Json>;
    const t1 = await file(sOwner, 'Loss runs', 'LOSS_RUNS', { insuredId: insured.id, policyId: policy.id });
    await setTaskAssignee(prisma, sVa, t1, { assigneeId: va.id });
    await status(sVa, t1, 'IN_PROGRESS');
    ok('no date while working on it', (await row(t1)).followUpDueAt === null);
    const before = new Date();
    await status(sVa, t1, 'WAITING_ON_CARRIER');
    const after = new Date();
    const due1 = (await row(t1)).followUpDueAt;
    ok('waiting on the carrier: due 3 business days on', !!due1 && due1 >= addBusinessDays(before, 3, cal) && due1 <= addBusinessDays(after, 3, cal), String(due1));
    const changed = await prisma.taskEvent.findFirst({ where: { taskId: t1, kind: 'STATUS_CHANGED', toStatus: 'WAITING_ON_CARRIER' } });
    ok('the status change records it', (changed?.metadata as Json)?.followUp?.every === 3 && (changed?.metadata as Json)?.followUp?.dueAt === due1?.toISOString(), JSON.stringify(changed?.metadata));
    await status(sVa, t1, 'WAITING_ON_INSURED');
    ok('moving to waiting on the insured keeps the date running', (await row(t1)).followUpDueAt?.getTime() === due1?.getTime());

    const staffList = await listTasks(prisma, sVa, { agencyId: A.id, pageSize: 100 }) as Json;
    const listed = staffList.rows?.find((t: Json) => t.id === t1);
    ok('the staff list has the date, when it was received, and the policy\'s expiration', !!listed && new Date(listed.followUpDueAt).getTime() === due1?.getTime()
      && !!listed.createdAt && new Date(listed.policy?.expirationDate).toISOString() === '2027-01-05T00:00:00.000Z', JSON.stringify(listed && { f: listed.followUpDueAt, p: listed.policy }));
    const context = waitingContext(listed, new Date());
    ok('…so it shows total time open, the expiration and the next follow-up', !!context?.open.startsWith('Open ') && !!context.policy?.startsWith('Policy expires Jan 5, 2027') && !!context.followUp?.startsWith('Next follow-up in '), JSON.stringify(context));
    const agencyView = JSON.stringify(await getTaskDetail(prisma, sOwner, t1));
    ok('the agency never sees it', !agencyView.includes('followUpDueAt') && !agencyView.includes('FOLLOW_UP'));

    const t2 = await file(sOwner, 'Back to work');
    await setTaskAssignee(prisma, sVa, t2, { assigneeId: va.id });
    await status(sVa, t2, 'WAITING_ON_INSURED');
    ok('waiting on the insured from the start: set too', !!(await row(t2)).followUpDueAt);
    await status(sVa, t2, 'IN_PROGRESS');
    ok('back to work: cleared', (await row(t2)).followUpDueAt === null);
    const leftEvent = await prisma.taskEvent.findFirst({ where: { taskId: t2, kind: 'STATUS_CHANGED', toStatus: 'IN_PROGRESS' }, orderBy: { createdAt: 'desc' } });
    ok('…and nothing claimed about a follow-up then', !(leftEvent?.metadata as Json)?.followUp);
    await status(sVa, t2, 'WAITING_ON_AGENCY');
    ok('waiting on the agency: no follow-up (theirs to answer)', (await row(t2)).followUpDueAt === null);
    await status(sVa, t2, 'WAITING_ON_CARRIER');
    ok('from the agency to the carrier: set', !!(await row(t2)).followUpDueAt);
    await status(sVa, t2, 'WAITING_ON_AGENCY');
    ok('from the carrier to the agency: cleared', (await row(t2)).followUpDueAt === null);

    const coi = await file(sOwner, 'Certificate', 'COI');
    await setTaskAssignee(prisma, sVa, coi, { assigneeId: va.id });
    await status(sVa, coi, 'WAITING_ON_CARRIER');
    ok('a type whose target has no follow-ups: none', (await row(coi)).followUpDueAt === null);

    console.log('Reminders');
    take();
    const t1Row = await row(t1);
    const at = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000);
    const remind = (now: Date, agencyIds = [A.id]) => runFollowUpReminders(prisma, { now, agencyIds });
    const early = await remind(at(due1!, -1));
    ok('not before it is due', early.due === 0 && early.reminded === 0 && take().length === 0);
    const runAt = at(due1!, 1);
    const r1 = await remind(runAt);
    ok('due: one reminder', r1.due === 1 && r1.reminded === 1 && r1.failed === 0, JSON.stringify(r1));
    const mails = take();
    ok('emailed to whoever has the request, not the Account Manager', mails.map((m) => m.to).join() === va.email, mails.map((m) => m.to).join());
    ok('"Follow up on request #N", naming the insured', mails[0]?.subject.includes(`Follow up on request #${t1Row.reference}`) === true && /waiting on the insured/.test(mails[0]?.html ?? ''), mails[0]?.subject);
    const [item] = await prisma.deskInboxItem.findMany({ where: { recipientId: va.id, event: 'FOLLOW_UP_DUE' } });
    ok('and in-app, linking to the staff workspace', item?.headline === `Follow up on request #${t1Row.reference}` && item.link === `/desk-ops/tasks/${t1}` && item.taskId === t1);
    const next1 = (await row(t1)).followUpDueAt;
    ok('the next one is 3 business days on', next1?.getTime() === addBusinessDays(runAt, 3, cal).getTime(), String(next1));
    const ev = await prisma.taskEvent.findFirst({ where: { taskId: t1, kind: 'FOLLOW_UP_DUE' } });
    const meta = ev?.metadata as Json;
    ok('internal history, by nobody, with what it waits on, how long, and the next date', ev?.visibility === 'INTERNAL' && ev.actorId === null && meta?.status === 'WAITING_ON_INSURED'
      && meta.every === 3 && meta.nextAt === next1?.toISOString() && typeof meta.waitedBusinessDays === 'number', JSON.stringify(meta));
    ok('again at the same time: nothing more', (await remind(runAt)).reminded === 0 && take().length === 0);

    const runAt2 = at(next1!, 1);
    const [p1, p2] = await Promise.all([remind(runAt2), remind(runAt2)]);
    ok('two checks at once: sent once', p1.reminded + p2.reminded === 1 && take().length === 1, JSON.stringify([p1, p2]));
    ok('two reminders in the history now', (await prisma.taskEvent.count({ where: { taskId: t1, kind: 'FOLLOW_UP_DUE' } })) === 2);

    console.log('Nobody has it');
    const t3 = await file(sOwner, 'Unassigned');
    await prisma.task.update({ where: { id: t3 }, data: { status: 'WAITING_ON_CARRIER', slaPausedAt: new Date(), followUpDueAt: new Date(Date.now() - 60_000) } });
    take();
    const r3 = await remind(new Date());
    ok('the Account Manager is told', r3.reminded === 1 && take().map((m) => m.to).join() === am.email);

    console.log('Turned off, and preferences');
    await prisma.task.update({ where: { id: t3 }, data: { followUpDueAt: new Date(Date.now() - 60_000) } });
    const dueBefore = (await row(t3)).followUpDueAt;
    process.env.DESK_EMAIL_NOTIFICATIONS = 'off';
    const off = await remind(new Date());
    delete process.env.DESK_EMAIL_NOTIFICATIONS;
    ok('notifications off: nothing sent, and the date is left for later', off.due === 0 && off.reminded === 0 && (await row(t3)).followUpDueAt?.getTime() === dueBefore?.getTime());
    await setPreference(prisma, sAm, { event: 'FOLLOW_UP_DUE', email: false, inApp: true });
    take();
    const itemsBefore = await prisma.deskInboxItem.count({ where: { recipientId: am.id, event: 'FOLLOW_UP_DUE' } });
    await remind(new Date());
    ok('email turned off: in-app only', take().length === 0 && (await prisma.deskInboxItem.count({ where: { recipientId: am.id, event: 'FOLLOW_UP_DUE' } })) === itemsBefore + 1);

    console.log('Only the agencies given');
    const tB = await file(sOwnerB, 'Other agency');
    await prisma.task.update({ where: { id: tB }, data: { status: 'WAITING_ON_CARRIER', slaPausedAt: new Date(), followUpDueAt: new Date(Date.now() - 60_000) } });
    // A follow-up date stored as empty (left by an earlier wait) is not "due".
    const tEmpty = await file(sOwner, 'Empty date');
    await prisma.task.update({ where: { id: tEmpty }, data: { status: 'WAITING_ON_CARRIER', slaPausedAt: new Date(), followUpDueAt: null } });
    const scoped = await remind(new Date(), [A.id]);
    ok('another agency\'s is left alone, and an empty date is not due', scoped.due === 0 && (await prisma.taskEvent.count({ where: { taskId: tB, kind: 'FOLLOW_UP_DUE' } })) === 0);

    console.log('Part of the alert check');
    take();
    const check = await runAlertCheck(prisma, { now: new Date(), agencyIds: [B.id], jobId: JOB });
    ok('the scheduled check sends them too', check.followUps === 1 && check.failed === 0 && (await prisma.taskEvent.count({ where: { taskId: tB, kind: 'FOLLOW_UP_DUE' } })) === 1, JSON.stringify(check));
    ok('a check from the host\'s scheduler is not limited', read('lib/desk/alerts.ts').includes('runFollowUpReminders(db, { now, agencyIds: opts.agencyIds })'));

    console.log('When the target stops asking');
    await saveTarget(prisma, sOps, { id: targetA, kind: 'BUSINESS_TIME', businessHours: 4, followUpBusinessDays: null });
    await prisma.task.update({ where: { id: t1 }, data: { followUpDueAt: new Date(Date.now() - 60_000) } });
    const before1 = await prisma.taskEvent.count({ where: { taskId: t1, kind: 'FOLLOW_UP_DUE' } });
    take();
    const stopped = await remind(new Date());
    ok('no reminder, no failure, and no more dates', stopped.reminded === 0 && stopped.failed === 0 && stopped.due === 1 && take().length === 0 && (await row(t1)).followUpDueAt === null
      && (await prisma.taskEvent.count({ where: { taskId: t1, kind: 'FOLLOW_UP_DUE' } })) === before1);
    await saveTarget(prisma, sOps, { id: targetA, kind: 'BUSINESS_TIME', businessHours: 4, followUpBusinessDays: 3 });

    console.log('A removed target');
    await saveTarget(prisma, sOps, { id: targetB, kind: 'BUSINESS_TIME', businessHours: 4, followUpBusinessDays: 5 });
    await removeTarget(prisma, sOps, targetB);
    const tB2 = await file(sOwnerB, 'After removal');
    await setTaskAssignee(prisma, sVa, tB2, { assigneeId: va.id });
    const bStart = new Date();
    await status(sVa, tB2, 'WAITING_ON_CARRIER');
    const tB2Due = (await row(tB2)).followUpDueAt;
    ok('its follow-ups no longer apply', !tB2Due || tB2Due.getTime() < addBusinessDays(bStart, 5, cal).getTime(), String(tB2Due));

    console.log('A request with no due date (live, 9 Dec)');
    const tNoDue = await file(sOwnerB, 'No due date');
    const tLate = await file(sOwnerB, 'Late');
    await prisma.task.update({ where: { id: tNoDue }, data: { status: 'IN_PROGRESS', dueAt: null, slaPausedAt: null } });
    await prisma.task.update({ where: { id: tLate }, data: { status: 'IN_PROGRESS', dueAt: new Date(Date.now() - 3 * 86_400_000), slaPausedAt: null } });
    const noDue = await runAlertCheck(prisma, { now: new Date(), agencyIds: [B.id], jobId: JOB });
    ok('left out of the alert check, which still alerts the rest', noDue.failed === 0 && noDue.checked === 1 && noDue.dueSoon + noDue.overdue + noDue.escalated === 1, JSON.stringify(noDue));
    ok("one request failing doesn't stop the others", /for \(const \{ policy, \.\.\.task \} of tasks\) \{\s*\/\/[^\n]*\n\s*try \{/.test(read('lib/desk/alerts.ts')));

    console.log('A request opened before the target asked');
    await status(sVa, t1, 'IN_PROGRESS');
    await status(sVa, t1, 'WAITING_ON_CARRIER');
    ok('starts getting them once it waits again', !!(await row(t1)).followUpDueAt);
    await status(sVa, t1, 'CANCELLED');
    ok('cancelled: cleared', (await row(t1)).followUpDueAt === null);

    console.log('The seed');
    const snapshot = async () => JSON.stringify(await prisma.serviceLevelTarget.findMany({ orderBy: { id: 'asc' } }));
    const pre = await prisma.serviceLevelTarget.findMany({ orderBy: { id: 'asc' } });
    const seeded = await ensureDeskDefaults(prisma);
    const post = await prisma.serviceLevelTarget.findMany({ orderBy: { id: 'asc' } });
    const preIds = new Set(pre.map((t) => t.id));
    ok('targets already there are left exactly as they were', JSON.stringify(post.filter((t) => preIds.has(t.id))) === JSON.stringify(pre));
    const added = post.filter((t) => !preIds.has(t.id));
    ok('only Desk-wide targets are added, as it reports', added.every((t) => t.agencyId === null && t.priority === null) && added.length === seeded.serviceLevels.length, seeded.serviceLevels.join());
    const deskWide = post.filter((t) => t.agencyId === null && t.priority === null);
    ok('every one of the client\'s targets is now covered', DEFAULT_SERVICE_LEVELS.every((d) => deskWide.some((t) => t.taskType === d.taskType && (t.complexity === d.complexity || t.complexity === null || d.complexity === null))));
    const lr = deskWide.filter((t) => t.taskType === 'LOSS_RUNS');
    ok('loss runs: one Desk-wide target', lr.length >= 1, String(lr.length));
    const pre2 = await snapshot();
    const again = await ensureDeskDefaults(prisma);
    ok('run again, nothing changes', again.serviceLevels.length === 0 && (await snapshot()) === pre2);

    console.log('The seed, where targets are missing');
    // Compared in memory: an unset field reads as null but isn't matched by a null filter.
    const isDeskWide = (t: { agencyId: string | null; priority: string | null }) => t.agencyId === null && t.priority === null;
    parkedTargets = (await prisma.serviceLevelTarget.findMany({ where: { taskType: { in: ['LOSS_RUNS', 'PROPOSAL_PREP'] } } })).filter(isDeskWide);
    await prisma.serviceLevelTarget.deleteMany({ where: { id: { in: parkedTargets.map((t) => t.id!) } } });
    // An admin removed their own any-complexity proposal target: switched off, it still counts.
    const removedAny = await prisma.serviceLevelTarget.create({
      data: { taskType: 'PROPOSAL_PREP', complexity: null, priority: null, agencyId: null, kind: 'BUSINESS_TIME', businessDays: 4, isActive: false, note: `${TAG} removed` },
    });
    cleanup.targetIds.push(removedAny.id);
    const beforeFill = new Set((await prisma.serviceLevelTarget.findMany({ select: { id: true } })).map((t) => t.id));
    const filled = await ensureDeskDefaults(prisma);
    const fresh = (await prisma.serviceLevelTarget.findMany()).filter((t) => !beforeFill.has(t.id));
    cleanup.targetIds.push(...fresh.map((t) => t.id));
    ok('a missing loss-run target is added: 4 business hours, follow-ups every 3', filled.serviceLevels.join() === 'LOSS_RUNS' && fresh.length === 1
      && fresh[0].taskType === 'LOSS_RUNS' && fresh[0].businessHours === 4 && fresh[0].businessDays === null && fresh[0].followUpBusinessDays === 3 && isDeskWide(fresh[0]), filled.serviceLevels.join());
    ok("an admin's removed any-complexity target keeps both proposal defaults out", !fresh.some((t) => t.taskType === 'PROPOSAL_PREP'));
    await prisma.serviceLevelTarget.deleteMany({ where: { id: { in: cleanup.targetIds } } });
    await prisma.serviceLevelTarget.createMany({ data: parkedTargets });
    parkedTargets = [];
    ok('put back as they were', (await snapshot()) === pre2);

    console.log('Screens');
    const routing = read('app/components/desk/admin/RoutingEditor.tsx');
    ok('the target editor asks how often to follow up', routing.includes('data-testid="desk-target-follow-up"') && routing.includes('followUpBusinessDays: num(d.followUp)') && routing.includes('max="30"'));
    for (const f of ['app/components/desk/queue/TaskQueue.tsx', 'app/components/desk/workload/WorkloadView.tsx', 'app/components/desk/workspace/TaskWorkspace.tsx', 'app/components/desk/agencies/AgencyDetail.tsx']) {
      const src = read(f);
      ok(`${f.split('/').pop()} shows it beside a waiting status`, src.includes('<WaitingContext') && /import \{ WaitingContext \}/.test(src));
    }
    const wc = read('app/components/desk/queue/WaitingContext.tsx');
    ok('the context block', wc.includes('waitingContext(') && wc.includes('data-testid="desk-waiting-context"'));
    ok('never on the agency\'s screens', !/WaitingContext|followUpDueAt/.test(read('app/components/desk/tracker/AgencyRequest.tsx')));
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
