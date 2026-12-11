/**
 * Module 61: in-app notifications and preferences.
 *
 *   npx tsx script/verify-desk-inbox.ts
 *
 * The catalogue (sides, mandatory and financial kinds); the in-app item each
 * notification leaves; email / in-app preferences and the mandatory kinds
 * they can't turn off; the new events (request confirmed and updated, a
 * document shared, credits expiring, moved away, QA ready, corrections, an
 * internal note, a charge to approve, access changed); nothing internal or
 * financial reaching the wrong person; the list (only one's own, only while
 * one may still see it, paging, unread, marking read); the routes. With
 * temporary agencies, people, positions and requests, all removed at the end.
 * No email is sent: a stand-in sender takes them.
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { DeskNotificationEvent, type UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createSession } from '../lib/auth';
import { can, DeskAccessError, resolveDeskScope, type DeskScope } from '../lib/desk/access';
import { postTaskNote, setTaskAssignee, setTaskEscalation, setTaskStatus, submitTask } from '../lib/desk/task-api';
import { allowedFor, noticeExpiringCredits, notifyAccessChanged, notifyStatusChanged, setNotificationSender } from '../lib/desk/notifications';
import {
  channelsFor, eventsForSide, NOTIFICATION_EVENTS, NOTIFICATION_KINDS, reachesSide, sideOfRole,
} from '../lib/desk/notification-catalogue';
import { getPreferences, INBOX_PAGE, listInbox, markInboxRead, setPreference, unreadCount } from '../lib/desk/inbox';
import { addTaskDocument, type DocumentStore } from '../lib/desk/task-documents';
import { setVaPermissions } from '../lib/desk/pod-admin';
import { updateTeamMember } from '../lib/desk/team';
import { addPositionHolder, removePositionHolder, updatePosition } from '../lib/desk/positions';
import { GET as listRoute } from '../app/api/desk/notifications/route';
import { GET as unreadRoute } from '../app/api/desk/notifications/unread/route';
import { POST as readRoute } from '../app/api/desk/notifications/read/route';
import { GET as prefsGet, PUT as prefsPut } from '../app/api/desk/notifications/preferences/route';

// Belt and braces: nothing here may reach a real inbox.
process.env.RESEND_API_KEY = '';
delete process.env.DESK_EMAIL_NOTIFICATIONS;

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail ? `  [${detail}]` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};

const TAG = `m61test${Date.now()}`;
const cleanup = { agencyIds: [] as string[], userIds: [] as string[], podIds: [] as string[], positionIds: [] as string[] };
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Mail { to: string; subject: string; html: string; text?: string }
const outbox: Mail[] = [];
const archive: Mail[] = [];
setNotificationSender(async (p) => { outbox.push(p); archive.push(p); return { ok: true, id: `stub-${archive.length}` }; });
const take = () => outbox.splice(0, outbox.length);
const to = (mails: Mail[]) => mails.map((m) => m.to).sort();

const PDF = new TextEncoder().encode('%PDF-1.4\n%m61\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
function memoryStore(): DocumentStore {
  const files = new Map<string, Uint8Array>();
  return {
    configured: () => true,
    put: async (key, b) => { files.set(key, b); },
    link: async (key) => `https://files.example.test/${encodeURIComponent(key)}`,
    remove: async (key) => { files.delete(key); },
  };
}

const refusal = async (fn: () => Promise<unknown>) => {
  try { await fn(); return null; } catch (err) { return err instanceof DeskAccessError ? { status: err.status, code: err.code, message: err.message } : { status: -1, code: String(err), message: '' }; }
};

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  const userId = { in: cleanup.userIds };
  await prisma.deskNotification.deleteMany({ where: { OR: [{ agencyId }, { recipientId: userId }] } });
  await prisma.deskInboxItem.deleteMany({ where: { OR: [{ agencyId }, { recipientId: userId }] } });
  await prisma.deskNotificationPreference.deleteMany({ where: { userId } });
  await prisma.deskCreditLot.deleteMany({ where: { agencyId } });
  await prisma.agencyOverageSettings.deleteMany({ where: { agencyId } });
  await prisma.deskMessage.deleteMany({ where: { agencyId } });
  await prisma.deskMessageRead.deleteMany({ where: { OR: [{ agencyId }, { userId }] } });
  await prisma.taskDocument.deleteMany({ where: { agencyId } });
  await prisma.taskEvent.deleteMany({ where: { agencyId } });
  await prisma.task.deleteMany({ where: { agencyId, parentTaskId: { not: null } } });
  await prisma.task.deleteMany({ where: { agencyId } });
  await prisma.agencyPodAccess.deleteMany({ where: { OR: [{ agencyId }, { podId: { in: cleanup.podIds } }] } });
  await prisma.podMember.deleteMany({ where: { podId: { in: cleanup.podIds } } });
  await prisma.pod.deleteMany({ where: { id: { in: cleanup.podIds } } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskStaffPermission.deleteMany({ where: { userId } });
  await prisma.deskPositionHolder.deleteMany({ where: { OR: [{ userId }, { positionId: { in: cleanup.positionIds } }] } });
  await prisma.deskPosition.deleteMany({ where: { id: { in: cleanup.positionIds } } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: userId }, { entityId: { in: [...cleanup.userIds, ...cleanup.positionIds] } }] } });
  await prisma.session.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
}

function catalogue() {
  console.log('The catalogue');
  const all = Object.values(DeskNotificationEvent);
  ok('every kind of notification is described', all.length === NOTIFICATION_EVENTS.length && all.every((e) => !!NOTIFICATION_KINDS[e]));
  const internal: DeskNotificationEvent[] = ['REQUEST_RECEIVED', 'TASK_ASSIGNED', 'TASK_REASSIGNED', 'AGENCY_REPLIED', 'INTERNAL_NOTE', 'QA_READY', 'CORRECTIONS_REQUESTED',
    'TASK_DUE_SOON', 'TASK_OVERDUE', 'TASK_ESCALATED', 'OVERAGE_AUTH_UNANSWERED', 'CHARGE_APPROVAL_NEEDED'];
  const agency = eventsForSide('AGENCY');
  ok('nothing internal is an agency kind (QA, staffing, internal notes, reassignments, escalations, charges)', !internal.some((e) => agency.includes(e)), agency.join());
  ok('agency kinds: confirmations, updates, needs attention, completions, documents, messages, authorisations, credits, access, renewals started (Module 63)',
    agency.slice().sort().join() === ['REQUEST_CONFIRMED', 'REQUEST_UPDATED', 'NEEDS_ATTENTION', 'REQUEST_COMPLETED', 'DOCUMENT_SHARED', 'MESSAGE_RECEIVED', 'OVERAGE_AUTH_REQUESTED', 'CREDITS_EXPIRING', 'ACCESS_CHANGED', 'RENEWAL_STARTED'].sort().join(), agency.join());
  const staff = eventsForSide('STAFF');
  ok('staff kinds: the internal ones, messages and access; none of the agency\'s own', internal.every((e) => staff.includes(e)) && staff.includes('MESSAGE_RECEIVED') && staff.includes('ACCESS_CHANGED')
    && !staff.some((e) => ['REQUEST_CONFIRMED', 'REQUEST_UPDATED', 'NEEDS_ATTENTION', 'REQUEST_COMPLETED', 'DOCUMENT_SHARED', 'OVERAGE_AUTH_REQUESTED', 'CREDITS_EXPIRING'].includes(e)));
  const mandatory = NOTIFICATION_EVENTS.filter((e) => NOTIFICATION_KINDS[e].mandatory).sort().join();
  ok('mandatory: critical deadlines, required approvals, security', mandatory === ['TASK_OVERDUE', 'TASK_ESCALATED', 'OVERAGE_AUTH_REQUESTED', 'OVERAGE_AUTH_UNANSWERED', 'CHARGE_APPROVAL_NEEDED', 'ACCESS_CHANGED'].sort().join(), mandatory);
  const financial = NOTIFICATION_EVENTS.filter((e) => NOTIFICATION_KINDS[e].financial).sort().join();
  ok('financial: overage authorisation and credits, both agency kinds', financial === 'CREDITS_EXPIRING,OVERAGE_AUTH_REQUESTED' && NOTIFICATION_EVENTS.filter((e) => NOTIFICATION_KINDS[e].financial).every((e) => NOTIFICATION_KINDS[e].side === 'AGENCY'));
  ok('a mandatory kind is always both ways, whatever was chosen', JSON.stringify(channelsFor('TASK_OVERDUE', { email: false, inApp: false })) === '{"email":true,"inApp":true}');
  ok('otherwise the choice, else the default', JSON.stringify(channelsFor('TASK_ASSIGNED', { email: false, inApp: true })) === '{"email":false,"inApp":true}'
    && JSON.stringify(channelsFor('INTERNAL_NOTE')) === '{"email":false,"inApp":true}' && JSON.stringify(channelsFor('TASK_ASSIGNED', null)) === '{"email":true,"inApp":true}');
  ok('sides by role', sideOfRole('ADMIN') === 'AGENCY' && sideOfRole('CSR') === 'AGENCY' && sideOfRole('DESK_VA') === 'STAFF' && sideOfRole('SUPER_ADMIN') === 'STAFF' && sideOfRole('USER') === null);
  ok('a kind for both sides reaches both; nobody\'s side reaches nothing', reachesSide('MESSAGE_RECEIVED', 'AGENCY') && reachesSide('MESSAGE_RECEIVED', 'STAFF') && !reachesSide('MESSAGE_RECEIVED', null) && !reachesSide('QA_READY', 'AGENCY'));
}

(async () => {
  try {
    catalogue();

    const mkAgency = async (n: string) => { const a = await prisma.agency.create({ data: { name: `${TAG} ${n}`, deskEnabled: true } }); cleanup.agencyIds.push(a.id); return a; };
    const mkUser = async (n: string, role: UserRole, agencyId: string | null = null, extra: object = {}) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, role, agencyId, firstName: `${TAG}${n}`, lastName: 'Q', passwordHash: 'x', mustChangePassword: false, ...extra } });
      cleanup.userIds.push(u.id); return u;
    };
    const A = await mkAgency('Harbor');
    const B = await mkAgency('Other');
    const owner = await mkUser('owner', 'ADMIN', A.id);
    const producer = await mkUser('producer', 'AGENT', A.id);
    const payer = await mkUser('payer', 'AGENT', A.id);
    const csr = await mkUser('csr', 'CSR', A.id, { bookAccess: 'ALL' });
    const ownerB = await mkUser('ownerb', 'ADMIN', B.id);
    const am = await mkUser('am', 'ACCOUNT_MANAGER');
    const ops = await mkUser('ops', 'DESK_ADMIN');
    const va = await mkUser('va', 'DESK_VA');
    const va2 = await mkUser('va2', 'DESK_VA');
    const superAdmin = await mkUser('super', 'SUPER_ADMIN');
    await prisma.agencyDeskAssignment.create({ data: { agencyId: A.id, primaryAmId: am.id } });
    const pod = await prisma.pod.create({ data: { code: TAG, name: `${TAG} Pod` } }); cleanup.podIds.push(pod.id);
    await prisma.podMember.createMany({ data: [{ podId: pod.id, userId: va.id }, { podId: pod.id, userId: va2.id }] });
    await prisma.agencyPodAccess.create({ data: { agencyId: A.id, podId: pod.id } });
    const mail = (u: { email: string }) => u.email;
    const scope = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sOwner, sProducer, sCsr, sAm, sOps, sVa, sVa2, sSuper] = await Promise.all([owner, producer, csr, am, ops, va, va2, superAdmin].map(scope));

    const file = async (s: DeskScope, title: string, extra: object = {}) => {
      const view = await submitTask(prisma, s, { type: 'COI', title: `${TAG} ${title}`, description: `${TAG} secret details for ${title}`, ...extra }) as Json;
      await prisma.task.update({ where: { id: view.id }, data: { podId: pod.id } });
      return view.id as string;
    };
    const items = (u: { id: string }, extra: object = {}) => prisma.deskInboxItem.findMany({ where: { recipientId: u.id, ...extra }, orderBy: { createdAt: 'asc' } });
    const events = async (u: { id: string }, since: Date) => (await items(u, { createdAt: { gte: since } })).map((i) => i.event).join();
    const mark = () => new Date(Date.now() - 1);

    console.log('Every notification is also in-app');
    take();
    const t1 = await file(sOwner, 'Owner request');
    const t1Row = await prisma.task.findUniqueOrThrow({ where: { id: t1 } });
    const [confirm] = await items(owner, { taskId: t1 });
    ok('the sender has "We received request #…", unread, linking to their request page',
      confirm?.event === 'REQUEST_CONFIRMED' && confirm.headline === `We received request #${t1Row.reference}` && confirm.link === `/desk/requests/${t1}` && !confirm.readAt && confirm.agencyId === A.id, JSON.stringify(confirm));
    const [received] = await items(am, { taskId: t1 });
    ok('the Account Manager has "New request", linking to the staff workspace', received?.event === 'REQUEST_RECEIVED' && received.link === `/desk-ops/tasks/${t1}` && received.linkLabel === 'Open the request');
    ok('and both were emailed, with the full address of the same page', to(take()).join() === [mail(am), mail(owner)].sort().join()
      && archive.some((m) => m.to === mail(owner) && m.html.includes(`/desk/requests/${t1}`) && /https?:\/\//.test(m.html)));
    ok('a link in-app is a path on this site, never a full address', !(await prisma.deskInboxItem.findMany({ where: { recipientId: { in: cleanup.userIds } } })).some((i) => !i.link.startsWith('/') || i.link.startsWith('//')));

    console.log('Preferences');
    ok('email off: in-app only', !!(await setPreference(prisma, sOwner, { event: 'REQUEST_CONFIRMED', email: false, inApp: true })));
    take();
    let since = mark();
    const t2 = await file(sOwner, 'Second');
    ok('…the sender has the item and no email; the AM still has both', (await events(owner, since)) === 'REQUEST_CONFIRMED' && to(take()).join() === mail(am) && (await events(am, since)) === 'REQUEST_RECEIVED');
    await setPreference(prisma, sOwner, { event: 'REQUEST_CONFIRMED', email: true, inApp: false });
    since = mark();
    await file(sOwner, 'Third');
    ok('in-app off: email only', (await events(owner, since)) === '' && to(take()).includes(mail(owner)));
    await setPreference(prisma, sOwner, { event: 'REQUEST_CONFIRMED', email: false, inApp: false });
    since = mark();
    await file(sOwner, 'Fourth');
    ok('both off: neither', (await events(owner, since)) === '' && !to(take()).includes(mail(owner)));
    ok('one person\'s choice is theirs alone', (await prisma.deskNotificationPreference.count({ where: { userId: owner.id } })) === 1 && (await prisma.deskNotificationPreference.count({ where: { userId: { in: cleanup.userIds.filter((id) => id !== owner.id) } } })) === 0);
    await prisma.deskNotificationPreference.deleteMany({ where: { userId: owner.id } });

    let r = await refusal(() => setPreference(prisma, sOwner, { event: 'OVERAGE_AUTH_REQUESTED', email: false, inApp: true }));
    ok('a mandatory kind can\'t be turned off (409)', r?.status === 409 && r.code === 'MANDATORY', JSON.stringify(r));
    r = await refusal(() => setPreference(prisma, sOwner, { event: 'TASK_ASSIGNED', email: false, inApp: false }));
    ok('an agency user can\'t set a staff kind (400)', r?.status === 400);
    r = await refusal(() => setPreference(prisma, sAm, { event: 'REQUEST_CONFIRMED', email: false, inApp: false }));
    ok('nor staff an agency one', r?.status === 400);
    r = await refusal(() => setPreference(prisma, sAm, { event: 'NOT_A_KIND', email: false, inApp: false }));
    const r2 = await refusal(() => setPreference(prisma, sAm, { event: 'TASK_ASSIGNED', email: 'no', inApp: true }));
    ok('an unknown kind, or a choice that isn\'t on / off (400)', r?.status === 400 && r2?.status === 400);
    const agencyPrefs = await getPreferences(prisma, sOwner);
    const listed = agencyPrefs.groups.flatMap((g) => g.kinds.map((k) => k.event));
    ok('an agency user is offered exactly the agency kinds', listed.slice().sort().join() === eventsForSide('AGENCY').slice().sort().join());
    const authRow = agencyPrefs.groups.flatMap((g) => g.kinds).find((k) => k.event === 'OVERAGE_AUTH_REQUESTED');
    ok('a mandatory kind is shown as always sent', authRow?.mandatory === 'Always sent: an approval is needed.' && authRow.email && authRow.inApp);
    const staffPrefs = await getPreferences(prisma, sVa);
    ok('staff are offered the staff kinds', staffPrefs.groups.flatMap((g) => g.kinds.map((k) => k.event)).slice().sort().join() === eventsForSide('STAFF').slice().sort().join());
    ok('nothing chosen: the defaults', staffPrefs.groups.flatMap((g) => g.kinds).every((k) => k.email === (NOTIFICATION_KINDS[k.event].mandatory ? true : NOTIFICATION_KINDS[k.event].email)));

    // A stored choice can't silence a mandatory kind either (one written straight to the database).
    await prisma.deskNotificationPreference.create({ data: { userId: am.id, event: 'TASK_ESCALATED', email: false, inApp: false } });
    take();
    since = mark();
    await setTaskEscalation(prisma, sOps, t1, { escalate: true, reason: `${TAG} escalation reason` });
    ok('escalated: the AM is told both ways despite a stored "off"', (await events(am, since)) === 'TASK_ESCALATED' && to(take()).includes(mail(am)));
    ok('the agency hears nothing about an escalation', (await events(owner, since)) === '');
    await setTaskEscalation(prisma, sOps, t1, { escalate: false, reason: 'ok' });

    console.log('Staff: moved away, QA, corrections, internal notes');
    await setTaskAssignee(prisma, sAm, t1, { assigneeId: va.id });
    take();
    since = mark();
    await setTaskAssignee(prisma, sAm, t1, { assigneeId: va2.id });
    const moved = (await items(va, { createdAt: { gte: since } }))[0];
    ok('reassigned: the VA who had it is told in-app, not by email (the default)', moved?.event === 'TASK_REASSIGNED' && to(take()).join() === mail(va2), moved?.event);
    ok('…saying who gave it away, linking to their own tasks', !!moved?.detail.includes(`${TAG}am Q gave a request for ${TAG} Harbor`) && moved?.link === '/desk-ops/my-tasks', moved?.detail);
    since = mark();
    await setTaskAssignee(prisma, sAm, t1, { assigneeId: null });
    ok('returned to the queue: the VA who had it is told so', !!(await items(va2, { createdAt: { gte: since } }))[0]?.detail.includes('returned to the queue'));
    since = mark();
    await setTaskAssignee(prisma, sVa, t1, { assigneeId: va.id });
    await setTaskAssignee(prisma, sVa, t1, { assigneeId: null });
    ok('giving up your own work: nobody is told it moved', (await events(va, since)) === '');
    await setTaskAssignee(prisma, sAm, t1, { assigneeId: va.id });
    take();
    since = mark();
    await setTaskStatus(prisma, sVa, t1, { status: 'IN_PROGRESS' });
    const started = (await items(owner, { createdAt: { gte: since } }))[0];
    ok('work starts: the agency is told in-app ("in progress"), no email', started?.event === 'REQUEST_UPDATED' && started.headline === `Request #${t1Row.reference} is in progress` && take().length === 0);
    since = mark();
    await setTaskStatus(prisma, sVa, t1, { status: 'WAITING_ON_CARRIER', reason: `${TAG} carrier reason` });
    await setTaskStatus(prisma, sVa, t1, { status: 'IN_PROGRESS' });
    ok('waiting on the carrier and back: still "in progress" to the agency, nothing new', (await events(owner, since)) === '');
    take();
    since = mark();
    await setTaskStatus(prisma, sVa, t1, { status: 'QA_REVIEW' });
    ok('sent to QA review: the Account Manager is told, both ways', (await events(am, since)) === 'QA_READY' && to(take()).join() === mail(am));
    ok('…not the VA who sent it, and not the agency', (await events(va, since)) === '' && (await events(owner, since)) === '');
    since = mark();
    await setTaskStatus(prisma, sAm, t1, { status: 'IN_PROGRESS' });
    ok('sent back from QA: the VA is told corrections are needed', (await events(va, since)) === 'CORRECTIONS_REQUESTED' && to(take()).join() === mail(va));
    ok('…and the agency hears nothing (still in progress to them)', (await events(owner, since)) === '');
    since = mark();
    await postTaskNote(prisma, sAm, t1, { body: `${TAG} internal note text` });
    ok('an internal note: the VA who has it is told in-app, not the author, no email', (await events(va, since)) === 'INTERNAL_NOTE' && (await events(am, since)) === '' && take().length === 0);
    ok('…and nobody at the agency', (await prisma.deskInboxItem.count({ where: { createdAt: { gte: since }, recipientId: { in: [owner.id, producer.id, csr.id, payer.id] } } })) === 0);
    since = mark();
    await postTaskNote(prisma, sVa, t1, { body: `${TAG} shared note text`, visibility: 'AGENCY' });
    const sharedNote = (await items(owner, { createdAt: { gte: since } }))[0];
    ok('a note shared with the agency: the sender is told in-app', sharedNote?.event === 'REQUEST_UPDATED' && sharedNote.headline === `New note on request #${t1Row.reference}`);
    ok('…and no staff member is', (await events(am, since)) === '' && (await events(va, since)) === '');
    since = mark();
    await postTaskNote(prisma, sOwner, t1, { body: `${TAG} agency note text` });
    ok('the agency replies: the VA is told (as before), in-app too', (await events(va, since)) === 'AGENCY_REPLIED');
    take();
    since = mark();
    await setTaskStatus(prisma, sAm, t2, { status: 'CANCELLED', reason: `${TAG} cancel reason` });
    const cancelled = (await items(owner, { createdAt: { gte: since }, taskId: t2 }))[0];
    ok('cancelled by the Desk team: the agency is told "was cancelled", in-app', cancelled?.headline === `Request #${(await prisma.task.findUniqueOrThrow({ where: { id: t2 } })).reference} was cancelled`, cancelled?.headline);
    since = mark();
    await setTaskStatus(prisma, sAm, t2, { status: 'NEW', reason: 'reopened' });
    ok('reopened to "received": no update (only started, resumed, cancelled)', (await events(owner, since)) === '');

    console.log('A charge to approve');
    const live = await prisma.task.findUniqueOrThrow({ where: { id: t1 } });
    since = mark();
    take();
    await notifyStatusChanged(prisma, { ...live, status: 'COMPLETED', billingClass: 'OVERAGE', billingStatus: 'UNBILLED', chargeApproval: null }, va.id, 'IN_PROGRESS');
    const approvers = [ops, am, va, va2].filter((_, i) => can([sOps, sAm, sVa, sVa2][i], 'charges.approve'));
    const toldCharge = (await prisma.deskInboxItem.findMany({ where: { createdAt: { gte: since }, event: 'CHARGE_APPROVAL_NEEDED', taskId: t1 }, select: { recipientId: true } })).map((i) => i.recipientId);
    ok('completed as an overage: those whose position approves charges are told (the Operations Manager)', toldCharge.includes(ops.id) && approvers.every((p) => toldCharge.includes(p.id)), toldCharge.join());
    ok('…not anyone whose position doesn\'t (the VAs)', !toldCharge.includes(va.id) && !toldCharge.includes(va2.id) && (can(sAm, 'charges.approve') || !toldCharge.includes(am.id)));
    ok('…both ways, no amount, linking to Charges', archive.some((m) => m.to === mail(ops) && m.subject === `A charge on request #${t1Row.reference} needs approval`)
      && (await prisma.deskInboxItem.findFirst({ where: { recipientId: ops.id, event: 'CHARGE_APPROVAL_NEEDED', taskId: t1 } }))?.link === '/desk-ops/charges'
      && !archive.some((m) => m.subject.includes('needs approval') && /\$\d/.test(m.text ?? '')));
    ok('…and the agency hears it was completed, never about the charge', (await events(owner, since)) === 'REQUEST_COMPLETED');
    since = mark();
    await notifyStatusChanged(prisma, { ...live, status: 'COMPLETED', billingClass: 'INCLUDED', billingStatus: 'UNBILLED', chargeApproval: null }, va.id, 'IN_PROGRESS');
    await notifyStatusChanged(prisma, { ...live, status: 'COMPLETED', billingClass: 'OVERAGE', billingStatus: 'UNBILLED', chargeApproval: 'APPROVED' }, va.id, 'IN_PROGRESS');
    ok('included work, or a charge already decided: no approval notice', (await prisma.deskInboxItem.count({ where: { createdAt: { gte: since }, event: 'CHARGE_APPROVAL_NEEDED' } })) === 0);

    console.log('A document shared with the agency');
    const store = memoryStore();
    const t3 = await file(sOwner, 'Doc request');
    take();
    since = mark();
    await addTaskDocument(prisma, sAm, t3, { fileName: `${TAG} internal file.pdf`, bytes: PDF, sensitivity: 'GENERAL' }, {}, store);
    ok('an internal file: nobody is told', (await events(owner, since)) === '' && take().length === 0);
    await addTaskDocument(prisma, sAm, t3, { fileName: `${TAG} certificate.pdf`, bytes: PDF, sensitivity: 'GENERAL', visibility: 'AGENCY' }, {}, store);
    const docItem = (await items(owner, { createdAt: { gte: since } }))[0];
    ok('a file shared with the agency: its sender is told, both ways', docItem?.event === 'DOCUMENT_SHARED' && to(take()).join() === mail(owner));
    ok('…never by the file\'s name', !docItem?.detail.includes('certificate') && !docItem?.headline.includes('certificate') && !archive.some((m) => `${m.subject}${m.text}`.includes('certificate')));
    since = mark();
    await addTaskDocument(prisma, sOwner, t3, { fileName: `${TAG} from agency.pdf`, bytes: PDF, sensitivity: 'GENERAL' }, {}, store);
    ok('a file the agency attached: the agency isn\'t told about its own', (await prisma.deskInboxItem.count({ where: { createdAt: { gte: since }, event: 'DOCUMENT_SHARED' } })) === 0);

    console.log('Access changed (security)');
    take();
    since = mark();
    await setVaPermissions(prisma, sOps, va.id, ['FINANCIAL']);
    const grant = (await items(va, { createdAt: { gte: since } }))[0];
    ok('a VA given Financial documents is told, both ways', grant?.event === 'ACCESS_CHANGED' && !!grant.detail.includes('You can now open financial documents.') && to(take()).join() === mail(va), grant?.detail);
    ok('…a notice about themselves (no agency), linking to Desk Operations; not to whoever made the change', grant?.agencyId === null && grant.link === '/desk-ops' && (await events(ops, since)) === '');
    since = mark();
    await setVaPermissions(prisma, sOps, va.id, []);
    ok('taken away: told so', !!(await items(va, { createdAt: { gte: since } }))[0]?.detail.includes('You can no longer open financial documents.'));
    since = mark();
    await setVaPermissions(prisma, sOps, va.id, []);
    ok('no change: no notice', (await events(va, since)) === '');

    await prisma.deskNotificationPreference.create({ data: { userId: producer.id, event: 'ACCESS_CHANGED', email: false, inApp: false } });
    take();
    since = mark();
    await updateTeamMember(prisma, sOwner, producer.id, { bookAccess: 'ALL' });
    const book = (await items(producer, { createdAt: { gte: since } }))[0];
    ok('an agency user given the whole book is told, despite a stored "off"', book?.event === 'ACCESS_CHANGED' && book.agencyId === A.id && book.link === '/desk' && to(take()).join() === mail(producer), book?.detail);
    ok('…in words about the book, not who changed it', book?.detail.startsWith("You now see all of your agency's accounts."));
    since = mark();
    await updateTeamMember(prisma, sOwner, csr.id, { role: 'AGENT' });
    ok('a role change: told their role changed', !!(await items(csr, { createdAt: { gte: since } }))[0]?.detail.startsWith('Your role in your agency changed'));
    ok('the Owner / Admin who did it isn\'t told', (await events(owner, since)) === '');

    const pos = async (n: string, permissions: string[]) => {
      const p = await prisma.deskPosition.create({ data: { code: `${TAG}_${n}`, name: `${TAG} ${n}`, department: 'AGENCY_OPERATIONS', reach: 'ASSIGNED', permissions } });
      cleanup.positionIds.push(p.id); return p;
    };
    const P1 = await pos('P1', ['accounts.view', 'messages.agency']);
    const P2 = await pos('P2', ['accounts.view']);
    since = mark();
    await addPositionHolder(prisma, sSuper, P1.id, { userId: am.id });
    ok('given a position: told which', (await items(am, { createdAt: { gte: since }, event: 'ACCESS_CHANGED' }))[0]?.detail.startsWith(`You were given the position ${TAG} P1.`));
    await addPositionHolder(prisma, sSuper, P2.id, { userId: am.id });
    since = mark();
    await removePositionHolder(prisma, sSuper, P1.id, am.id);
    ok('a position taken away: told which', (await items(am, { createdAt: { gte: since }, event: 'ACCESS_CHANGED' }))[0]?.detail.startsWith(`Your position ${TAG} P1 was taken away.`));
    since = mark();
    await updatePosition(prisma, sSuper, P2.id, { permissions: ['accounts.view', 'messages.agency'] });
    ok('what a position allows changes: everyone holding it is told', (await items(am, { createdAt: { gte: since }, event: 'ACCESS_CHANGED' }))[0]?.detail.startsWith(`What your position ${TAG} P2 allows changed.`));
    since = mark();
    await updatePosition(prisma, sSuper, P2.id, { description: 'Just words' });
    ok('only its description changes: nobody is told', (await events(am, since)) === '');
    ok('the Super Admin who made the changes isn\'t told', (await items(superAdmin)).length === 0);
    since = mark();
    await notifyAccessChanged(prisma, [va2.id, ops.id], ops.id, 'Test change.');
    ok('whoever made a change is left out even when listed', (await events(va2, since)) === 'ACCESS_CHANGED' && (await events(ops, since)) === '');

    console.log('Credits expiring (financial)');
    await prisma.agencyOverageSettings.create({ data: { agencyId: A.id, authoriserIds: [payer.id] } });
    const now = new Date();
    const days = (n: number) => new Date(now.getTime() + n * 86_400_000);
    const lot = (key: string, agencyId: string, available: number, expiresAt: Date) => prisma.deskCreditLot.create({
      data: { key: `${TAG}-${key}`, agencyId, kind: 'ADJUSTMENT', issuedAt: now, expiresAt, issued: available, available },
    });
    const l1 = await lot('l1', A.id, 4, days(10));
    const l2 = await lot('l2', A.id, 2, days(20));
    const l3 = await lot('l3', A.id, 5, days(60));
    await lot('l4', B.id, 0, days(5));
    take();
    since = mark();
    ok('one agency told', (await noticeExpiringCredits(prisma, { now, agencyIds: [A.id, B.id] })) === 1);
    const credit = await prisma.deskInboxItem.findMany({ where: { createdAt: { gte: since }, event: 'CREDITS_EXPIRING' } });
    ok('its Owner / Admin and the person it named to authorise are told; nobody else', credit.map((i) => i.recipientId).sort().join() === [owner.id, payer.id].sort().join() && to(take()).join() === [mail(owner), mail(payer)].sort().join(), credit.map((i) => i.recipientId).join());
    ok('"6 remarketing credits expire soon", the first date given', credit[0]?.headline === '6 remarketing credits expire soon' && !!credit[0]?.detail.includes(days(10).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })), credit[0]?.detail);
    const lots = await prisma.deskCreditLot.findMany({ where: { id: { in: [l1.id, l2.id, l3.id] } } });
    ok('the lots within 30 days are marked; the later one isn\'t', lots.filter((l) => l.expiryNoticeAt).map((l) => l.id).sort().join() === [l1.id, l2.id].sort().join());
    ok('told once: the next run says nothing', (await noticeExpiringCredits(prisma, { now, agencyIds: [A.id, B.id] })) === 0 && take().length === 0);
    process.env.DESK_EMAIL_NOTIFICATIONS = 'off';
    await prisma.deskCreditLot.update({ where: { id: l3.id }, data: { expiresAt: days(15) } });
    ok('switched off: nothing, and nothing marked', (await noticeExpiringCredits(prisma, { now, agencyIds: [A.id] })) === 0 && !(await prisma.deskCreditLot.findUniqueOrThrow({ where: { id: l3.id } })).expiryNoticeAt);
    delete process.env.DESK_EMAIL_NOTIFICATIONS;
    // The scheduled run isn't run here (it would reach every agency); its source must call the notice, after the credits are caught up.
    const job = readFileSync('lib/desk/credit-admin.ts', 'utf8');
    ok('the scheduled credit run tells agencies, after issuing and expiring', /syncAllCredits\(db, now\)[\s\S]*expiryNotices = await noticeExpiringCredits\(db, \{ now \}\)/.test(job));

    console.log('Never the wrong person');
    const people = await prisma.user.findMany({ where: { id: { in: [owner.id, producer.id, csr.id, payer.id, ownerB.id, am.id, va.id] } }, select: { id: true, email: true, firstName: true, lastName: true, role: true, agencyId: true } });
    const ids = async (event: DeskNotificationEvent, agencyId: string | null) => (await allowedFor(prisma, { event, agencyId }, people)).map((p) => p.id).sort().join();
    ok('a financial notice: only the agency\'s authorised users (not a producer or CSR)', (await ids('CREDITS_EXPIRING', A.id)) === [owner.id, payer.id].sort().join());
    ok('an internal one: never an agency user', (await ids('TASK_ESCALATED', A.id)) === [am.id, va.id].sort().join());
    ok('an agency one: only that agency\'s users, never staff or another agency', (await ids('REQUEST_UPDATED', A.id)) === [owner.id, producer.id, csr.id, payer.id].sort().join());
    ok('an agency notice with no agency: nobody at an agency', (await ids('ACCESS_CHANGED', null)) === [am.id, va.id].sort().join());

    console.log('The list');
    const view = await listInbox(prisma, sOwner);
    ok('only one\'s own, newest first', view.items.length > 0 && view.items.every((i, n) => n === 0 || i.createdAt <= view.items[n - 1].createdAt)
      && (await prisma.deskInboxItem.count({ where: { recipientId: owner.id } })) === view.items.length);
    ok('the unread count matches', view.unread === view.items.filter((i) => !i.read).length && view.unread === await unreadCount(prisma, sOwner));
    // Items that must stay hidden, written straight to the database.
    const raw = (recipientId: string, event: DeskNotificationEvent, extra: object = {}) => prisma.deskInboxItem.create({
      data: { recipientId, event, agencyId: A.id, headline: `${TAG} raw ${event}`, detail: 'raw', link: '/desk', linkLabel: 'x', ...extra },
    });
    const before = view.items.length;
    await raw(owner.id, 'TASK_ESCALATED');
    await raw(owner.id, 'REQUEST_UPDATED', { agencyId: B.id });
    const forProducer = await raw(producer.id, 'CREDITS_EXPIRING');
    await raw(producer.id, 'MESSAGE_RECEIVED', { messageId: t1Row.id });
    ok('a staff kind, or another agency\'s, is never listed to an agency user', (await listInbox(prisma, sOwner)).items.length === before && (await unreadCount(prisma, sOwner)) === view.unread);
    const sProducerNow = await scope(producer);
    ok('a financial notice isn\'t listed to someone who isn\'t authorised', !(await listInbox(prisma, sProducerNow)).items.some((i) => i.id === forProducer.id));
    await prisma.agencyOverageSettings.update({ where: { agencyId: A.id }, data: { authoriserIds: [payer.id, producer.id] } });
    ok('…and is once they are named', (await listInbox(prisma, sProducerNow)).items.some((i) => i.id === forProducer.id));
    ok('a message notice is listed only while they take part in the conversation (whole book: yes)', (await listInbox(prisma, sProducerNow)).items.some((i) => i.event === 'MESSAGE_RECEIVED'));
    await prisma.user.update({ where: { id: producer.id }, data: { bookAccess: 'ASSIGNED' } });
    ok('…assigned accounts only: no', !(await listInbox(prisma, await scope(producer))).items.some((i) => i.event === 'MESSAGE_RECEIVED'));

    // The second VA no longer has t1 (it was moved away from them); restricted to the first VA, they can't open it.
    const vaBefore = await listInbox(prisma, sVa2);
    const aboutT1 = await prisma.deskInboxItem.count({ where: { recipientId: va2.id, taskId: t1 } });
    await prisma.task.update({ where: { id: t1 }, data: { restrictedToUserIds: [va.id] } });
    const vaAfter = await listInbox(prisma, sVa2);
    ok('a request they can no longer open: what was said about it is hidden', aboutT1 >= 2 && vaAfter.items.length === vaBefore.items.length - aboutT1, `${aboutT1} ${vaBefore.items.length} ${vaAfter.items.length}`);
    ok('…and not counted', vaAfter.unread === vaBefore.unread - aboutT1 && vaAfter.unread === await unreadCount(prisma, sVa2));
    ok('the VA it is restricted to still sees theirs', (await listInbox(prisma, sVa)).items.length === (await prisma.deskInboxItem.count({ where: { recipientId: va.id } })));
    await prisma.task.update({ where: { id: t1 }, data: { restrictedToUserIds: [] } });

    // Paging: 35 for the CSR, on top of what they have.
    await prisma.deskInboxItem.deleteMany({ where: { recipientId: csr.id } });
    const base = Date.now() - 3_600_000;
    for (let n = 0; n < 35; n++) {
      await prisma.deskInboxItem.create({ data: { recipientId: csr.id, event: 'REQUEST_UPDATED', agencyId: A.id, headline: `${TAG} page ${n}`, detail: 'd', link: '/desk', linkLabel: 'x', createdAt: new Date(base + (n % 5 === 0 ? 0 : n) * 1000) } });
    }
    const sCsrNow = await scope(csr);
    const p1 = await listInbox(prisma, sCsrNow);
    const p2 = await listInbox(prisma, sCsrNow, { before: p1.items[p1.items.length - 1].id });
    const seen = [...p1.items, ...p2.items].map((i) => i.id);
    ok(`a page of ${INBOX_PAGE}, then the rest; none twice, none missed (equal times included)`, p1.items.length === INBOX_PAGE && p1.more && p2.items.length === 5 && !p2.more && new Set(seen).size === 35);
    ok('unread: 35', p1.unread === 35);
    const r3 = await markInboxRead(prisma, sCsrNow, { ids: [p1.items[0].id, p1.items[1].id, confirm.id] });
    ok('marking two read: 33 unread; someone else\'s in the list is left alone', r3.unread === 33 && !(await prisma.deskInboxItem.findUniqueOrThrow({ where: { id: confirm.id } })).readAt);
    ok('unread only', (await listInbox(prisma, sCsrNow, { unread: true })).items.every((i) => !i.read) && !(await listInbox(prisma, sCsrNow, { unread: true })).items.some((i) => i.id === p1.items[0].id));
    ok('all read', (await markInboxRead(prisma, sCsrNow, { all: true })).unread === 0 && (await prisma.deskInboxItem.count({ where: { recipientId: owner.id, readAt: { not: null } } })) === 0);
    r = await refusal(() => markInboxRead(prisma, sCsrNow, { ids: ['nope'] }));
    const r4 = await refusal(() => markInboxRead(prisma, sCsrNow, {}));
    const r5 = await refusal(() => listInbox(prisma, sCsrNow, { before: confirm.id }));
    ok('bad ids, nothing chosen, or a page from someone else\'s list (400)', r?.status === 400 && r4?.status === 400 && r5?.status === 400);

    console.log('The routes');
    const ownerToken = await createSession(owner.id);
    const req = (url: string, token: string, init: { method?: string; body?: unknown } = {}) => new NextRequest(`http://local.test${url}`, {
      method: init.method ?? 'GET', headers: { cookie: `session_token=${token}`, 'content-type': 'application/json' }, ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    });
    let res = await listRoute(req('/api/desk/notifications', ownerToken));
    const body = await res.json() as Json;
    ok('GET /api/desk/notifications: 200, their own', res.status === 200 && body.items.length === (await listInbox(prisma, sOwner)).items.length);
    res = await listRoute(req('/api/desk/notifications', 'bogus'));
    ok('not signed in: 401', res.status === 401);
    res = await unreadRoute(req('/api/desk/notifications/unread', ownerToken));
    ok('GET …/unread: the count', res.status === 200 && (await res.json() as Json).unread === await unreadCount(prisma, sOwner));
    res = await readRoute(req('/api/desk/notifications/read', ownerToken, { method: 'POST', body: { all: true } }));
    ok('POST …/read { all }: 0 unread', res.status === 200 && (await res.json() as Json).unread === 0);
    res = await prefsGet(req('/api/desk/notifications/preferences', ownerToken));
    ok('GET …/preferences: 200', res.status === 200 && (await res.json() as Json).groups.length > 0);
    res = await prefsPut(req('/api/desk/notifications/preferences', ownerToken, { method: 'PUT', body: { event: 'OVERAGE_AUTH_REQUESTED', email: false, inApp: false } }));
    ok('PUT a mandatory kind: 409', res.status === 409);
    res = await prefsPut(req('/api/desk/notifications/preferences', ownerToken, { method: 'PUT', body: { event: 'REQUEST_UPDATED', email: true, inApp: true } }));
    ok('PUT their own choice: 200, and kept', res.status === 200 && (await prisma.deskNotificationPreference.count({ where: { userId: owner.id, event: 'REQUEST_UPDATED', email: true } })) === 1);
    const outsider = await mkUser('outsider', 'ADMIN', (await mkAgency('No Desk')).id);
    await prisma.agency.update({ where: { id: outsider.agencyId! }, data: { deskEnabled: false } });
    res = await listRoute(req('/api/desk/notifications', await createSession(outsider.id)));
    ok('someone without The Desk: 403', res.status === 403);

    console.log('Nothing private');
    const all = await prisma.deskInboxItem.findMany({ where: { OR: [{ agencyId: { in: cleanup.agencyIds } }, { recipientId: { in: cleanup.userIds } }], NOT: { headline: { startsWith: TAG } } } });
    const words = ['secret details', 'Owner request', 'internal note text', 'shared note text', 'agency note text', 'carrier reason', 'cancel reason', 'escalation reason', 'certificate', 'internal file', 'from agency'];
    const leaked = words.filter((w) => all.some((i) => `${i.headline}${i.detail}`.includes(w)));
    ok(`none of ${all.length} in-app notifications holds a title, details, a note, a reason or a file name`, all.length > 25 && !leaked.length, leaked.join());
    const agencySide = all.filter((i) => [owner.id, producer.id, csr.id, payer.id].includes(i.recipientId));
    ok('nothing the agency was given mentions a due date or target (Q5)', agencySide.length > 5 && !agencySide.some((i) => /\bdue\b|target|deadline/i.test(`${i.headline}${i.detail}`)));
  } catch (err) {
    fail++;
    console.error(err);
  } finally {
    setNotificationSender(null);
    await wipe();
    const left = await prisma.deskInboxItem.count({ where: { OR: [{ agencyId: { in: cleanup.agencyIds } }, { recipientId: { in: cleanup.userIds } }] } })
      + await prisma.user.count({ where: { email: { startsWith: TAG } } }) + await prisma.task.count({ where: { title: { startsWith: TAG } } })
      + await prisma.deskPosition.count({ where: { code: { startsWith: TAG } } }) + await prisma.deskCreditLot.count({ where: { key: { startsWith: TAG } } });
    ok('nothing left behind', left === 0);
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
