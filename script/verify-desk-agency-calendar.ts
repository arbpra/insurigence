/**
 * Module 64: a business calendar per agency.
 *
 *   npx tsx script/verify-desk-agency-calendar.ts
 *
 * The rules (own hours or the Desk's; the Desk holidays or not; own days
 * off); loading many at once; the settings (who may change them, what is
 * refused, a stale page, audited, back to the Desk's); the agency's days off;
 * the list and the agency's setup line; and that its requests run on it:
 * due dates, time waited, alerts (and how far ahead the check looks),
 * follow-ups and turnaround. Billing months stay on the Desk's time zone.
 *
 * The test agency works weekends only, in Tokyo, so every answer differs from
 * the Desk calendar's (weekdays in New York). Fixed dates in January 2030.
 * Temporary agencies, people, targets and requests, all removed at the end.
 * The Desk calendar and holidays are compared before and after: never changed.
 */
import 'dotenv/config';
import { existsSync, readFileSync } from 'node:fs';
import type { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { DeskAccessError, resolveDeskScope } from '../lib/desk/access';
import {
  addAgencyHoliday, getAgencyCalendar, listAgencyCalendars, removeAgencyHoliday, saveAgencyCalendar,
} from '../lib/desk/agency-calendar-admin';
import { getAgencySetup } from '../lib/desk/agency-setup';
import { runAlertCheck } from '../lib/desk/alerts';
import { AUDIT_ACTIONS } from '../lib/desk/audit';
import {
  addBusinessDays, addBusinessHours, addBusinessMinutes, agencyCalendar, businessMinutesBetween, computeDueAt, describeHours, hasOwnHours,
  loadBusinessCalendar, loadCalendarBook, type BusinessCalendar,
} from '../lib/desk/business-time';
import { runFollowUpReminders } from '../lib/desk/chasing';
import { DEFAULT_CALENDAR } from '../lib/desk/defaults';
import { setNotificationSender } from '../lib/desk/notifications';
import { changeTaskStatus, createTask } from '../lib/desk/tasks';
import { getTurnaround, measureTurnaround } from '../lib/desk/turnaround';

process.env.RESEND_API_KEY = '';
delete process.env.DESK_EMAIL_NOTIFICATIONS;
setNotificationSender(async () => ({ ok: true, id: 'stub' }));

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail ? `  [${detail}]` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};

const TAG = `m64test${Date.now()}`;
const cleanup = { agencyIds: [] as string[], userIds: [] as string[] };
const read = (p: string) => readFileSync(p, 'utf8');
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const refusal = async (fn: () => Promise<unknown>) => {
  try { await fn(); return null; } catch (err) { return err instanceof DeskAccessError ? { status: err.status, message: err.message } : { status: -1, message: String(err) }; }
};

async function deskSnapshot() {
  const [calendar, holidays] = await Promise.all([
    prisma.deskCalendar.findUnique({ where: { id: DEFAULT_CALENDAR.id } }),
    prisma.deskHoliday.findMany({ orderBy: { date: 'asc' }, select: { id: true, date: true, name: true } }),
  ]);
  return JSON.stringify({ calendar, holidays });
}

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  const userId = { in: cleanup.userIds };
  await prisma.deskNotification.deleteMany({ where: { OR: [{ agencyId }, { recipientId: userId }] } });
  await prisma.deskInboxItem.deleteMany({ where: { OR: [{ agencyId }, { recipientId: userId }] } });
  await prisma.taskEvent.deleteMany({ where: { agencyId } });
  await prisma.task.deleteMany({ where: { agencyId, parentTaskId: { not: null } } });
  await prisma.task.deleteMany({ where: { agencyId } });
  await prisma.serviceLevelTarget.deleteMany({ where: { agencyId } });
  await prisma.agencyCalendar.deleteMany({ where: { agencyId } });
  await prisma.agencyHoliday.deleteMany({ where: { agencyId } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskJobRun.deleteMany({ where: { id: { startsWith: TAG } } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: userId }] } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
}

