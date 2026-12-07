/**
 * Module 41, configurable since Module 60: overdue alerts and the escalation
 * ladders.
 *
 *   npx tsx script/verify-desk-alerts.ts
 *
 * The steps in business time and their edges; who each step tells (the VA
 * working it, its Pod Leader, its Account Manager or the agency's, everyone
 * holding a position who can open it; the COO and Operations Managers when
 * nobody can); once per step and due date, again when the date moves; work
 * waiting, closed or without a date left alone; a check that finds work
 * several steps up tells the people of the steps it passed; the urgent and
 * expiring ladders; alerts sent before Module 60; two checks at once; the
 * automatic escalation, never over a manager's; nothing private in an email,
 * nothing for agencies, VAs not told who; the history and the audit; the run
 * record; a manual escalation's email; the schedule's settings, the scheduler
 * route and its secret; the screens.
 *
 * Temporary agencies, people and tasks, all removed at the end. The check is
 * limited to the test agencies, and no email is sent: a stand-in sender takes
 * them. The ladders must be the defaults; on the local test database they are
 * set to the defaults for the run and put back after.
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { NextRequest } from 'next/server';
import type { DeskEscalationStep, Prisma, TaskEventKind, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { resolveDeskScope } from '../lib/desk/access';
import { getTaskDetail, setTaskEscalation } from '../lib/desk/task-api';
import { setNotificationSender } from '../lib/desk/notifications';
import { lastAlertRun, runAlertCheck } from '../lib/desk/alerts';
import { DEFAULT_LADDERS, ESCALATION_LADDERS, ladderFor, sentMinutes, stepReached, stepsDue } from '../lib/desk/escalation-ladder';
import { alertKind, autoEscalationReason, stepMinutes, whenLabel } from '../lib/desk/escalation-view';
import { checkIntervalMinutes, cronSecret, isSchedulerRequest } from '../lib/desk/alert-schedule';
import { addBusinessMinutes, addCalendarDays, isBusinessDay, loadBusinessCalendar, zonedInstant, type BusinessCalendar } from '../lib/desk/business-time';
import { eventLines, eventTitle } from '../lib/desk/task-workspace';
import { getWorkload } from '../lib/desk/workload';
import { GET as cronGet, POST as cronPost } from '../app/api/desk/cron/alerts/route';

// Nothing here may reach a real inbox.
process.env.RESEND_API_KEY = '';
delete process.env.DESK_EMAIL_NOTIFICATIONS;

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail: unknown = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== '' ? `  [${typeof detail === 'string' ? detail : JSON.stringify(detail)}]` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};

const TAG = `m41test${Date.now()}`;
const JOB = `${TAG}-job`;
const cleanup = { agencyIds: [] as string[], userIds: [] as string[], podIds: [] as string[] };
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (p: string) => readFileSync(p, 'utf8');
const LOCAL_DB = /127\.0\.0\.1:27018|localhost:27018/.test(process.env.DATABASE_URL ?? '');
let savedLadders: DeskEscalationStep[] | null = null;

interface Mail { to: string; subject: string; html: string; text?: string }
const outbox: Mail[] = [];
let senderMode: 'ok' | 'throw' = 'ok';
setNotificationSender(async (p) => {
  outbox.push(p);
  if (senderMode === 'throw') throw new Error('provider down');
  return { ok: true, id: `stub-${outbox.length}` };
});
const take = () => outbox.splice(0, outbox.length);
/** Only the test people, by name; real staff are told too, and counted apart. */
const ours = (mails: Mail[]) => mails.map((m) => m.to).filter((t) => t.startsWith(TAG)).map((t) => t.slice(TAG.length + 1).replace('@example.test', '')).sort();
const others = (mails: Mail[]) => mails.filter((m) => !m.to.startsWith(TAG)).length;

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  await prisma.deskNotification.deleteMany({ where: { OR: [{ agencyId }, { recipientId: { in: cleanup.userIds } }] } });
  await prisma.deskInboxItem.deleteMany({ where: { OR: [{ agencyId }, { recipientId: { in: cleanup.userIds } }] } });
  await prisma.taskEvent.deleteMany({ where: { agencyId } });
  await prisma.task.updateMany({ where: { agencyId }, data: { parentTaskId: null } });
  await prisma.task.deleteMany({ where: { agencyId } });
  await prisma.policy.deleteMany({ where: { agencyId } });
  await prisma.insuredAccount.deleteMany({ where: { agencyId } });
  await prisma.agencyPodAccess.deleteMany({ where: { OR: [{ agencyId }, { podId: { in: cleanup.podIds } }] } });
  await prisma.podMember.deleteMany({ where: { podId: { in: cleanup.podIds } } });
  await prisma.pod.deleteMany({ where: { id: { in: cleanup.podIds } } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskPositionHolder.deleteMany({ where: { userId: { in: cleanup.userIds } } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: { in: cleanup.userIds } }] } });
  await prisma.session.deleteMany({ where: { userId: { in: cleanup.userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
  await prisma.deskJobRun.deleteMany({ where: { id: { startsWith: TAG } } });
}

/** The ladders as the defaults would make them. */
const asDefaults = (steps: DeskEscalationStep[]) => ESCALATION_LADDERS.every((l) =>
  JSON.stringify(steps.filter((s) => s.ladder === l).sort((a, b) => a.minutes - b.minutes).map((s) => [s.minutes, s.recipients, s.escalates]))
  === JSON.stringify(DEFAULT_LADDERS[l].map((d) => [d.minutes, d.recipients, !!d.escalates])));
const writeSteps = (steps: Omit<DeskEscalationStep, 'createdAt' | 'updatedAt'>[]) => prisma.deskEscalationStep.createMany({ data: steps });

/** The checks need the default ladders. Locally they are set for the run; elsewhere the run stops. */
async function useDefaultLadders() {
  const steps = await prisma.deskEscalationStep.findMany();
  if (asDefaults(steps)) return;
  if (!LOCAL_DB) throw new Error('The escalation ladders are not the defaults; run this on the local test database.');
  savedLadders = steps;
  await prisma.deskEscalationStep.deleteMany({});
  await prisma.deskEscalationStep.createMany({ data: ESCALATION_LADDERS.flatMap((ladder) => DEFAULT_LADDERS[ladder].map((d) => ({ ladder, minutes: d.minutes, recipients: d.recipients, escalates: !!d.escalates }))) });
}

/** A working day with a working day before it, and 11:00 on it. */
function testMorning(cal: BusinessCalendar) {
  let date = '2026-12-02';
  while (!(isBusinessDay(date, cal) && isBusinessDay(addCalendarDays(date, -1), cal))) date = addCalendarDays(date, 1);
  return { date, now: zonedInstant(date, cal.dayStartMinute + 120, cal.timeZone) };
}

function pureLogic(cal: BusinessCalendar) {
  console.log('When a step is reached');
  const { date, now } = testMorning(cal);
  const later = (m: number) => addBusinessMinutes(now, m, cal);
  const ago = (m: number) => new Date(now.getTime() - m * 60_000);
  ok('plenty of time: the step 2 hours before is not reached', !stepReached(-120, now, later(121), cal));
  ok('2 business hours or less left: reached', stepReached(-120, now, later(120), cal) && stepReached(-120, now, later(1), cal));
  ok('due this very minute: before-steps reached, "missed" not yet', stepReached(-120, now, now, cal) && !stepReached(0, now, now, cal));
  ok('a minute past: missed', stepReached(0, now, ago(1), cal) && !stepReached(240, now, ago(1), cal));
  ok('an after-step never fires before the due time, nor a before-step "after"', !stepReached(240, now, later(60), cal) && stepReached(-120, now, ago(1), cal));
  const yesterday = zonedInstant(addCalendarDays(date, -1), cal.dayStartMinute + 120, cal.timeZone);
  ok('a working day overdue: the 1-day step reached, the 2-day one not', stepReached(480, now, yesterday, cal) && !stepReached(481, now, yesterday, cal) && !stepReached(960, now, yesterday, cal));
  // Business time: due at closing, checked the next morning before opening, is barely overdue.
  const close = zonedInstant(addCalendarDays(date, -1), cal.dayEndMinute, cal.timeZone);
  const beforeOpening = zonedInstant(date, cal.dayStartMinute - 60, cal.timeZone);
  ok('overdue overnight counts no business time', stepReached(0, beforeOpening, close, cal) && !stepReached(1, beforeOpening, close, cal));
  const fourHoursIn = zonedInstant(date, cal.dayStartMinute + 240, cal.timeZone);
  ok('4 business hours into the next day: the 4-hour step, not a minute before', stepReached(240, fourHoursIn, close, cal) && !stepReached(240, new Date(fourHoursIn.getTime() - 60_000), close, cal));
  ok('due soon across a night: counted in business time', stepReached(-120, zonedInstant(addCalendarDays(date, -1), cal.dayEndMinute - 30, cal.timeZone), zonedInstant(date, cal.dayStartMinute + 30, cal.timeZone), cal)
    && !stepReached(-30, zonedInstant(addCalendarDays(date, -1), cal.dayEndMinute - 30, cal.timeZone), zonedInstant(date, cal.dayStartMinute + 30, cal.timeZone), cal));

  console.log('Which steps a check sends');
  const std = DEFAULT_LADDERS.STANDARD;
  const due = (sent: number | null, at: Date, dueAt: Date) => stepsDue(std, sent, at, dueAt, cal).map((s) => s.minutes).join();
  ok('first seen a working day late: every step up to it, the last being where it now stands', due(null, now, yesterday) === '-120,0,240,480');
  ok('after a step was sent, only the later ones', due(240, now, yesterday) === '480' && due(480, now, yesterday) === '' && due(-120, now, ago(1)) === '0');
  ok('nothing when no step is reached', due(null, now, later(600)) === '');

  console.log('The step sent, per due date');
  const d = new Date('2026-12-01T15:00:00Z');
  const t = (o: Partial<{ dueAt: Date | null; alertDueAt: Date | null; alertMinutes: number | null; alertLevel: number | null }>) =>
    sentMinutes({ dueAt: d, alertDueAt: d, alertMinutes: null, alertLevel: null, ...o });
  ok('the step sent counts only for the same due date', t({ alertMinutes: 240 }) === 240 && t({ dueAt: new Date(d.getTime() + 1), alertMinutes: 240 }) === null
    && t({ alertDueAt: null, alertMinutes: 240 }) === null && t({ dueAt: null, alertMinutes: 240 }) === null && t({}) === null);
  ok('alerts sent before Module 60: due soon, overdue, escalated read as 2 hours before, missed, 4 hours over',
    t({ alertLevel: 1 }) === -120 && t({ alertLevel: 2 }) === 0 && t({ alertLevel: 3 }) === 240 && t({ alertLevel: 7 }) === null);
  ok('a step recorded since Module 60 wins over the old level', t({ alertLevel: 3, alertMinutes: 480 }) === 480 && t({ alertLevel: 3, alertMinutes: 0 }) === 0);

  console.log('Which ladder');
  const soonish = (days: number) => new Date(now.getTime() + days * 86_400_000);
  ok('Urgent priority: the urgent ladder, whatever the policy', ladderFor({ priority: 'URGENT' }, null, now) === 'URGENT' && ladderFor({ priority: 'URGENT' }, soonish(3), now) === 'URGENT');
  ok('a policy expiring within 30 days, or already expired: the expiring ladder', ladderFor({ priority: 'NORMAL' }, soonish(30), now) === 'EXPIRING'
    && ladderFor({ priority: 'HIGH' }, soonish(1), now) === 'EXPIRING' && ladderFor({ priority: 'LOW' }, soonish(-5), now) === 'EXPIRING');
  ok('further out, or no policy: standard', ladderFor({ priority: 'NORMAL' }, soonish(31), now) === 'STANDARD' && ladderFor({ priority: 'HIGH' }, null, now) === 'STANDARD' && ladderFor({ priority: 'NORMAL' }, undefined, now) === 'STANDARD');

  console.log('Words');
  ok('when each step is sent, in words', whenLabel(-120) === "2 business hours before it's due" && whenLabel(0) === "When it's missed"
    && whenLabel(60) === '1 business hour overdue' && whenLabel(90) === '1.5 business hours overdue' && whenLabel(960) === '16 business hours overdue');
  ok('the kind: before the due time, after it, at or past the escalating step', alertKind(-60, 240) === 'due_soon' && alertKind(0, 240) === 'overdue'
    && alertKind(239, 240) === 'overdue' && alertKind(240, 240) === 'escalated' && alertKind(960, 240) === 'escalated' && alertKind(960, null) === 'overdue');
  ok('the escalation reason names the step', autoEscalationReason(240) === 'Overdue by more than 4 business hours (escalated automatically).'
    && autoEscalationReason(60) === 'Overdue by more than 1 business hour (escalated automatically).' && autoEscalationReason(0) === 'Overdue (escalated automatically).');
  ok('the form\'s hours read as business minutes', stepMinutes('2', 'BEFORE') === -120 && stepMinutes(' 1.5 ', 'AFTER') === 90 && stepMinutes('', 'MISSED') === 0
    && ['', '0', '-1', '1.555', 'two', '0.001'].every((v) => stepMinutes(v, 'AFTER') === null));

  console.log('The schedule settings');
  ok('the interval: whole minutes, 5 to 1440; anything else is off', checkIntervalMinutes('15') === 15 && checkIntervalMinutes(' 5 ') === 5 && checkIntervalMinutes('1440') === 1440
    && [undefined, '', '4', '1441', '7.5', 'ten', '-15'].every((v) => checkIntervalMinutes(v) === null));
  const secret = 'a'.repeat(24);
  ok('a secret under 24 characters counts as not set', cronSecret('short') === null && cronSecret('') === null && cronSecret(undefined) === null && cronSecret(` ${secret} `) === secret);
  ok('the scheduler is known by "Bearer <secret>" only', isSchedulerRequest(`Bearer ${secret}`, secret)
    && !isSchedulerRequest(`Bearer ${secret}x`, secret) && !isSchedulerRequest(secret, secret) && !isSchedulerRequest(null, secret)
    && !isSchedulerRequest('Bearer ', secret) && !isSchedulerRequest(`Bearer ${secret}`, null));
}

(async () => {
  try {
    const cal = await loadBusinessCalendar(prisma);
    pureLogic(cal);
    await useDefaultLadders();
    const { date, now } = testMorning(cal);
    const at = (m: number) => addBusinessMinutes(now, m, cal);
    const ago = (m: number) => new Date(now.getTime() - m * 60_000);
    const yesterdayAt = (minuteOfDay: number) => zonedInstant(addCalendarDays(date, -1), minuteOfDay, cal.timeZone);

    const mkAgency = async (n: string) => { const a = await prisma.agency.create({ data: { name: `${TAG} ${n}`, deskEnabled: true } }); cleanup.agencyIds.push(a.id); return a; };
    const mkUser = async (n: string, role: UserRole, agencyId: string | null = null) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, role, agencyId, firstName: `${TAG}${n}`, passwordHash: 'x', mustChangePassword: false } });
      cleanup.userIds.push(u.id); return u;
    };
    const A = await mkAgency('Harbor');
    const B = await mkAgency('Basin');
    const C = await mkAgency('Cove');
    const owner = await mkUser('owner', 'ADMIN', A.id);
    const am = await mkUser('am', 'ACCOUNT_MANAGER');
    const amB = await mkUser('amb', 'ACCOUNT_MANAGER');
    const left = await mkUser('left', 'ACCOUNT_MANAGER');
    const ops = await mkUser('ops', 'DESK_ADMIN'); // no position: the COO's by role
    const va = await mkUser('va', 'DESK_VA');
    const lead = await mkUser('lead', 'DESK_VA');
    const dvo = await mkUser('dvo', 'DESK_VA');
    const dvoPosition = await prisma.deskPosition.findUniqueOrThrow({ where: { code: 'DIRECTOR_VIRTUAL_OPS' } });
    await prisma.deskPositionHolder.create({ data: { userId: dvo.id, positionId: dvoPosition.id } });
    await prisma.user.update({ where: { id: left.id }, data: { isActive: false } });
    // Harbor's AM is am; Basin's is amB; Cove has none. Only Harbor's work is in the pod.
    await prisma.agencyDeskAssignment.createMany({ data: [{ agencyId: A.id, primaryAmId: am.id }, { agencyId: B.id, primaryAmId: amB.id }] });
    const pod = await prisma.pod.create({ data: { code: `${TAG}P`, name: `${TAG} Pod`, sortOrder: 990 } });
    cleanup.podIds.push(pod.id);
    await prisma.podMember.createMany({ data: [{ podId: pod.id, userId: va.id }, { podId: pod.id, userId: lead.id, isLead: true }] });
    await prisma.agencyPodAccess.createMany({ data: [{ agencyId: A.id, podId: pod.id, userId: va.id }, { agencyId: A.id, podId: pod.id, userId: lead.id }] });
    const scope = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sOwner, sAm, sOps, sVa] = await Promise.all([owner, am, ops, va].map(scope));
    const realRunBefore = JSON.stringify(await prisma.deskJobRun.findUnique({ where: { id: 'alerts' } }));

    // Real staff who are told too: Operations Managers, the COO's holders, the Director's.
    const notOurs = { id: { notIn: cleanup.userIds } };
    const realOps = await prisma.user.count({ where: { role: 'DESK_ADMIN', isActive: true, ...notOurs } });
    const holdersOf = async (code: string) => (await prisma.deskPositionHolder.findMany({ where: { position: { is: { code, isActive: true } }, user: { is: { isActive: true } }, userId: { notIn: cleanup.userIds } }, select: { userId: true } })).map((h) => h.userId);
    const placed = new Set((await prisma.deskPositionHolder.findMany({ select: { userId: true } })).map((h) => h.userId));
    const realAdmins = (await prisma.user.findMany({ where: { role: 'DESK_ADMIN', isActive: true, ...notOurs }, select: { id: true } })).map((u) => u.id);
    const realCoo = new Set([...await holdersOf('COO'), ...realAdmins.filter((id) => !placed.has(id))]).size;
    const realDvo = (await holdersOf('DIRECTOR_VIRTUAL_OPS')).length;
    const realFallback = new Set([...realAdmins, ...await holdersOf('COO')]).size;

    const base = Date.now() % 40_000_000;
    let n = 0;
    const mkTask = (title: string, data: Partial<Prisma.TaskUncheckedCreateInput> = {}) => {
      n += 1;
      return prisma.task.create({ data: {
        reference: 955_000_000 + base + n, agencyId: A.id, type: 'COI', title: `${TAG} ${title}`, description: `${TAG} secret details`,
        amId: am.id, createdById: owner.id, status: 'IN_PROGRESS', assigneeId: va.id, podId: pod.id, restrictedToUserIds: [], ...data,
      } });
    };
    const row = (id: string) => prisma.task.findUniqueOrThrow({ where: { id } });
    const eventsOf = (taskId: string, kind: TaskEventKind) => prisma.taskEvent.findMany({ where: { taskId, kind }, orderBy: { createdAt: 'asc' } });
    const check = (when: Date, agencyIds = cleanup.agencyIds) => runAlertCheck(prisma, { now: when, agencyIds, jobId: JOB });
    const yesterday = yesterdayAt(cal.dayStartMinute + 120); // a working day (480 business minutes) before now
    const fourHoursAgo = yesterdayAt(cal.dayEndMinute - 120); // 240 business minutes before now

    const far = await mkTask('far', { dueAt: at(600) });
    const soon = await mkTask('soon', { dueAt: at(60) });
    const late = await mkTask('late', { dueAt: ago(30) });
    const long = await mkTask('long', { dueAt: yesterday });
    const manual = await mkTask('manual', { dueAt: yesterday, escalated: true, escalatedAt: yesterday, escalationReason: `${TAG} the carrier is stuck` });
    const waiting = await mkTask('waiting', { dueAt: yesterday, status: 'WAITING_ON_CARRIER', slaPausedAt: yesterday });
    const done = await mkTask('done', { dueAt: yesterday, status: 'COMPLETED', completedAt: yesterday });
    const cancelled = await mkTask('cancelled', { dueAt: yesterday, status: 'CANCELLED', cancelledAt: yesterday });
    const undated = await mkTask('undated');
    const noAm = await mkTask('agency am', { dueAt: fourHoursAgo, amId: null });
    const wrongAm = await mkTask('wrong am', { dueAt: fourHoursAgo, amId: amB.id });
    const goneAm = await mkTask('gone am', { agencyId: B.id, dueAt: fourHoursAgo, amId: left.id });
    const nobody = await mkTask('nobody', { agencyId: C.id, dueAt: fourHoursAgo, amId: null });

    // ── The first check ──
    console.log('The first check');
    take();
    const r1 = await check(now);
    const mails1 = take();
    ok('it ran, and counted what it did', r1.ran && r1.dueSoon === 1 && r1.overdue === 1 && r1.escalated === 6 && r1.autoEscalated === 5 && r1.failed === 0, r1);
    ok('it looked only at work within the longest lead, still open and not waiting', r1.checked === 8, r1.checked);
    const byTask = (t: { reference: number }, mails: Mail[]) => mails.filter((m) => m.subject.includes(`#${t.reference} `));
    const m1 = (t: { reference: number }) => byTask(t, mails1);
    ok('2 business hours before: the VA working it', ours(m1(soon)).join() === 'va' && m1(soon).length === 1 && m1(soon)[0].subject === `Request #${soon.reference} is due soon`, ours(m1(soon)));
    ok('missed: the VA and the Pod Leader', ours(m1(late)).join() === 'lead,va' && m1(late).length === 2 && m1(late).every((m) => m.subject === `Request #${late.reference} is overdue`), ours(m1(late)));
    ok('a working day over, first seen now: the steps it passed too (VA, Pod Leader, AM, Director of Virtual Operations)',
      ours(m1(long)).join() === 'am,dvo,lead,va' && m1(long).length === 4 + realDvo && m1(long).every((m) => m.subject === `Request #${long.reference} is escalated: overdue`), ours(m1(long)));
    ok('the 4-hour step: the Pod Leader and AM; no AM on the task: the agency\'s', ours(m1(noAm)).join() === 'am,lead,va', ours(m1(noAm)));
    ok('the task\'s AM can\'t open it (another agency\'s): the agency\'s AM instead', ours(m1(wrongAm)).join() === 'am,lead,va', ours(m1(wrongAm)));
    ok('the task\'s AM has left: the agency\'s; the pod can\'t open another agency\'s work, so isn\'t told', ours(m1(goneAm)).join() === 'amb', ours(m1(goneAm)));
    ok('no AM anywhere: the Operations Managers in their place', ours(m1(nobody)).join() === 'ops' && others(m1(nobody)) === realOps, ours(m1(nobody)));
    ok('nothing for work with time left, waiting, closed or with no date', [far, waiting, done, cancelled, undated].every((t) => m1(t).length === 0));
    ok('nobody at the agency is emailed', !mails1.some((m) => m.to.includes('-owner@')));
    const all = mails1.map((m) => m.subject + m.html + (m.text ?? '')).join(' ');
    ok('no title, request text or reason in an email (Q4)', ['far', 'soon', 'late', 'long', 'manual', 'agency am', 'wrong am', 'gone am', 'nobody'].every((x) => !all.includes(`${TAG} ${x}`))
      && !all.includes('secret details') && !all.includes('stuck') && all.includes(`${TAG} Harbor`));
    ok('no due date or time in an email', !/\b(AM|PM)\b|\d{1,2}:\d{2}|Dec(ember)?\s\d/.test(mails1.map((m) => m.text ?? '').join(' ')));
    ok('the email says the target is internal, how far past, and links to the task', m1(late)[0].text?.includes('has passed its internal target') === true
      && m1(long)[0].text?.includes('more than 8 business hours past its internal target') === true && m1(late)[0].html.includes(`/desk-ops/tasks/${late.id}`), m1(long)[0].text);

    const tl = await row(long.id);
    ok('long overdue: escalated automatically, with the escalating step\'s reason', tl.escalated && tl.escalationReason === autoEscalationReason(240) && tl.escalatedAt?.getTime() === now.getTime()
      && tl.alertLadder === 'STANDARD' && tl.alertMinutes === 480 && tl.alertDueAt?.getTime() === yesterday.getTime(), [tl.escalationReason, tl.alertMinutes]);
    const tm = await row(manual.id);
    ok('a manager\'s escalation is kept as it was, reason and time', tm.escalated && tm.escalationReason === `${TAG} the carrier is stuck` && tm.escalatedAt?.getTime() === yesterday.getTime() && tm.alertMinutes === 480);
    ok('…and no second "escalated" in its history', (await eventsOf(manual.id, 'ESCALATED')).length === 0 && (await eventsOf(long.id, 'ESCALATED')).length === 1);
    ok('each task remembers its step, for its due date', (await row(soon.id)).alertMinutes === -120 && (await row(late.id)).alertMinutes === 0 && (await row(noAm.id)).alertMinutes === 240
      && (await row(far.id)).alertMinutes === null && (await row(far.id)).alertLadder === null);
    ok('the clock is not touched: last activity stays', (await row(long.id)).lastActivityAt.getTime() === long.lastActivityAt.getTime());

    const ev = (await eventsOf(late.id, 'ALERTED'))[0];
    ok('its history: an internal alert, by nobody, which ladder and step, how many were told', !!ev && ev.actorId === null && ev.visibility === 'INTERNAL' && ev.body === null
      && (ev.metadata as Json).automatic === 'overdue' && (ev.metadata as Json).ladder === 'STANDARD' && (ev.metadata as Json).minutes === 0 && (ev.metadata as Json).sentTo === 2, ev?.metadata);
    const esc = (await eventsOf(long.id, 'ESCALATED'))[0];
    ok('the automatic escalation in the history, the reason in the details', esc.actorId === null && esc.body === null && (esc.metadata as Json).automatic === 'overdue' && (esc.metadata as Json).reason === autoEscalationReason(240));
    const audit = await prisma.deskAuditLog.findMany({ where: { entityId: long.id }, orderBy: { createdAt: 'asc' } });
    ok('audited: the alert (kind, ladder, step) and the escalation, by nobody, without a reason',
      audit.some((a) => a.action === 'task.alerted' && a.actorId === null && (a.metadata as Json).rung === 'escalated' && (a.metadata as Json).ladder === 'STANDARD' && (a.metadata as Json).minutes === 480)
      && audit.some((a) => a.action === 'task.escalated' && a.actorId === null && (a.metadata as Json).automatic === 'overdue' && !('reason' in (a.metadata as Json))), audit.map((a) => a.action));
    const recorded = await prisma.deskNotification.findMany({ where: { taskId: { in: [soon.id, late.id, long.id] } } });
    ok('each email recorded, by kind', recorded.filter((x) => x.event === 'TASK_DUE_SOON').length === 1 && recorded.filter((x) => x.event === 'TASK_OVERDUE').length === 2
      && recorded.filter((x) => x.event === 'TASK_ESCALATED').length === 4 + realDvo && recorded.every((x) => x.status === 'SENT'));

    console.log('What each person sees');
    const opsView = (await getTaskDetail(prisma, sOps, long.id) as Json).events;
    const vaView = (await getTaskDetail(prisma, sVa, long.id) as Json).events;
    const opsAlert = opsView.find((e: Json) => e.kind === 'ALERTED');
    const vaAlert = vaView.find((e: Json) => e.kind === 'ALERTED');
    ok('managers read the step and how many were told', eventTitle(opsAlert) === 'Escalation alert sent' && eventLines(opsAlert).join('|') === `8 business hours overdue|Emailed ${4 + realDvo} people`, eventLines(opsAlert));
    ok('a VA reads that an alert went out, not to how many (Q4)', eventTitle(vaAlert) === 'Escalation alert sent' && !('sentTo' in vaAlert.details) && eventLines(vaAlert).length === 0);
    const vaEsc = vaView.find((e: Json) => e.kind === 'ESCALATED');
    ok('a VA reads "escalated automatically", never why', eventTitle(vaEsc) === 'Escalated automatically: overdue' && !('reason' in vaEsc.details) && eventLines(vaEsc).length === 0);
    ok('the other kinds\' titles, and the ladder named when not standard', eventTitle({ kind: 'ALERTED', details: { automatic: 'due_soon' } } as Json) === 'Due-soon alert sent'
      && eventTitle({ kind: 'ALERTED', details: { automatic: 'overdue' } } as Json) === 'Overdue alert sent'
      && eventLines({ kind: 'ALERTED', details: { sentTo: 0 } } as Json).join() === 'Nobody could be emailed' && eventLines({ kind: 'ALERTED', details: { sentTo: 1 } } as Json).join() === 'Emailed 1 person'
      && eventLines({ kind: 'ALERTED', details: { sentTo: 3, ladder: 'URGENT', minutes: 60 } } as Json).join('|') === 'Urgent requests ladder: 1 business hour overdue|Emailed 3 people');
    const agencyView = await getTaskDetail(prisma, sOwner, long.id) as Json;
    ok('the agency sees no alert and no escalation (Q5)', !agencyView.events.some((e: Json) => ['ALERTED', 'ESCALATED'].includes(e.kind)) && !('escalated' in agencyView) && !JSON.stringify(agencyView).includes('verdue'), Object.keys(agencyView));

    // ── Again, and later ──
    console.log('Up the ladder, once per step');
    const r2 = await check(now);
    ok('the same check again: nothing new is sent', r2.ran && r2.dueSoon + r2.overdue + r2.escalated === 0 && take().length === 0, r2);
    const r3 = await check(at(90));
    const mails3 = take();
    ok('later: due soon is missed, and the VA and Pod Leader are told', ours(byTask(soon, mails3)).join() === 'lead,va' && (await row(soon.id)).alertMinutes === 0, r3);
    ok('…nothing else moved up a step yet', r3.overdue === 1 && r3.escalated === 0 && mails3.length === 2, mails3.map((m) => m.subject));
    const r4 = await check(at(300));
    const mails4 = take();
    ok('4 business hours over: the Pod Leader and AM, not the VA again', ours(byTask(late, mails4)).join() === 'am,lead' && ours(byTask(soon, mails4)).join() === 'am,lead', ours(byTask(late, mails4)));
    ok('…and escalated automatically', (await row(late.id)).escalated && (await row(late.id)).alertMinutes === 240 && r4.autoEscalated === 2, r4);
    ok('a working day over: the Director of Virtual Operations and the AM', ours(byTask(noAm, mails4)).join() === 'am,dvo' && others(byTask(noAm, mails4)) === realDvo
      && (await row(noAm.id)).alertMinutes === 480, ours(byTask(noAm, mails4)));
    ok('…the Director, for another agency\'s work they can open; its AM, or the Operations Managers when it has none',
      ours(byTask(goneAm, mails4)).join() === 'amb,dvo' && ours(byTask(nobody, mails4)).join() === 'dvo,ops', [ours(byTask(goneAm, mails4)), ours(byTask(nobody, mails4))]);
    ok('nothing for work between steps', byTask(long, mails4).length === 0 && byTask(manual, mails4).length === 0 && r4.escalated === 6, r4);
    const r5 = await check(at(1560));
    const mails5 = take();
    ok('first seen 2 working days over: every step\'s people at once, the COO included', ours(byTask(far, mails5)).join() === 'am,dvo,lead,ops,va'
      && byTask(far, mails5).every((m) => m.subject === `Request #${far.reference} is escalated: overdue`) && (await row(far.id)).alertMinutes === 960 && (await row(far.id)).escalated, ours(byTask(far, mails5)));
    ok('from the 1-day step to 2 working days over: the COO only', [long, noAm, goneAm].every((t) => ours(byTask(t, mails5)).join() === 'ops' && others(byTask(t, mails5)) === realCoo), [long, noAm, goneAm].map((t) => ours(byTask(t, mails5))));
    ok('from the 4-hour step: the people of the 1-day step too (Director, AM) and the COO', [late, soon].every((t) => ours(byTask(t, mails5)).join() === 'am,dvo,ops'), [late, soon].map((t) => ours(byTask(t, mails5))));
    const r5b = await check(at(1560));
    ok('…then nothing more is sent for any of them: the ladder has ended', r5b.dueSoon + r5b.overdue + r5b.escalated === 0 && take().length === 0 && r5.escalated === 9, [r5, r5b]);

    console.log('A new due date starts again');
    await prisma.task.update({ where: { id: long.id }, data: { dueAt: at(600) } });
    ok('moved well out: nothing yet', (await check(now)).dueSoon === 0 && take().length === 0);
    await prisma.task.update({ where: { id: long.id }, data: { dueAt: at(30) } });
    const r6 = await check(now);
    const mails6 = take();
    ok('moved close: due soon again, to the VA', r6.dueSoon === 1 && ours(mails6).join() === 'va' && (await row(long.id)).alertMinutes === -120, r6);
    ok('…it is still escalated from before: the ladder does not clear an escalation', (await row(long.id)).escalated);
    await prisma.task.update({ where: { id: waiting.id }, data: { status: 'IN_PROGRESS', slaPausedAt: null, dueAt: ago(10) } });
    const r7 = await check(now);
    ok('a wait ended and its date is past: missed, to the VA and Pod Leader', r7.overdue === 1 && ours(take()).join() === 'lead,va' && (await row(waiting.id)).alertMinutes === 0, r7);

    console.log('Alerts sent before Module 60');
    const oldMissed = await mkTask('old missed', { dueAt: ago(30), alertLevel: 2, alertDueAt: ago(30) });
    const oldTop = await mkTask('old top', { dueAt: yesterday, alertLevel: 3, alertDueAt: yesterday, escalated: true, escalatedAt: yesterday, escalationReason: 'Overdue by more than 4 business hours (escalated automatically).' });
    const oldMoved = await mkTask('old moved', { dueAt: ago(30), alertLevel: 3, alertDueAt: yesterday });
    take();
    await check(now);
    const mailsOld = take();
    ok('"overdue" already sent: the missed step is not sent again', byTask(oldMissed, mailsOld).length === 0 && (await row(oldMissed.id)).alertMinutes === null);
    ok('"escalated" already sent: only the next step, to the Director and the AM', ours(byTask(oldTop, mailsOld)).join() === 'am,dvo' && (await row(oldTop.id)).alertMinutes === 480
      && (await eventsOf(oldTop.id, 'ESCALATED')).length === 0, ours(byTask(oldTop, mailsOld)));
    ok('an old alert for another due date counts for nothing', ours(byTask(oldMoved, mailsOld)).join() === 'lead,va' && (await row(oldMoved.id)).alertMinutes === 0, ours(byTask(oldMoved, mailsOld)));

    console.log('The urgent ladder');
    const urgent = await mkTask('urgent', { dueAt: ago(30), priority: 'URGENT' });
    take();
    const rU = await check(now);
    const mailsU = byTask(urgent, take());
    ok('missed: the VA, Pod Leader and AM', rU.overdue === 1 && ours(mailsU).join() === 'am,lead,va' && (await row(urgent.id)).alertLadder === 'URGENT' && (await row(urgent.id)).alertMinutes === 0, ours(mailsU));
    ok('the email says it is urgent', mailsU.every((m) => m.text?.includes('An urgent request for') === true), mailsU[0]?.text);
    const uEv = (await eventsOf(urgent.id, 'ALERTED'))[0];
    ok('its history names the ladder', (uEv.metadata as Json).ladder === 'URGENT' && eventLines({ kind: 'ALERTED', details: uEv.metadata } as Json)[0] === "Urgent requests ladder: When it's missed");
    const rU2 = await check(at(90));
    const mailsU2 = byTask(urgent, take());
    const tu = await row(urgent.id);
    ok('1 business hour over: escalated, sooner than the standard ladder\'s 4', rU2.autoEscalated >= 1 && tu.escalated && tu.escalationReason === autoEscalationReason(60) && ours(mailsU2).join() === 'am,lead', [tu.escalationReason, ours(mailsU2)]);

    console.log('The expiring ladder');
    const insured = await prisma.insuredAccount.create({ data: { agencyId: A.id, name: `${TAG} insured`, nameKey: `${TAG} insured` } });
    const expiringPolicy = await prisma.policy.create({ data: { agencyId: A.id, insuredId: insured.id, expirationDate: new Date(now.getTime() + 10 * 86_400_000) } });
    const laterPolicy = await prisma.policy.create({ data: { agencyId: A.id, insuredId: insured.id, expirationDate: new Date(now.getTime() + 90 * 86_400_000) } });
    const expiring = await mkTask('expiring', { dueAt: at(200), policyId: expiringPolicy.id });
    const notYet = await mkTask('not yet', { dueAt: at(200), policyId: laterPolicy.id });
    take();
    const rE = await check(now);
    const mailsE = take();
    ok('policy expiring in 10 days: told 4 business hours before, the VA and AM', ours(byTask(expiring, mailsE)).join() === 'am,va' && (await row(expiring.id)).alertLadder === 'EXPIRING'
      && (await row(expiring.id)).alertMinutes === -240 && rE.dueSoon === 1, ours(byTask(expiring, mailsE)));
    ok('the email says the policy expires soon', byTask(expiring, mailsE).every((m) => m.text?.includes('Its policy expires soon.') === true));
    ok('a policy expiring in 90 days: the standard ladder, nothing yet', byTask(notYet, mailsE).length === 0 && (await row(notYet.id)).alertMinutes === null);

    console.log('Two checks at once');
    const twin = await mkTask('twin', { dueAt: ago(30) });
    take();
    const [ra, rb] = await Promise.all([check(now), check(now)]);
    const twinMails = byTask(twin, take());
    ok('one alert, sent once', ra.overdue + rb.overdue === 1 && twinMails.length === 2 && (await eventsOf(twin.id, 'ALERTED')).length === 1, [ra.overdue, rb.overdue, twinMails.length]);

    // The same database, with one call swapped: a check that read the task before another check climbed it, or a write that fails.
    const swapped = (model: 'task' | 'taskEvent', method: string, fn: (...a: unknown[]) => unknown) => new Proxy(prisma, {
      get(target, prop) {
        const v = Reflect.get(target, prop, target);
        if (prop === model) return new Proxy(v as object, { get(m, p) { const f = Reflect.get(m, p, m); return p === method ? fn : typeof f === 'function' ? f.bind(m) : f; } });
        return typeof v === 'function' ? v.bind(target) : v;
      },
    }) as typeof prisma;
    const stale = await mkTask('stale', { dueAt: ago(30) });
    const staleRead = await prisma.task.findMany({ where: { id: stale.id } });
    await check(now);
    take();
    const rStale = await runAlertCheck(swapped('task', 'findMany', async () => staleRead), { now, agencyIds: cleanup.agencyIds, jobId: JOB });
    ok('a check working from an older read sends nothing: the task already climbed', rStale.overdue === 0 && take().length === 0 && (await eventsOf(stale.id, 'ALERTED')).length === 1, rStale);
    const brittle = await mkTask('brittle', { dueAt: ago(30) });
    const rBrittle = await runAlertCheck(swapped('taskEvent', 'update', async () => { throw new Error(`${TAG} write failed`); }), { now, agencyIds: cleanup.agencyIds, jobId: JOB });
    take();
    const brittleEv = (await eventsOf(brittle.id, 'ALERTED'))[0];
    ok('if noting how many were told fails, the history still says which step, and the run counts the failure',
      rBrittle.failed === 1 && rBrittle.overdue === 1 && (brittleEv?.metadata as Json)?.automatic === 'overdue' && (brittleEv?.metadata as Json)?.minutes === 0, [rBrittle, brittleEv?.metadata]);

    console.log('When sending fails');
    const flaky = await mkTask('flaky', { dueAt: ago(30) });
    senderMode = 'throw';
    const r8 = await check(now);
    senderMode = 'ok';
    take();
    const flakyNotes = await prisma.deskNotification.findMany({ where: { taskId: flaky.id } });
    ok('the check carries on, the step is kept, and the failure is recorded', r8.ran && r8.failed === 0 && (await row(flaky.id)).alertMinutes === 0
      && flakyNotes.length === 2 && flakyNotes.every((x) => x.status === 'FAILED' && x.error === 'provider down'), flakyNotes.map((x) => x.status));
    ok('…and it is not retried, so nobody is emailed twice', (await check(now)).overdue === 0);

    console.log('Switched off');
    const quiet = await mkTask('quiet', { dueAt: ago(30) });
    process.env.DESK_EMAIL_NOTIFICATIONS = 'off';
    const off = await check(now);
    delete process.env.DESK_EMAIL_NOTIFICATIONS;
    ok('nothing runs while notifications are off, so no alert is used up', !off.ran && /switched off/.test(off.reason ?? '') && (await row(quiet.id)).alertMinutes === null && take().length === 0, off);
    ok('it is sent once they are on again', (await check(now)).overdue === 1 && take().length === 2);

    console.log('Nobody the step names can be told');
    const orphan = await mkTask('orphan', { agencyId: C.id, dueAt: ago(30), amId: null });
    take();
    await check(now);
    const orphanMails = byTask(orphan, take());
    ok('missed, but the VA and Pod Leader can\'t open it: the COO and Operations Managers instead', ours(orphanMails).join() === 'ops' && others(orphanMails) === realFallback, ours(orphanMails));

    console.log('The run record');
    const run = await lastAlertRun(prisma, JOB);
    ok('when it last ran and how many alerts, counts only', !!run && !run.error && run.failed === 0 && typeof run.sent === 'number' && Object.keys(run).sort().join() === 'at,error,failed,sent', run);
    const jobRow = await prisma.deskJobRun.findUniqueOrThrow({ where: { id: JOB } });
    ok('the record holds counts only, nothing about any task', Object.keys(jobRow.result as Json).sort().join() === 'autoEscalated,checked,dueSoon,emails,escalated,failed,overdue,ran'
      && !JSON.stringify(jobRow).includes(late.id) && !JSON.stringify(jobRow).includes(TAG + ' '), jobRow.result);
    ok('the real run record is untouched by these checks', JSON.stringify(await prisma.deskJobRun.findUnique({ where: { id: 'alerts' } })) === realRunBefore);
    const wl = await getWorkload(prisma, sOps, {}) as Json;
    ok('the Workload page is told when the check last ran, and if a schedule is set up', 'alertCheck' in wl && 'scheduled' in wl.alertCheck && 'lastRun' in wl.alertCheck, wl.alertCheck);

    console.log('Escalating by hand');
    const byHand = await mkTask('by hand', { dueAt: at(600) });
    take();
    await setTaskEscalation(prisma, sAm, byHand.id, { escalate: true, reason: `${TAG} customer upset` });
    const handMails = take();
    ok('by the AM: the Operations Managers are told, not the AM', ours(handMails).join() === 'ops' && handMails.length === 1 + realOps && handMails[0].subject === `Request #${byHand.reference} was escalated`, ours(handMails));
    ok('…without the reason', !handMails.some((m) => (m.html + (m.text ?? '')).includes('upset')));
    await setTaskEscalation(prisma, sOps, byHand.id, { escalate: false });
    ok('clearing it emails nobody', take().length === 0);
    await setTaskEscalation(prisma, sOps, byHand.id, { escalate: true, reason: 'again' });
    const opsMails = take();
    ok('by an Operations Manager: the AM and the other Operations Managers, not them', ours(opsMails).join() === 'am' && opsMails.length === 1 + realOps, ours(opsMails));

    console.log('The scheduler route');
    const req = (method: string, auth?: string) => new NextRequest('http://local.test/api/desk/cron/alerts', { method, headers: auth ? { authorization: auth } : {} });
    const saved = process.env.DESK_CRON_SECRET;
    delete process.env.DESK_CRON_SECRET;
    const r503 = await cronPost(req('POST', 'Bearer x'));
    ok('no secret set up: 503, nothing runs', r503.status === 503);
    process.env.DESK_CRON_SECRET = `${TAG}-secret-long-enough`;
    ok('no or the wrong secret: 401', (await cronPost(req('POST'))).status === 401 && (await cronGet(req('GET', 'Bearer nope'))).status === 401);
    // Run with notifications off, so the real check touches nothing in the shared database.
    process.env.DESK_EMAIL_NOTIFICATIONS = 'off';
    const r200 = await cronGet(req('GET', `Bearer ${TAG}-secret-long-enough`));
    const b200 = await r200.json() as Json;
    const p200 = await cronPost(req('POST', `Bearer ${TAG}-secret-long-enough`));
    delete process.env.DESK_EMAIL_NOTIFICATIONS;
    if (saved === undefined) delete process.env.DESK_CRON_SECRET; else process.env.DESK_CRON_SECRET = saved;
    ok('the right secret: the check runs, by GET or POST, and answers with counts', r200.status === 200 && b200.ran === false && 'checked' in b200 && p200.status === 200, b200);

    console.log('The code');
    const mw = read('middleware.ts');
    ok('the route is reachable without a session; the route checks its own secret', mw.includes("'/api/desk/cron',") && read('app/api/desk/cron/alerts/route.ts').includes('isSchedulerRequest(request.headers.get(\'authorization\'))'));
    const inst = read('instrumentation.ts');
    ok('the app runs the check itself only when an interval is set, on the server, never two at once', inst.includes("process.env.NEXT_RUNTIME !== 'nodejs'") && inst.includes('if (!minutes) return;') && inst.includes('if (running) return;'));
    ok('a one-off run for a host\'s scheduler', read('script/desk-alert-check.ts').includes('runAlertCheck(prisma)'));
    const view = read('app/components/desk/workload/WorkloadView.tsx');
    ok('the Workload page says when the check last ran, and warns when no schedule is set up', view.includes('data-testid="desk-workload-alert-check"') && view.includes('No schedule is set up'));
    ok('a manual escalation emails through the API', read('lib/desk/task-api.ts').includes('await notifyEscalated(db, task, scope.userId);'));
    const alertsSrc = read('lib/desk/alerts.ts');
    ok('the check reads the ladders from the database, and the policy\'s expiry', alertsSrc.includes('await loadLadders(db)') && alertsSrc.includes('policy: { select: { expirationDate: true } }'));
  } catch (err) {
    fail++;
    console.error(err);
  } finally {
    await wipe();
    if (savedLadders) {
      await prisma.deskEscalationStep.deleteMany({});
      await writeSteps(savedLadders.map(({ createdAt: _c, updatedAt: _u, ...s }) => s)); // eslint-disable-line @typescript-eslint/no-unused-vars
    }
    const leftUsers = await prisma.user.count({ where: { email: { startsWith: TAG } } });
    const leftTasks = await prisma.task.count({ where: { title: { startsWith: TAG } } });
    const leftJobs = await prisma.deskJobRun.count({ where: { id: { startsWith: TAG } } });
    const leftAgencies = await prisma.agency.count({ where: { name: { startsWith: TAG } } });
    const leftInsured = await prisma.insuredAccount.count({ where: { name: { startsWith: TAG } } });
    ok('nothing left behind', leftUsers + leftTasks + leftJobs + leftAgencies + leftInsured === 0, [leftUsers, leftTasks, leftJobs, leftAgencies, leftInsured]);
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
