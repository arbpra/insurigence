/**
 * The Desk, Module 60: the configurable escalation ladder.
 *
 *   npx tsx script/verify-desk-escalation-ladder.ts
 *
 * The client's standard ladder and the urgent and expiring proposals; seeding
 * them once, a removed step never coming back; an empty urgent or expiring
 * ladder following the standard one; the administration (who may, what a step
 * may be, one escalating step per ladder, the standard ladder keeping a step,
 * switched-off positions, the audit); a change reaching the next check; the
 * routes; the screens. How the check climbs the ladders is in
 * verify-desk-alerts.ts.
 *
 * Runs only on the local test database: it empties and refills the ladders,
 * then puts them back as they were. Temporary people, a position, an agency and
 * a task, removed at the end; no email is sent.
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { NextRequest } from 'next/server';
import type { DeskEscalationStep, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createSession } from '../lib/auth';
import { DeskAccessError, resolveDeskScope, type DeskScope } from '../lib/desk/access';
import { DEFAULT_LADDERS, ESCALATION_LADDERS, ESCALATION_MARKER, ensureEscalationLadders, loadLadders, longestLead } from '../lib/desk/escalation-ladder';
import { RECIPIENTS_PER_STEP_MAX, STEPS_PER_LADDER_MAX, getEscalationSetup, removeEscalationStep, saveEscalationStep } from '../lib/desk/escalation-admin';
import { LADDER_LABELS, positionKey } from '../lib/desk/escalation-view';
import { runAlertCheck } from '../lib/desk/alerts';
import { setNotificationSender } from '../lib/desk/notifications';
import { addCalendarDays, isBusinessDay, loadBusinessCalendar, zonedInstant } from '../lib/desk/business-time';
import { DESK_NAV } from '../lib/desk/navigation';
import { GET as routeGet, POST as routePost, DELETE as routeDelete } from '../app/api/desk/admin/escalations/route';

process.env.RESEND_API_KEY = '';
delete process.env.DESK_EMAIL_NOTIFICATIONS;

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail: unknown = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== '' ? `  [${typeof detail === 'string' ? detail : JSON.stringify(detail)}]` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};

const TAG = `m60test${Date.now()}`;
const cleanup = { agencyIds: [] as string[], userIds: [] as string[] };
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (p: string) => readFileSync(p, 'utf8');
const LOCAL_DB = /127\.0\.0\.1:27018|localhost:27018/.test(process.env.DATABASE_URL ?? '');
let savedSteps: DeskEscalationStep[] | null = null;

const outbox: { to: string; subject: string }[] = [];
setNotificationSender(async (p) => { outbox.push(p); return { ok: true, id: `stub-${outbox.length}` }; });
const ours = () => outbox.splice(0).map((m) => m.to).filter((t) => t.startsWith(TAG)).map((t) => t.slice(TAG.length + 1).replace('@example.test', '')).sort();

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  await prisma.deskNotification.deleteMany({ where: { OR: [{ agencyId }, { recipientId: { in: cleanup.userIds } }] } });
  await prisma.deskInboxItem.deleteMany({ where: { OR: [{ agencyId }, { recipientId: { in: cleanup.userIds } }] } });
  await prisma.taskEvent.deleteMany({ where: { agencyId } });
  await prisma.task.deleteMany({ where: { agencyId } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskPositionHolder.deleteMany({ where: { userId: { in: cleanup.userIds } } });
  await prisma.deskPosition.deleteMany({ where: { code: { startsWith: TAG } } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: { in: cleanup.userIds } }] } });
  await prisma.session.deleteMany({ where: { userId: { in: cleanup.userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
  await prisma.deskJobRun.deleteMany({ where: { id: { startsWith: TAG } } });
}

const refusal = async (fn: () => Promise<unknown>) => {
  try { await fn(); return null; } catch (err) { return err instanceof DeskAccessError ? { status: err.status, message: err.message } : { status: -1, message: String(err) }; }
};
const COO = positionKey('COO');
const DVO = positionKey('DIRECTOR_VIRTUAL_OPS');
const shape = (steps: readonly { minutes: number; recipients: readonly string[]; escalates?: boolean }[]) => steps.map((s) => `${s.minutes}:${s.recipients.join('+')}${s.escalates ? '!' : ''}`).join(' ');

function pureChecks() {
  console.log('The ladders as delivered');
  ok('standard, as the client set it: 2 hours before the VA; missed the VA and Pod Leader; 4 hours over the Pod Leader and AM (escalates); a day over the Director and AM; 2 days the COO',
    shape(DEFAULT_LADDERS.STANDARD) === `-120:ASSIGNEE 0:ASSIGNEE+POD_LEADER 240:POD_LEADER+ACCOUNT_MANAGER! 480:${DVO}+ACCOUNT_MANAGER 960:${COO}`, shape(DEFAULT_LADDERS.STANDARD));
  ok('urgent: the same people, sooner (proposal)', shape(DEFAULT_LADDERS.URGENT) === `-60:ASSIGNEE+POD_LEADER 0:ASSIGNEE+POD_LEADER+ACCOUNT_MANAGER 60:POD_LEADER+ACCOUNT_MANAGER! 240:${DVO}+ACCOUNT_MANAGER 480:${COO}`, shape(DEFAULT_LADDERS.URGENT));
  ok('expiring: the AM told early, escalated sooner (proposal)', shape(DEFAULT_LADDERS.EXPIRING) === `-240:ASSIGNEE+ACCOUNT_MANAGER 0:ASSIGNEE+POD_LEADER+ACCOUNT_MANAGER 120:POD_LEADER+ACCOUNT_MANAGER! 480:${DVO}+ACCOUNT_MANAGER 960:${COO}`, shape(DEFAULT_LADDERS.EXPIRING));
  ok('each ladder: one escalating step, at or after the due time, steps in order', ESCALATION_LADDERS.every((l) => DEFAULT_LADDERS[l].filter((s) => s.escalates).length === 1
    && DEFAULT_LADDERS[l].every((s) => !s.escalates || s.minutes >= 0) && DEFAULT_LADDERS[l].every((s, i, a) => i === 0 || a[i - 1].minutes < s.minutes)));
  const asLadders = Object.fromEntries(ESCALATION_LADDERS.map((l) => [l, DEFAULT_LADDERS[l].map((s) => ({ ...s, escalates: !!s.escalates }))])) as Json;
  ok('the check looks as far ahead as the earliest step of any ladder (4 business hours)', longestLead(asLadders) === 240 && longestLead({ STANDARD: [{ minutes: 30 }], URGENT: [], EXPIRING: [] } as Json) === 0);
  ok('the ladders\' names', LADDER_LABELS.STANDARD === 'Standard' && LADDER_LABELS.URGENT === 'Urgent requests' && LADDER_LABELS.EXPIRING === 'Approaching expirations');
}

(async () => {
  try {
    pureChecks();
    if (!LOCAL_DB) throw new Error('Run this on the local test database (/h/mongodb-test/testdb.sh).');
    savedSteps = await prisma.deskEscalationStep.findMany();
    const realMarker = JSON.stringify(await prisma.deskJobRun.findUnique({ where: { id: ESCALATION_MARKER } }));

    console.log('Seeded once');
    const marker = `${TAG}-marker`;
    await prisma.deskEscalationStep.deleteMany({});
    ok('empty: all three filled', (await ensureEscalationLadders(prisma, marker)).join() === 'STANDARD,URGENT,EXPIRING');
    const loaded = await loadLadders(prisma);
    ok('…with the defaults', ESCALATION_LADDERS.every((l) => shape(loaded[l]) === shape(DEFAULT_LADDERS[l])), shape(loaded.URGENT));
    ok('…and the run remembered', !!(await prisma.deskJobRun.findUnique({ where: { id: marker } })));
    await prisma.deskEscalationStep.deleteMany({ where: { ladder: 'URGENT' } });
    ok('a ladder emptied by an administrator stays empty when the seed runs again', (await ensureEscalationLadders(prisma, marker)).length === 0 && (await prisma.deskEscalationStep.count({ where: { ladder: 'URGENT' } })) === 0);
    ok('a first run fills only the empty ladders', (await ensureEscalationLadders(prisma, `${TAG}-marker2`)).join() === 'URGENT'
      && (await prisma.deskEscalationStep.count({ where: { ladder: 'STANDARD' } })) === 5);
    await prisma.deskEscalationStep.deleteMany({ where: { ladder: 'URGENT' } });
    const fallback = await loadLadders(prisma);
    ok('an empty urgent ladder follows the standard one', shape(fallback.URGENT) === shape(DEFAULT_LADDERS.STANDARD) && shape(fallback.EXPIRING) === shape(DEFAULT_LADDERS.EXPIRING));
    ok('the real seed\'s record is untouched', JSON.stringify(await prisma.deskJobRun.findUnique({ where: { id: ESCALATION_MARKER } })) === realMarker);

    const mkUser = async (n: string, role: UserRole, agencyId: string | null = null) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, role, agencyId, firstName: `${TAG}${n}`, passwordHash: 'x', mustChangePassword: false } });
      cleanup.userIds.push(u.id); return u;
    };
    const A = await prisma.agency.create({ data: { name: `${TAG} Harbor`, deskEnabled: true } });
    cleanup.agencyIds.push(A.id);
    const owner = await mkUser('owner', 'ADMIN', A.id);
    const am = await mkUser('am', 'ACCOUNT_MANAGER');
    const ops = await mkUser('ops', 'DESK_ADMIN'); // the COO's by role
    const va = await mkUser('va', 'DESK_VA');
    const dvo = await mkUser('dvo', 'DESK_VA');
    const dvoPosition = await prisma.deskPosition.findUniqueOrThrow({ where: { code: 'DIRECTOR_VIRTUAL_OPS' } });
    await prisma.deskPositionHolder.create({ data: { userId: dvo.id, positionId: dvoPosition.id } });
    await prisma.agencyDeskAssignment.create({ data: { agencyId: A.id, primaryAmId: am.id } });
    const scope = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sOwner, sAm, sOps, sVa, sDvo] = await Promise.all([owner, am, ops, va, dvo].map(scope));

    console.log('Who may change them');
    ok('the COO and the Director of Virtual Operations (operating rules); not an AM, a VA or the agency',
      Array.isArray((await getEscalationSetup(prisma, sOps)).ladders) && Array.isArray((await getEscalationSetup(prisma, sDvo)).ladders)
      && (await Promise.all([sAm, sVa, sOwner].map((s) => refusal(() => getEscalationSetup(prisma, s))))).every((r) => r?.status === 403));
    const setup = await getEscalationSetup(prisma, sOps);
    ok('the three ladders, with what each covers', setup.ladders.map((l) => l.ladder).join() === 'STANDARD,URGENT,EXPIRING' && setup.ladders.every((l) => l.label && l.description) && setup.expiringDays === 30);
    ok('the urgent ladder, emptied, says it follows the standard one', setup.ladders.find((l) => l.ladder === 'URGENT')!.followsStandard && !setup.ladders.find((l) => l.ladder === 'STANDARD')!.followsStandard);
    const std = setup.ladders.find((l) => l.ladder === 'STANDARD')!;
    ok('each step in words, and who it tells by name', std.steps.map((s) => s.when).join('|') === "2 business hours before it's due|When it's missed|4 business hours overdue|8 business hours overdue|16 business hours overdue"
      && std.steps[3].recipients.map((r) => r.label).join() === 'Director of Virtual Operations,Its Account Manager' && std.steps[4].recipients[0].label === 'Chief Operating Officer' && std.steps[2].escalates, std.steps.map((s) => s.when));
    ok('who a step may tell: the three on the request, then every position', setup.recipients.slice(0, 3).map((r) => r.key).join() === 'ASSIGNEE,POD_LEADER,ACCOUNT_MANAGER'
      && setup.recipients.some((r) => r.key === COO && r.group === 'Everyone holding') && setup.recipients.some((r) => r.key === DVO));

    console.log('What a step may be');
    const save = (input: Record<string, unknown>, s: DeskScope = sOps) => saveEscalationStep(prisma, s, input, { ip: '10.0.0.3', userAgent: 'verify' });
    const why = async (input: Record<string, unknown>) => (await refusal(() => save(input)))?.message ?? 'saved';
    const good = { ladder: 'STANDARD', minutes: 720, recipients: [COO] };
    ok('a ladder', /Choose a ladder/.test(await why({ ...good, ladder: 'LATE' })) && /Choose a ladder/.test(await why({ ...good, ladder: undefined })));
    ok('a time: whole business minutes, 40 hours before to 160 after', /up to 40 business hours before/.test(await why({ ...good, minutes: '720' }))
      && /up to 40/.test(await why({ ...good, minutes: 7.5 })) && /up to 40/.test(await why({ ...good, minutes: -2401 })) && /up to 40/.test(await why({ ...good, minutes: 9601 })));
    ok('someone to tell, from the list, at most 10', /Choose who/.test(await why({ ...good, recipients: [] })) && /Choose who/.test(await why({ ...good, recipients: 'ASSIGNEE' }))
      && /Choose who/.test(await why({ ...good, recipients: [5] })) && /Choose who/.test(await why({ ...good, recipients: ['EVERYONE'] }))
      && /switched off or doesn't exist/.test(await why({ ...good, recipients: [positionKey('NOPE')] })) && /Choose who/.test(await why({ ...good, recipients: Array.from({ length: RECIPIENTS_PER_STEP_MAX + 1 }, () => 'ASSIGNEE') })));
    ok('only a step at or after the due time escalates', /at or after the due time/.test(await why({ ...good, minutes: -30, escalates: true })) && /whether this step escalates/.test(await why({ ...good, escalates: 'yes' })));
    ok('one step per time on a ladder, saying so', /already has a step at that time/.test(await why({ ...good, minutes: 240 })));
    ok('the Director may save one too; an AM may not', (await refusal(() => save(good, sAm)))?.status === 403);

    const { id: newId } = await save({ ...good, recipients: [COO, 'ACCOUNT_MANAGER', COO] });
    const created = await prisma.deskEscalationStep.findUniqueOrThrow({ where: { id: newId } });
    ok('a new step: who it tells, once each', created.ladder === 'STANDARD' && created.minutes === 720 && created.recipients.join() === `${COO},ACCOUNT_MANAGER` && !created.escalates && created.updatedById === ops.id);
    const audit1 = await prisma.deskAuditLog.findFirst({ where: { entityId: newId, action: 'escalation_step.changed' } });
    ok('…audited: who, from nothing to what', audit1?.actorId === ops.id && (audit1.metadata as Json).from === null && (audit1.metadata as Json).to.minutes === 720 && audit1.ipAddress === '10.0.0.3', audit1);
    const before = await prisma.deskAuditLog.count({ where: { entityId: newId } });
    await save({ id: newId, minutes: 720, recipients: [COO, 'ACCOUNT_MANAGER'] });
    ok('saving without a change writes nothing', (await prisma.deskAuditLog.count({ where: { entityId: newId } })) === before);
    ok('a step stays on its ladder', /stays on its ladder/.test((await refusal(() => save({ id: newId, ladder: 'URGENT' })))?.message ?? ''));
    ok('moving it onto another step\'s time: refused, saying so', /already has a step at that time/.test(await why({ id: newId, minutes: 480 })));
    ok('an unknown or malformed id: not found', (await refusal(() => save({ id: '5f0000000000000000000000', minutes: 1 })))?.status === 404 && (await refusal(() => save({ id: 'x' })))?.status === 404);

    console.log('One escalating step per ladder');
    const oldEscalating = (await prisma.deskEscalationStep.findFirstOrThrow({ where: { ladder: 'STANDARD', escalates: true } }));
    await save({ id: newId, escalates: true }, sDvo);
    const nowEscalating = await prisma.deskEscalationStep.findMany({ where: { ladder: 'STANDARD', escalates: true } });
    ok('choosing another step to escalate moves it there', nowEscalating.length === 1 && nowEscalating[0].id === newId, nowEscalating.map((s) => s.minutes));
    const moved = await prisma.deskAuditLog.findFirst({ where: { entityId: oldEscalating.id, action: 'escalation_step.changed' } });
    ok('…both changes audited, by the Director', moved?.actorId === dvo.id && (moved.metadata as Json).from.escalates === true && (moved.metadata as Json).to.escalates === false
      && (await prisma.deskAuditLog.count({ where: { entityId: newId, actorId: dvo.id } })) === 1);
    ok('…other ladders keep theirs', (await prisma.deskEscalationStep.count({ where: { ladder: 'EXPIRING', escalates: true } })) === 1);
    await save({ id: oldEscalating.id, escalates: true });

    console.log('Positions switched off');
    const temp = await prisma.deskPosition.create({ data: { code: `${TAG}_TEMP`, name: `${TAG} Temp`, department: 'VIRTUAL_OPERATIONS', reach: 'ALL', permissions: [], sortOrder: 999 } });
    const { id: tempStep } = await save({ ladder: 'EXPIRING', minutes: 30, recipients: [positionKey(temp.code)] });
    await prisma.deskPosition.update({ where: { id: temp.id }, data: { isActive: false } });
    const expSetup = (await getEscalationSetup(prisma, sOps)).ladders.find((l) => l.ladder === 'EXPIRING')!;
    ok('a step naming a switched-off position says so', expSetup.steps.find((s) => s.id === tempStep)?.recipients[0].label === `${TAG} Temp (switched off)`);
    ok('…it may stay on that step while editing', (await refusal(() => save({ id: tempStep, minutes: 45 }))) === null);
    ok('…but not be added to another', /switched off/.test(await why({ ladder: 'URGENT', minutes: 30, recipients: [positionKey(temp.code)] })));
    await removeEscalationStep(prisma, sOps, tempStep);

    console.log('Removing steps');
    await removeEscalationStep(prisma, sOps, newId);
    ok('removed, and audited', !(await prisma.deskEscalationStep.findUnique({ where: { id: newId } }))
      && (await prisma.deskAuditLog.findFirst({ where: { entityId: newId }, orderBy: { createdAt: 'desc' } }))?.metadata && ((await prisma.deskAuditLog.findFirst({ where: { entityId: newId }, orderBy: { createdAt: 'desc' } }))!.metadata as Json).to === null);
    ok('an unknown id: not found; an AM: refused', (await refusal(() => removeEscalationStep(prisma, sOps, '5f0000000000000000000000')))?.status === 404
      && (await refusal(() => removeEscalationStep(prisma, sAm, oldEscalating.id)))?.status === 403);
    const expiring = await prisma.deskEscalationStep.findMany({ where: { ladder: 'EXPIRING' } });
    for (const s of expiring) await removeEscalationStep(prisma, sOps, s.id);
    ok('an urgent or expiring ladder may be emptied: it then follows the standard one', (await getEscalationSetup(prisma, sOps)).ladders.find((l) => l.ladder === 'EXPIRING')!.followsStandard);
    const standard = await prisma.deskEscalationStep.findMany({ where: { ladder: 'STANDARD' }, orderBy: { minutes: 'asc' } });
    for (const s of standard.slice(1)) await removeEscalationStep(prisma, sOps, s.id);
    ok('the standard ladder keeps at least one step', /at least one step/.test((await refusal(() => removeEscalationStep(prisma, sOps, standard[0].id)))?.message ?? ''));
    for (let i = (await prisma.deskEscalationStep.count({ where: { ladder: 'URGENT' } })); i < STEPS_PER_LADDER_MAX; i++) await save({ ladder: 'URGENT', minutes: 10 + i, recipients: ['ASSIGNEE'] });
    ok(`up to ${STEPS_PER_LADDER_MAX} steps on a ladder`, /up to 10 steps/.test(await why({ ladder: 'URGENT', minutes: 500, recipients: ['ASSIGNEE'] })));

    console.log('A change reaches the next check');
    await prisma.deskEscalationStep.deleteMany({});
    await ensureEscalationLadders(prisma, `${TAG}-marker3`);
    const missed = await prisma.deskEscalationStep.findFirstOrThrow({ where: { ladder: 'STANDARD', minutes: 0 } });
    await save({ id: missed.id, recipients: ['ACCOUNT_MANAGER', COO] });
    const cal = await loadBusinessCalendar(prisma);
    let date = '2026-12-02';
    while (!isBusinessDay(date, cal)) date = addCalendarDays(date, 1);
    const now = zonedInstant(date, cal.dayStartMinute + 120, cal.timeZone);
    const task = await prisma.task.create({ data: {
      reference: 960_000_000 + (Date.now() % 30_000_000), agencyId: A.id, type: 'COI', title: `${TAG} late`, amId: am.id, createdById: owner.id, status: 'IN_PROGRESS',
      assigneeId: va.id, restrictedToUserIds: [], dueAt: new Date(now.getTime() - 30 * 60_000),
    } });
    outbox.splice(0);
    await runAlertCheck(prisma, { now, agencyIds: [A.id], jobId: `${TAG}-job` });
    ok('missed: now the AM and the COO, not the VA', ours().join() === 'am,ops' && (await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).alertMinutes === 0);

    console.log('The routes');
    const [tOps, tDvo, tAm] = await Promise.all([createSession(ops.id), createSession(dvo.id), createSession(am.id)]);
    const req = (method: string, token: string | null, body?: unknown) => new NextRequest('http://localhost/api/desk/admin/escalations', {
      method, headers: { ...(token ? { cookie: `session_token=${token}` } : {}), 'content-type': 'application/json' }, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    });
    ok('the ladders: 200 for the COO and the Director; 403 for an AM; 401 signed out', (await routeGet(req('GET', tOps))).status === 200 && (await routeGet(req('GET', tDvo))).status === 200
      && (await routeGet(req('GET', tAm))).status === 403 && (await routeGet(req('GET', null))).status === 401);
    const added = await routePost(req('POST', tDvo, { ladder: 'EXPIRING', minutes: 30, recipients: ['POD_LEADER'] }));
    const addedId = ((await added.json()) as Json).id;
    ok('adding a step through the route', added.status === 200 && !!(await prisma.deskEscalationStep.findUnique({ where: { id: addedId } })));
    ok('a bad body: 400; an AM: 403', (await routePost(req('POST', tOps, '[]'))).status === 400 && (await routePost(req('POST', tOps, { ladder: 'EXPIRING', minutes: 'soon', recipients: ['POD_LEADER'] }))).status === 400
      && (await routePost(req('POST', tAm, { ladder: 'EXPIRING', minutes: 31, recipients: ['POD_LEADER'] }))).status === 403);
    ok('removing through the route', (await routeDelete(req('DELETE', tAm, { id: addedId }))).status === 403 && (await routeDelete(req('DELETE', tOps, { id: addedId }))).status === 200
      && !(await prisma.deskEscalationStep.findUnique({ where: { id: addedId } })));

    console.log('The screens');
    const editor = read('app/components/desk/admin/EscalationEditor.tsx');
    ok('the editor: each ladder, its steps, who, edit, remove, add', ['desk-escalations', 'desk-escalation-step', 'desk-escalation-step-who', 'desk-escalation-step-edit', 'desk-escalation-step-remove', 'desk-escalation-form', 'desk-escalation-save'].every((t) => editor.includes(`"${t}"`))
      && editor.includes('desk-escalation-ladder-${l.ladder.toLowerCase()}') && editor.includes('desk-escalation-add-${l.ladder.toLowerCase()}'));
    ok('…before, missed or after, in business hours, with a preview in words', editor.includes('"BEFORE"') && editor.includes('"MISSED"') && editor.includes('"AFTER"') && editor.includes('stepMinutes(draft.hours, draft.side)') && editor.includes('whenLabel(minutes)'));
    ok('…a before-step can\'t escalate; one step per ladder; an empty ladder follows the standard one', editor.includes("disabled={draft.side === 'BEFORE'}") && editor.includes('only one step per ladder') && editor.includes('follow the standard ladder'));
    const page = read('app/(main)/super-admin/desk/escalations/page.tsx');
    ok('the page checks access on the server', page.includes("deskPageAccess('ADMIN', '/super-admin/desk/escalations')") && page.includes('<EscalationEditor'));
    const nav = Object.values(DESK_NAV).flat().find((i) => i.href === '/super-admin/desk/escalations') as Json;
    ok('in the menu, for operating rules administrators', !!nav && nav.module === 60 && JSON.stringify(nav.permissions) === '["settings.operations"]', nav);
    ok('the seed fills the ladders once', read('lib/desk/defaults.ts').includes('await ensureEscalationLadders(prisma)') && read('script/seed-desk.ts').includes('Escalation ladders:'));
  } catch (err) {
    fail++;
    console.error(err);
  } finally {
    await wipe();
    if (savedSteps) {
      await prisma.deskEscalationStep.deleteMany({});
      if (savedSteps.length) await prisma.deskEscalationStep.createMany({ data: savedSteps });
    }
    const leftUsers = await prisma.user.count({ where: { email: { startsWith: TAG } } });
    const leftTasks = await prisma.task.count({ where: { title: { startsWith: TAG } } });
    const leftJobs = await prisma.deskJobRun.count({ where: { id: { startsWith: TAG } } });
    const leftPositions = await prisma.deskPosition.count({ where: { code: { startsWith: TAG } } });
    ok('nothing left behind', leftUsers + leftTasks + leftJobs + leftPositions === 0, [leftUsers, leftTasks, leftJobs, leftPositions]);
    if (savedSteps) {
      const now = await prisma.deskEscalationStep.findMany();
      ok('the ladders are as they were', now.length === savedSteps.length && savedSteps.every((s) => now.some((x) => x.id === s.id && x.minutes === s.minutes && x.escalates === s.escalates && x.recipients.join() === s.recipients.join())));
    }
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