const DESK: BusinessCalendar = { timeZone: 'America/New_York', workDays: [1, 2, 3, 4, 5], dayStartMinute: 540, dayEndMinute: 1020, holidays: ['2030-01-01', '2030-01-21'] };
/** Weekends only, 9:00–17:00 in Tokyo: no instant of its working time is working time on the Desk calendar. */
const TOKYO = { timeZone: 'Asia/Tokyo', workDays: [6, 7], dayStartMinute: 540, dayEndMinute: 1020 };
const at = (iso: string) => new Date(iso);

function pureLogic() {
  console.log('The rules');
  ok('no settings and no days off: the Desk calendar itself', agencyCalendar(DESK, null, []) === DESK);
  const own = agencyCalendar(DESK, { ...TOKYO, useDeskHolidays: true }, []);
  ok('its own hours: time zone, days and hours', own.timeZone === 'Asia/Tokyo' && own.workDays.join() === '6,7' && own.dayStartMinute === 540 && own.dayEndMinute === 1020);
  ok('…with the Desk holidays by default', own.holidays.join() === DESK.holidays.join());
  const off = agencyCalendar(DESK, { ...TOKYO, useDeskHolidays: false }, ['2030-01-05']);
  ok('the Desk holidays left out: only its own days off', off.holidays.join() === '2030-01-05');
  const both = agencyCalendar(DESK, null, ['2030-01-21', '2030-01-02']);
  ok('Desk hours with its own days off: both lists, each date once, in order', both.timeZone === DESK.timeZone && both.holidays.join() === '2030-01-01,2030-01-02,2030-01-21');
  const half = agencyCalendar(DESK, { timeZone: 'Asia/Tokyo', workDays: [], dayStartMinute: 540, dayEndMinute: 1020, useDeskHolidays: true }, []);
  ok('incomplete hours (no working days): the Desk\'s hours', half.timeZone === DESK.timeZone && half.workDays.join() === '1,2,3,4,5');
  ok('own hours need all four, closing after opening', hasOwnHours({ ...TOKYO }) && !hasOwnHours({ ...TOKYO, timeZone: null }) && !hasOwnHours({ ...TOKYO, dayEndMinute: 500 }) && !hasOwnHours(null));
  ok('no change to the Desk calendar passed in', DESK.holidays.length === 2 && DESK.workDays.length === 5);

  console.log('Read as words');
  ok('"Mon–Fri 9:00–17:00, America/New York"', describeHours(DESK) === 'Mon–Fri 9:00–17:00, America/New York', describeHours(DESK));
  ok('two days are listed, three or more joined', describeHours({ ...TOKYO }) === 'Sat, Sun 9:00–17:00, Asia/Tokyo'
    && describeHours({ ...DESK, workDays: [1, 3, 5] }).startsWith('Mon, Wed, Fri ') && describeHours({ ...DESK, workDays: [1, 2, 3, 5, 6, 7], dayStartMinute: 450 }).startsWith('Mon–Wed, Fri–Sun 7:30'));

  console.log('What changes with it');
  const tokyo = agencyCalendar(DESK, { ...TOKYO, useDeskHolidays: false }, []);
  // Monday 7 Jan 2030, 10:00 in New York.
  const mon = at('2030-01-07T15:00:00Z');
  ok('a 4-hour target: by Saturday 13:00 in Tokyo, not Monday afternoon in New York',
    addBusinessHours(mon, 4, tokyo).toISOString() === '2030-01-12T04:00:00.000Z' && addBusinessHours(mon, 4, DESK).toISOString() === '2030-01-07T19:00:00.000Z');
  ok('a week counts its two Tokyo days', businessMinutesBetween(at('2030-01-07T00:00:00Z'), at('2030-01-14T00:00:00Z'), tokyo) === 960
    && businessMinutesBetween(at('2030-01-07T00:00:00Z'), at('2030-01-14T00:00:00Z'), DESK) === 2400);
}

(async () => {
  const before = await deskSnapshot();
  try {
    pureLogic();

    const mkAgency = async (n: string) => { const a = await prisma.agency.create({ data: { name: `${TAG} ${n}`, deskEnabled: true } }); cleanup.agencyIds.push(a.id); return a; };
    const mkUser = async (n: string, role: UserRole, agencyId: string | null = null) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, role, agencyId, firstName: `${TAG}${n}`, lastName: 'Q', passwordHash: 'x', mustChangePassword: false } });
      cleanup.userIds.push(u.id); return u;
    };
    const A = await mkAgency('Tokyo');
    const B = await mkAgency('Days off');
    const C = await mkAgency('Plain');
    const ops = await mkUser('ops', 'DESK_ADMIN');
    const am = await mkUser('am', 'ACCOUNT_MANAGER');
    const va = await mkUser('va', 'DESK_VA');
    const admin = await mkUser('admin', 'ADMIN', A.id);
    await prisma.agencyDeskAssignment.createMany({ data: [A, B, C].map((a) => ({ agencyId: a.id, primaryAmId: am.id })) });
    const [sOps, sAm, sVa, sAdmin] = await Promise.all([ops, am, va, admin].map((u) => resolveDeskScope(prisma, u.id)));
    const CTX = { ip: '203.0.113.64', userAgent: 'verify' };
    const desk = await loadBusinessCalendar(prisma);

    console.log('Who may set it');
    for (const [who, s] of [['an Account Manager', sAm], ['a VA', sVa], ['the agency\'s own admin', sAdmin]] as const) {
      const refused = [
        await refusal(() => getAgencyCalendar(prisma, s, A.id)),
        await refusal(() => saveAgencyCalendar(prisma, s, A.id, { own: false, useDeskHolidays: false })),
        await refusal(() => addAgencyHoliday(prisma, s, A.id, { date: '2030-01-05', name: 'x' })),
        await refusal(() => listAgencyCalendars(prisma, s)),
      ];
      ok(`${who}: refused`, refused.every((r) => r?.status === 403), JSON.stringify(refused));
    }
    ok('an unknown or malformed agency: not found', (await refusal(() => getAgencyCalendar(prisma, sOps, '0123456789abcdef01234567')))?.status === 404
      && (await refusal(() => saveAgencyCalendar(prisma, sOps, 'nope', { own: false, useDeskHolidays: true })))?.status === 404);

    console.log('Before it is set');
    const fresh = await getAgencyCalendar(prisma, sOps, A.id);
    ok('the Desk\'s hours and holidays, no version', !fresh.own && fresh.version === null && fresh.useDeskHolidays && fresh.timeZone === desk.timeZone && fresh.hours === describeHours(desk));
    ok('nothing to warn about', !fresh.holidaysRunningOut && fresh.holidays.length === 0);

    console.log('Saving');
    const good = { own: true, ...TOKYO, useDeskHolidays: false };
    const bad = async (input: object) => (await refusal(() => saveAgencyCalendar(prisma, sOps, A.id, { ...good, ...input }, CTX)))?.status;
    ok('refused: a bad zone, closing before opening, no days, days out of range', await bad({ timeZone: 'Mars/Base' }) === 400 && await bad({ timeZone: '+09:00' }) === 400
      && await bad({ dayEndMinute: 500 }) === 400 && await bad({ workDays: [] }) === 400 && await bad({ workDays: [0, 8] }) === 400);
    ok('refused: which hours or whether the Desk holidays apply left unsaid', await bad({ own: 'yes' }) === 400 && await bad({ useDeskHolidays: undefined }) === 400);
    ok('…and nothing saved', (await prisma.agencyCalendar.count({ where: { agencyId: A.id } })) === 0);
    ok('saved: its own hours, without the Desk holidays', await saveAgencyCalendar(prisma, sOps, A.id, { ...good, workDays: [7, 6, 6], version: null }, CTX) === true);
    const saved = await getAgencyCalendar(prisma, sOps, A.id);
    ok('read back', saved.own && saved.timeZone === 'Asia/Tokyo' && saved.workDays.join() === '6,7' && saved.dayStartMinute === 540 && !saved.useDeskHolidays && saved.hours === 'Sat, Sun 9:00–17:00, Asia/Tokyo', JSON.stringify(saved));
    ok('with no days off of its own and the Desk\'s not applying: warned', saved.holidaysRunningOut);
    const audit = await prisma.deskAuditLog.findFirst({ where: { action: 'agency_calendar.changed', agencyId: A.id } });
    const m = audit?.metadata as Json;
    ok('audited: who, the agency, from and to', audit?.actorId === ops.id && audit.entityType === 'AgencyCalendar' && audit.ipAddress === CTX.ip
      && m?.from?.own === false && m?.from?.useDeskHolidays === true && m?.to?.own === true && m?.to?.timeZone === 'Asia/Tokyo' && m?.to?.useDeskHolidays === false, JSON.stringify(m));
    const audits = () => prisma.deskAuditLog.count({ where: { action: 'agency_calendar.changed', agencyId: A.id } });
    ok('the same again: nothing changed, nothing logged', await saveAgencyCalendar(prisma, sOps, A.id, { ...good, version: saved.version }, CTX) === false && await audits() === 1);
    ok('a page loaded before that save: refused', (await refusal(() => saveAgencyCalendar(prisma, sOps, A.id, { ...good, dayStartMinute: 600, version: null }, CTX)))?.status === 409
      && (await refusal(() => saveAgencyCalendar(prisma, sOps, A.id, { ...good, dayStartMinute: 600, version: '2020-01-01T00:00:00.000Z' }, CTX)))?.status === 409);
    ok('the new names are known audit actions', ['agency_calendar.changed', 'agency_holiday.added', 'agency_holiday.removed'].every((x) => (AUDIT_ACTIONS as readonly string[]).includes(x)));

    console.log('Back to the Desk\'s hours');
    await saveAgencyCalendar(prisma, sOps, C.id, { own: true, ...TOKYO, useDeskHolidays: true }, CTX);
    const cSaved = await getAgencyCalendar(prisma, sOps, C.id);
    ok('Desk hours chosen: the hours are cleared', await saveAgencyCalendar(prisma, sOps, C.id, { own: false, timeZone: 'Asia/Tokyo', useDeskHolidays: true, version: cSaved.version }, CTX) === true);
    const cRow = await prisma.agencyCalendar.findUnique({ where: { agencyId: C.id } });
    ok('…stored empty, and read as the Desk\'s', cRow?.timeZone === null && cRow.workDays.length === 0 && cRow.dayStartMinute === null && (await loadBusinessCalendar(prisma, C.id)).timeZone === desk.timeZone);

    console.log('Its own days off');
    const badDay = async (input: object) => (await refusal(() => addAgencyHoliday(prisma, sOps, A.id, input, CTX)))?.status;
    ok('refused: no date, not a real date, no name, a long name', await badDay({ name: 'x' }) === 400 && await badDay({ date: '2030-02-30', name: 'x' }) === 400
      && await badDay({ date: '2030-01-05' }) === 400 && await badDay({ date: '2030-01-05', name: 'x'.repeat(101) }) === 400);
    const h1 = await addAgencyHoliday(prisma, sOps, A.id, { date: '2030-01-13', name: ' Office closed ' }, CTX);
    ok('added, the name trimmed', (await prisma.agencyHoliday.findUnique({ where: { id: h1.id } }))?.name === 'Office closed');
    ok('the same date twice: refused', await badDay({ date: '2030-01-13', name: 'Again' }) === 409);
    const hB = await addAgencyHoliday(prisma, sOps, B.id, { date: '2030-01-13', name: 'Their day' }, CTX);
    ok('the same date for another agency is fine', !!hB.id);
    ok('audited', (await prisma.deskAuditLog.count({ where: { action: 'agency_holiday.added', entityId: h1.id, actorId: ops.id, agencyId: A.id } })) === 1);
    ok('another agency\'s day can\'t be removed through this one', (await refusal(() => removeAgencyHoliday(prisma, sOps, A.id, hB.id, CTX)))?.status === 404
      && (await prisma.agencyHoliday.count({ where: { id: hB.id } })) === 1);
    ok('a malformed id: not found', (await refusal(() => removeAgencyHoliday(prisma, sOps, A.id, 'x', CTX)))?.status === 404);
    const h2 = await addAgencyHoliday(prisma, sOps, A.id, { date: '2030-01-19', name: 'Spare' }, CTX);
    await removeAgencyHoliday(prisma, sOps, A.id, h2.id, CTX);
    ok('removed, and audited', (await prisma.agencyHoliday.count({ where: { id: h2.id } })) === 0
      && (await prisma.deskAuditLog.count({ where: { action: 'agency_holiday.removed', entityId: h2.id, agencyId: A.id } })) === 1);
    ok('removing it again: not found', (await refusal(() => removeAgencyHoliday(prisma, sOps, A.id, h2.id, CTX)))?.status === 404);

    console.log('Loading many at once');
    const book = await loadCalendarBook(prisma, [A.id, B.id, C.id]);
    const cA = book.forAgency(A.id), cB = book.forAgency(B.id), cC = book.forAgency(C.id);
    ok('the Tokyo agency: its hours, its day off, not the Desk holidays', cA.timeZone === 'Asia/Tokyo' && cA.holidays.join() === '2030-01-13');
    ok('the agency with only a day off: Desk hours, the Desk holidays and its day', cB.timeZone === desk.timeZone && cB.holidays.includes('2030-01-13') && desk.holidays.every((d) => cB.holidays.includes(d)));
    ok('the agency back on Desk hours: the Desk calendar', JSON.stringify(cC) === JSON.stringify(desk));
    ok('no agency: the Desk calendar', book.forAgency(null) === book.desk && book.forAgency(undefined) === book.desk);
    ok('one agency alone loads the same', JSON.stringify(await loadBusinessCalendar(prisma, A.id)) === JSON.stringify(cA));
    ok('every calendar, for the alert check', book.all().length === 4 && book.all()[0] === book.desk);
    ok('nobody asked for: no query, the Desk alone', (await loadCalendarBook(prisma, [])).all().length === 1);

    console.log('The list and the agency\'s setup');
    const list = await listAgencyCalendars(prisma, sOps);
    const row = (id: string) => list.agencies.find((a) => a.id === id);
    ok('the Desk\'s hours in words', list.desk === describeHours(desk));
    ok('the Tokyo agency: own hours, not the Desk holidays, one day off', row(A.id)?.own === true && row(A.id)?.hours === 'Sat, Sun 9:00–17:00, Asia/Tokyo' && row(A.id)?.deskHolidays === false && row(A.id)?.ownHolidays === 1, JSON.stringify(row(A.id)));
    ok('the others as they are', row(B.id)?.own === false && row(B.id)?.hours === null && row(B.id)?.ownHolidays === 1 && row(C.id)?.own === false && row(C.id)?.ownHolidays === 0);
    const setupA = await getAgencySetup(prisma, sOps, A.id);
    ok('the setup page shows its calendar, with a way to change it', setupA.businessCalendar.own && setupA.businessCalendar.hours === 'Sat, Sun 9:00–17:00, Asia/Tokyo' && !setupA.businessCalendar.deskHolidays && setupA.businessCalendar.ownHolidays === 1 && setupA.businessCalendar.canChange);
    const setupC = await getAgencySetup(prisma, sOps, C.id);
    ok('…and the Desk\'s for an agency without its own', !setupC.businessCalendar.own && setupC.businessCalendar.hours === describeHours(desk));

    console.log('Its requests: due dates');
    const target = (agencyId: string, o: object = {}) => prisma.serviceLevelTarget.create({ data: { taskType: 'OTHER', agencyId, kind: 'BUSINESS_TIME', businessHours: 4, ...o } });
    await target(A.id, { followUpBusinessDays: 1 });
    await target(C.id);
    const t0 = new Date();
    const taskA = await createTask(prisma, sOps, { type: 'OTHER', title: `${TAG} a`, agencyId: A.id });
    const t1 = new Date();
    const tokyoCal = await loadBusinessCalendar(prisma, A.id);
    const lo = addBusinessHours(t0, 4, tokyoCal).getTime(), hi = addBusinessHours(t1, 4, tokyoCal).getTime();
    const dueA = taskA.dueAt?.getTime() ?? 0;
    ok('due 4 business hours on the agency\'s calendar', dueA >= lo && dueA <= hi, `${taskA.dueAt?.toISOString()} ${new Date(lo).toISOString()}`);
    const local = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(taskA.dueAt!);
    const wd = local.find((p) => p.type === 'weekday')!.value, hr = Number(local.find((p) => p.type === 'hour')!.value);
    ok('…a Saturday or Sunday in Tokyo, within its hours', ['Sat', 'Sun'].includes(wd) && hr >= 9 && hr <= 17, `${wd} ${hr}`);
    const taskC = await createTask(prisma, sOps, { type: 'OTHER', title: `${TAG} c`, agencyId: C.id });
    const deskDue = (from: Date) => computeDueAt({ kind: 'BUSINESS_TIME', businessHours: 4 } as never, { startAt: from }, desk)!.dueAt.getTime();
    ok('an agency on the Desk calendar: as before', taskC.dueAt!.getTime() >= deskDue(t1) - 60_000 && taskC.dueAt!.getTime() <= deskDue(new Date()));

    console.log('Its requests: time waited');
    // Waiting since this time last week: two Tokyo days, never five New York ones.
    const pausedAt = new Date(Date.now() - 7 * 86_400_000);
    await prisma.task.update({ where: { id: taskA.id }, data: { status: 'WAITING_ON_INSURED', assigneeId: ops.id, slaPausedAt: pausedAt, slaPausedMinutes: 0 } });
    const w0 = new Date();
    const resumed = await changeTaskStatus(prisma, sOps, taskA.id, 'IN_PROGRESS');
    const w1 = new Date();
    const waitLo = businessMinutesBetween(pausedAt, w0, tokyoCal), waitHi = businessMinutesBetween(pausedAt, w1, tokyoCal);
    ok('a week\'s wait counts the agency\'s 960 business minutes', resumed.slaPausedMinutes >= waitLo && resumed.slaPausedMinutes <= waitHi && waitLo >= 959 && waitHi <= 961, `${resumed.slaPausedMinutes} ${waitLo}-${waitHi}`);
    ok('…and pushes the due time out on its calendar', resumed.dueAt!.getTime() > taskA.dueAt!.getTime());

    console.log('Its requests: alerts');
    // Saturday 5 Jan 2030, 13:30 in Tokyo; due at 9:00 that morning: 270 business minutes late for the agency, none for the Desk.
    const satNoon = at('2030-01-05T04:30:00Z');
    await prisma.task.update({ where: { id: taskA.id }, data: { dueAt: at('2030-01-05T00:00:00Z'), slaPausedAt: null } });
    const r1 = await runAlertCheck(prisma, { now: satNoon, agencyIds: [A.id], jobId: `${TAG}-alerts1` });
    ok('late by the agency\'s hours: escalated, not merely overdue', r1.checked === 1 && r1.escalated === 1 && r1.overdue === 0 && r1.failed === 0, JSON.stringify(r1));
    // Monday 7 Jan, 10:00 in New York; due Saturday 12 Jan at 10:00 in Tokyo: one business hour away for the agency.
    const taskA2 = await createTask(prisma, sOps, { type: 'OTHER', title: `${TAG} a2`, agencyId: A.id });
    await prisma.task.update({ where: { id: taskA2.id }, data: { dueAt: at('2030-01-12T01:00:00Z') } });
    const mon = at('2030-01-07T15:00:00Z');
    ok('(the Desk calendar alone would look only to Monday afternoon)', addBusinessMinutes(mon, 241, desk).getTime() < at('2030-01-12T01:00:00Z').getTime());
    const r2 = await runAlertCheck(prisma, { now: mon, agencyIds: [A.id], jobId: `${TAG}-alerts2` });
    ok('due soon by the agency\'s hours: found and alerted, days ahead', r2.dueSoon === 1 && r2.failed === 0, JSON.stringify(r2));

    console.log('Its requests: follow-ups');
    await prisma.task.update({ where: { id: taskA2.id }, data: { status: 'WAITING_ON_CARRIER', slaPausedAt: at('2030-01-05T00:00:00Z'), followUpDueAt: at('2030-01-06T00:00:00Z') } });
    const f = await runFollowUpReminders(prisma, { now: mon, agencyIds: [A.id] });
    const followed = await prisma.task.findUniqueOrThrow({ where: { id: taskA2.id } });
    ok('reminded, the next one business day on the agency\'s calendar', f.reminded === 1 && followed.followUpDueAt?.getTime() === addBusinessDays(mon, 1, tokyoCal).getTime()
      && addBusinessDays(mon, 1, tokyoCal).getTime() !== addBusinessDays(mon, 1, desk).getTime(), `${JSON.stringify(f)} ${followed.followUpDueAt?.toISOString()}`);
    const fe = await prisma.taskEvent.findFirst({ where: { taskId: taskA2.id, kind: 'FOLLOW_UP_DUE' } });
    ok('waited counted in the agency\'s working days (Sat 5 and Sun 6 Jan: 2)', (fe?.metadata as Json)?.waitedBusinessDays === 2, JSON.stringify(fe?.metadata));

    console.log('Its requests: turnaround');
    // Filed Friday 4 Jan 09:00 Tokyo, completed Sunday 6 Jan 17:00 Tokyo: the agency's whole weekend, 960 minutes. On the Desk calendar: Friday, 480.
    const done = await createTask(prisma, sOps, { type: 'OTHER', title: `${TAG} done`, agencyId: A.id });
    const measured = { createdAt: at('2030-01-04T00:00:00Z'), completedAt: at('2030-01-06T08:00:00Z'), slaTarget: null, slaDueAt: null, slaPausedMinutes: 0, slaPausedAt: null };
    // A target with no start time of its own: measured from when it was filed.
    await prisma.task.update({ where: { id: done.id }, data: { ...measured, slaTarget: { kind: 'BUSINESS_TIME' }, status: 'COMPLETED' } });
    ok('(measured apart: 960 on its calendar, 480 on the Desk\'s)', measureTurnaround(measured, tokyoCal).worked === 960 && measureTurnaround(measured, desk).worked === 480);
    const tr = await getTurnaround(prisma, sOps, { days: 7, agencyId: A.id, now: at('2030-01-06T09:00:00Z') });
    ok('the turnaround report measures it on the agency\'s calendar', tr.total.completed === 1 && tr.total.median === 960, JSON.stringify(tr.total));
    ok('…and reads days in the Desk\'s working day', tr.calendar.timeZone === desk.timeZone);

    console.log('Wired in');
    const tasksSrc = read('lib/desk/tasks.ts');
    ok('a new request\'s due date: its agency\'s calendar', /loadBusinessCalendar\(db, agencyId\)/.test(tasksSrc));
    ok('a status change: the agency\'s calendar for the clock, the Desk\'s time zone for billing months', /loadCalendarBook\(db, \[task\.agencyId\]\)/.test(tasksSrc) && /const billingZone = book\.desk\.timeZone/.test(tasksSrc)
      && !/calendar\.timeZone/.test(tasksSrc) && /startGate\(db, task, now, book\.desk\)/.test(tasksSrc));
    ok('a reclassified request and an agency\'s reply: the agency\'s calendar', (tasksSrc.match(/loadBusinessCalendar\(db, task\.agencyId\)/g) ?? []).length === 2);
    ok('authorisation chasing: each request\'s agency calendar', /book\.forAgency\(task\.agencyId\)/.test(read('lib/desk/overage-authorisation.ts')));
    ok('the dashboards measure each request on its agency\'s calendar', /measureTurnaround\(\{ \.\.\.t, completedAt: t\.completedAt! \}, book\.forAgency\(t\.agencyId\)\)/.test(read('lib/desk/dashboards.ts')));
    ok('usage and credits stay on the Desk calendar', !/loadBusinessCalendar\(db, /.test(read('lib/desk/usage.ts')) && !/loadBusinessCalendar\(db, /.test(read('lib/desk/credits.ts')));

    console.log('The screens');
    const routes = ['app/api/desk/admin/calendar/agencies/route.ts', 'app/api/desk/admin/calendar/agencies/[id]/route.ts', 'app/api/desk/admin/calendar/agencies/[id]/holidays/route.ts'];
    ok('three routes, each for Desk operations only', routes.every((p) => existsSync(p) && read(p).includes("['settings.operations']")) && routes.slice(1).every((p) => read(p).includes("['settings.operations'], id)")));
    const page = 'app/(main)/super-admin/desk/calendar/agencies/[id]/page.tsx';
    ok('the agency\'s page, behind the Business calendar\'s access', existsSync(page) && read(page).includes("deskPageAccess('ADMIN', '/super-admin/desk/calendar')") && read(page).includes('<AgencyCalendarEditor'));
    const editor = read('app/components/desk/admin/AgencyCalendarEditor.tsx');
    ok('the editor: Desk or own hours, the Desk holidays, days off, worked examples', ['agency-calendar-desk-hours', 'agency-calendar-own-hours', 'agency-calendar-desk-holidays', 'agency-holiday-add', 'agency-calendar-examples', 'agency-calendar-runout'].every((t) => editor.includes(t)));
    ok('it sends the version it loaded', editor.includes('version: setup.version'));
    const cal = read('app/components/desk/admin/CalendarEditor.tsx');
    ok('the Business calendar page lists the agency calendars', cal.includes("'/api/desk/admin/calendar/agencies'") && cal.includes('data-testid="agency-calendars"') && cal.includes('/super-admin/desk/calendar/agencies/'));
    ok('the agency setup page shows its calendar', read('app/components/desk/admin/AgencySetupForm.tsx').includes('data-testid="desk-business-calendar"'));
    ok('the menu says it is per agency too', read('lib/desk/navigation.ts').includes('for the Desk and per agency'));
  } catch (err) {
    fail++;
    console.error('  ✗ threw:', err);
  } finally {
    await wipe();
    const after = await deskSnapshot();
    ok('the Desk calendar and holidays: unchanged', after === before);
    const left = await prisma.agency.count({ where: { name: { startsWith: TAG } } }) + await prisma.user.count({ where: { email: { startsWith: TAG } } })
      + await prisma.agencyCalendar.count({ where: { agencyId: { in: cleanup.agencyIds } } }) + await prisma.agencyHoliday.count({ where: { agencyId: { in: cleanup.agencyIds } } });
    ok('nothing left behind', left === 0);
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
