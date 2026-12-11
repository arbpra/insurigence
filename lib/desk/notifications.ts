/**
 * Desk notification emails (Module 37).
 *
 *  - New request from an agency → its Account Manager.
 *  - Assigned → the person it was given to (not when they picked it up themselves).
 *  - Needs attention (waiting on the agency) → the agency.
 *  - Completed → the agency.
 *  - The agency replied on a request → whoever has it, else its Account Manager.
 *  - New message in an agency's conversation → the other side, once until
 *    they open the conversation.
 * When no Account Manager can be reached, the Operations Managers are told instead.
 *  - Escalated by hand → the Operations Managers and the task's Account Manager (Module 41).
 *  - The escalation ladder (Modules 41 and 60, lib/desk/alerts.ts): each step
 *    → the people it names (the VA, the Pod Leader, the Account Manager, or
 *    holders of a position such as the COO); the COO when none can be told.
 *
 * Who is told is worked out again at sending time, through the same access
 * rules as everything else (lib/desk/access.ts): an email goes only to an
 * active person who could open the request or the conversation themselves,
 * and never to the person who made the change. On the agency side that's
 * whoever filed the request; when they can't be told (staff filed it, or they
 * have left), the agency's owners and admins.
 *
 * Emails carry no request text, account names, notes or messages (Q4), and
 * never a due date (Q5: targets are internal). They say what happened and
 * link to The Desk.
 *
 * Sending never fails the change that caused it: the change is already
 * saved. Each email is recorded in DeskNotification (who, about what, and
 * whether it went), which is also how a skipped or failed email is seen.
 *
 * Module 61: each notification is also an in-app item (DeskInboxItem, read
 * through lib/desk/inbox.ts), and each person chooses email and / or in-app per
 * kind (lib/desk/notification-catalogue.ts), except mandatory ones (critical
 * deadlines, approvals, security), which always go both ways. The sender
 * refuses anyone on the wrong side (nothing internal reaches an agency user,
 * and agency users only hear about their own agency), and financial notices
 * reach only an agency's authorised users.
 *
 * DESK_EMAIL_NOTIFICATIONS=off turns them off entirely (nothing sent, recorded
 * or put in-app), e.g. for a test or staging copy that shares real data.
 */
import type { DeskMessageSide, DeskNotificationEvent, EscalationLadder, PrismaClient, Task, TaskStatus } from '@prisma/client';
import { APP_URL } from '@/lib/email/client';
import { sendEmail } from '@/lib/email/send';
import { deskNotificationEmail } from '@/lib/email/templates';
import { can, resolveDeskScope, taskWhere, type DeskScope } from './access';
import { POSITION_PREFIX, type AlertKind } from './escalation-view';
import { sideFor } from './message-view';
import { channelsFor, NOTIFICATION_KINDS, reachesSide, sideOfRole } from './notification-catalogue';
import { DEFAULT_POSITIONS } from './permission-catalogue';
import { coverRunning } from './supervision-reach';
import { TASK_TYPE_LABELS } from './service-levels';
import { agencyStatus } from './task-statuses';

type Db = PrismaClient;
type Sender = typeof sendEmail;
type NotifiableTask = Pick<Task, 'id' | 'reference' | 'agencyId' | 'type' | 'status' | 'source' | 'createdById' | 'amId' | 'assigneeId' | 'parentTaskId'>;
/** What a status change also looks at (Modules 57 and 61); missing fields are read as unset. */
type ChangedTask = NotifiableTask & Partial<Pick<Task, 'overageAuth' | 'billingClass' | 'billingStatus' | 'chargeApproval'>>;

interface Person { id: string; email: string; firstName: string | null; lastName: string | null; role: string; agencyId: string | null }
const PERSON = { id: true, email: true, firstName: true, lastName: true, role: true, agencyId: true } as const;
const nameOf = (p: Pick<Person, 'firstName' | 'lastName' | 'email'>) => [p.firstName, p.lastName].filter(Boolean).join(' ') || p.email;

/** Provider reasons are kept short; they never hold content. */
const ERROR_MAX = 300;

let senderOverride: Sender | null = null;
/** Replaces the email sender, for tests only; null restores the real one. */
export function setNotificationSender(send: Sender | null): void {
  senderOverride = send;
}

/** Paths on this site: the in-app item links to it, the email to APP_URL + it. */
const staffTaskUrl = (taskId: string) => `/desk-ops/tasks/${taskId}`;
const agencyRequestUrl = (taskId: string) => `/desk/requests/${taskId}`;

interface Content { headline: string; detail: string; actionUrl: string; actionLabel: string }
interface Notification { event: DeskNotificationEvent; agencyId: string | null; taskId?: string; messageId?: string }

/** An agency's authorised users: its Owner / Admins and the people it named to authorise overages. */
async function authorisedIds(db: Db, agencyId: string): Promise<Set<string>> {
  const [admins, settings] = await Promise.all([
    db.user.findMany({ where: { agencyId, role: 'ADMIN', isActive: true }, select: { id: true } }),
    db.agencyOverageSettings.findUnique({ where: { agencyId }, select: { authoriserIds: true } }),
  ]);
  return new Set([...admins.map((a) => a.id), ...(settings?.authoriserIds ?? [])]);
}

/**
 * Who may receive this notification at all: the right side, agency users only
 * for their own agency, and financial notices only for authorised users. A
 * caller asking for anyone else is a bug; they are left out and logged.
 */
export async function allowedFor(db: Db, n: Notification, people: Person[]): Promise<Person[]> {
  const kind = NOTIFICATION_KINDS[n.event];
  const authorised = kind.financial && n.agencyId ? await authorisedIds(db, n.agencyId) : null;
  return people.filter((p) => {
    const side = sideOfRole(p.role);
    let ok = reachesSide(n.event, side);
    if (ok && side === 'AGENCY') ok = !!n.agencyId && p.agencyId === n.agencyId && (!kind.financial || !!authorised?.has(p.id));
    if (!ok) console.error(`[desk/notifications] refused ${n.event} for a recipient on the wrong side or without authority`);
    return ok;
  });
}

/**
 * Each person gets the notification the ways they chose (mandatory ones both
 * ways): an in-app item, and / or an email whose outcome is recorded. Returns
 * how many people it reached. Never throws.
 */
async function deliver(db: Db, n: Notification, asked: Person[], content: (p: Person) => Content): Promise<number> {
  const send = senderOverride ?? sendEmail;
  const people = await allowedFor(db, n, asked);
  if (!people.length) return 0;
  const prefs = await db.deskNotificationPreference.findMany({
    where: { userId: { in: people.map((p) => p.id) }, event: n.event }, select: { userId: true, email: true, inApp: true },
  });
  const chosen = new Map(prefs.map((p) => [p.userId, p]));
  await Promise.all(people.map(async (person) => {
    const channels = channelsFor(n.event, chosen.get(person.id));
    const c = content(person);
    if (channels.inApp) {
      try {
        await db.deskInboxItem.create({
          data: {
            recipientId: person.id, event: n.event, agencyId: n.agencyId, taskId: n.taskId ?? null, messageId: n.messageId ?? null,
            headline: c.headline, detail: c.detail, link: c.actionUrl, linkLabel: c.actionLabel,
          },
        });
      } catch (err) {
        console.error('[desk/notifications] could not add an in-app notification', err);
      }
    }
    if (!channels.email) return;
    const email = deskNotificationEmail({ recipientName: person.firstName, ...c, actionUrl: `${APP_URL}${c.actionUrl}` });
    let result: Awaited<ReturnType<Sender>>;
    try {
      result = await send({ to: person.email, subject: email.subject, html: email.html, text: email.text });
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : 'Email send failed.' };
    }
    try {
      await db.deskNotification.create({
        data: {
          event: n.event, recipientId: person.id, agencyId: n.agencyId, taskId: n.taskId ?? null, messageId: n.messageId ?? null,
          status: result.ok ? 'SENT' : result.skipped ? 'SKIPPED' : 'FAILED',
          error: result.ok ? null : (result.error ?? 'Email send failed.').slice(0, ERROR_MAX),
          providerId: result.id ?? null,
        },
      });
    } catch (err) {
      console.error('[desk/notifications] could not record a notification', err);
    }
  }));
  return people.length;
}

export const notificationsOff = () => process.env.DESK_EMAIL_NOTIFICATIONS?.trim().toLowerCase() === 'off';

/** Runs a notification without ever failing the caller. */
async function safely(what: string, fn: () => Promise<void>): Promise<void> {
  if (notificationsOff()) return;
  try {
    await fn();
  } catch (err) {
    console.error(`[desk/notifications] ${what} failed`, err);
  }
}

/**
 * Active people, other than the one who acted, who pass the check. Order kept.
 * Anyone covering one of them today (Module 50) comes right after them.
 */
async function eligible(db: Db, ids: (string | null | undefined)[], actorId: string, check: (scope: DeskScope) => Promise<boolean> | boolean): Promise<Person[]> {
  const named = [...new Set(ids.filter((id): id is string => !!id))];
  const covers = named.length
    ? await db.deskCoverage.findMany({ where: { absentUserId: { in: named }, ...coverRunning(new Date()) }, select: { absentUserId: true, coverUserId: true } })
    : [];
  const withCover = named.flatMap((id) => [id, ...covers.filter((c) => c.absentUserId === id).map((c) => c.coverUserId)]);
  const wanted = [...new Set(withCover.filter((id) => id !== actorId))];
  if (!wanted.length) return [];
  const people = await db.user.findMany({ where: { id: { in: wanted }, isActive: true }, select: PERSON });
  const byId = new Map(people.map((p) => [p.id, p]));
  const ok = await Promise.all(wanted.map(async (id) => byId.has(id) && check(await resolveDeskScope(db, id))));
  return wanted.filter((_, i) => ok[i]).map((id) => byId.get(id)!);
}

/** Could this person open the task themselves? */
const canOpen = (db: Db, taskId: string) => async (scope: DeskScope) =>
  scope.kind !== 'NONE' && (await db.task.count({ where: { AND: [{ id: taskId }, taskWhere(scope)] } })) > 0;

const operationsManagerIds = async (db: Db) =>
  (await db.user.findMany({ where: { role: 'DESK_ADMIN', isActive: true }, select: { id: true } })).map((u) => u.id);

/** The first group with anyone who can be told; Operations Managers when none can. */
async function firstReachable(db: Db, groups: (string | null | undefined)[][], actorId: string, check: (scope: DeskScope) => Promise<boolean> | boolean) {
  for (const ids of groups) {
    const people = await eligible(db, ids, actorId, check);
    if (people.length) return people;
  }
  return eligible(db, await operationsManagerIds(db), actorId, check);
}

/** On the agency side: whoever filed the request, else the agency's owners and admins. */
async function agencyRecipients(db: Db, task: NotifiableTask, actorId: string): Promise<Person[]> {
  const open = canOpen(db, task.id);
  const asAgency = async (scope: DeskScope) => scope.kind === 'AGENCY' && scope.agencyId === task.agencyId && open(scope);
  const filer = await eligible(db, [task.createdById], actorId, asAgency);
  if (filer.length) return filer;
  const admins = await db.user.findMany({ where: { agencyId: task.agencyId, role: 'ADMIN', isActive: true }, select: { id: true } });
  return eligible(db, admins.map((a) => a.id), actorId, asAgency);
}

const agencyName = async (db: Db, agencyId: string) =>
  (await db.agency.findUnique({ where: { id: agencyId }, select: { name: true } }))?.name ?? 'An agency';

// ── Requests ──

/**
 * A request the agency sent: tell its Account Manager, and confirm it to
 * whoever sent it (Module 61). Requests filed by staff aren't announced.
 */
export async function notifyTaskCreated(db: Db, task: NotifiableTask, actorId: string): Promise<void> {
  if (task.source !== 'AGENCY') return;
  await safely('request confirmation', async () => {
    const open = canOpen(db, task.id);
    const filer = await eligible(db, [task.createdById], '', async (scope) => scope.kind === 'AGENCY' && scope.agencyId === task.agencyId && open(scope));
    await deliver(db, { event: 'REQUEST_CONFIRMED', agencyId: task.agencyId, taskId: task.id }, filer, () => ({
      headline: `We received request #${task.reference}`,
      detail: `Your Desk team has your request (${TASK_TYPE_LABELS[task.type]}). You'll be told when it needs you and when it's done.`,
      actionUrl: agencyRequestUrl(task.id), actionLabel: 'View the request',
    }));
  });
  await safely('new request', async () => {
    const people = await firstReachable(db, [[task.amId]], actorId, canOpen(db, task.id));
    if (!people.length) return;
    const agency = await agencyName(db, task.agencyId);
    await deliver(db, { event: 'REQUEST_RECEIVED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `New request #${task.reference} from ${agency}`,
      detail: `${agency} sent a new request (${TASK_TYPE_LABELS[task.type]}).`,
      actionUrl: staffTaskUrl(task.id), actionLabel: 'Open the request',
    }));
  });
}

/**
 * Assigned to someone other than the person who did it; and (Module 61) the
 * person who had it, when someone else moved it away from them.
 */
export async function notifyTaskAssigned(db: Db, task: NotifiableTask, actorId: string, previousId: string | null = null): Promise<void> {
  if (previousId && previousId !== actorId && previousId !== task.assigneeId) {
    await safely('reassignment', async () => {
      const people = await eligible(db, [previousId], actorId, (scope) => scope.kind !== 'AGENCY' && scope.kind !== 'NONE');
      if (!people.length) return;
      const [agency, actor] = await Promise.all([agencyName(db, task.agencyId), db.user.findUnique({ where: { id: actorId }, select: PERSON })]);
      await deliver(db, { event: 'TASK_REASSIGNED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
        headline: `Request #${task.reference} was moved away from you`,
        detail: `${actor ? nameOf(actor) : 'Someone'} ${task.assigneeId ? 'gave a request for' : 'returned to the queue a request for'} ${agency} (${TASK_TYPE_LABELS[task.type]}) that you had. It's no longer yours to work.`,
        actionUrl: '/desk-ops/my-tasks', actionLabel: 'See your tasks',
      }));
    });
  }
  if (!task.assigneeId || task.assigneeId === actorId) return;
  await safely('assignment', async () => {
    const people = await eligible(db, [task.assigneeId], actorId, canOpen(db, task.id));
    if (!people.length) return;
    const [agency, actor] = await Promise.all([
      agencyName(db, task.agencyId),
      db.user.findUnique({ where: { id: actorId }, select: PERSON }),
    ]);
    await deliver(db, { event: 'TASK_ASSIGNED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `Request #${task.reference} is assigned to you`,
      detail: `${actor ? nameOf(actor) : 'Your Account Manager'} assigned you a request for ${agency} (${TASK_TYPE_LABELS[task.type]}).`,
      actionUrl: staffTaskUrl(task.id), actionLabel: 'Open the request',
    }));
  });
}

/**
 * After a status change.
 *  - Staff (Module 61): sent to QA review → the Account Manager; sent back
 *    from QA into work → whoever has it; completed as an overage → those who
 *    approve charges.
 *  - The agency, on requests it sees (not subtasks): waiting on the agency →
 *    needs attention (or, Module 57, an overage to authorise); completed; and
 *    (Module 61) started, resumed, reopened or cancelled. `from` is the status
 *    before; without it only the first two are told.
 */
export async function notifyStatusChanged(db: Db, task: ChangedTask, actorId: string, from: TaskStatus | null = null): Promise<void> {
  if (task.status === 'QA_REVIEW' && from !== 'QA_REVIEW') await notifyQaReady(db, task, actorId);
  if (from === 'QA_REVIEW' && task.status === 'IN_PROGRESS') await notifyCorrections(db, task, actorId);
  if (task.status === 'COMPLETED' && task.billingClass === 'OVERAGE' && task.billingStatus === 'UNBILLED' && (task.chargeApproval ?? 'PENDING') === 'PENDING') {
    await notifyChargeApproval(db, task, actorId);
  }
  if (task.parentTaskId) return;
  // Module 57: waiting for an overage to be authorised goes to those who may authorise it.
  if (task.status === 'WAITING_ON_AGENCY' && task.overageAuth === 'PENDING') return notifyAuthorisationRequested(db, task, actorId);
  const moved = from !== null && agencyStatus(from) !== agencyStatus(task.status);
  const event: DeskNotificationEvent | null =
    task.status === 'WAITING_ON_AGENCY' ? 'NEEDS_ATTENTION'
      : task.status === 'COMPLETED' ? 'REQUEST_COMPLETED'
        : moved && (task.status === 'IN_PROGRESS' || task.status === 'CANCELLED') ? 'REQUEST_UPDATED' : null;
  if (!event) return;
  await safely('status change', async () => {
    const people = await agencyRecipients(db, task, actorId);
    if (!people.length) return;
    const type = TASK_TYPE_LABELS[task.type];
    const view = { actionUrl: agencyRequestUrl(task.id), actionLabel: 'View the request' };
    await deliver(db, { event, agencyId: task.agencyId, taskId: task.id }, people, () => (event === 'NEEDS_ATTENTION'
      ? {
          headline: `Request #${task.reference} needs your attention`,
          detail: `Your Desk team needs something from you to continue your request (${type}). Reply on the request's page.`,
          actionUrl: agencyRequestUrl(task.id), actionLabel: "See what's needed",
        }
      : event === 'REQUEST_COMPLETED'
        ? { headline: `Request #${task.reference} is complete`, detail: `Your Desk team has completed your request (${type}).`, ...view }
        : task.status === 'CANCELLED'
          ? { headline: `Request #${task.reference} was cancelled`, detail: `Your Desk team cancelled your request (${type}). The reason is on the request.`, ...view }
          : { headline: `Request #${task.reference} is in progress`, detail: `Your Desk team is working on your request (${type}).`, ...view }));
  });
}

/** Module 61: sent to QA review → the request's Account Manager (else the agency's, else the Operations Managers). */
async function notifyQaReady(db: Db, task: NotifiableTask, actorId: string): Promise<void> {
  await safely('QA review', async () => {
    const open = canOpen(db, task.id);
    const desk = await db.agencyDeskAssignment.findUnique({ where: { agencyId: task.agencyId }, select: { primaryAmId: true, backupAmId: true } });
    const people = await firstReachable(db, [[task.amId], [desk?.primaryAmId, desk?.backupAmId]], actorId, async (scope) => scope.kind !== 'AGENCY' && open(scope));
    if (!people.length) return;
    const [agency, actor] = await Promise.all([agencyName(db, task.agencyId), db.user.findUnique({ where: { id: actorId }, select: PERSON })]);
    await deliver(db, { event: 'QA_READY', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `Request #${task.reference} is ready for QA review`,
      detail: `${actor ? nameOf(actor) : 'Someone'} sent a request for ${agency} (${TASK_TYPE_LABELS[task.type]}) to QA review.`,
      actionUrl: staffTaskUrl(task.id), actionLabel: 'Review it',
    }));
  });
}

/** Module 61: QA sent it back into work → whoever has it. */
async function notifyCorrections(db: Db, task: NotifiableTask, actorId: string): Promise<void> {
  await safely('corrections', async () => {
    const people = await eligible(db, [task.assigneeId], actorId, async (scope) => scope.kind !== 'AGENCY' && canOpen(db, task.id)(scope));
    if (!people.length) return;
    const agency = await agencyName(db, task.agencyId);
    await deliver(db, { event: 'CORRECTIONS_REQUESTED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `Request #${task.reference} needs corrections`,
      detail: `QA review sent a request for ${agency} (${TASK_TYPE_LABELS[task.type]}) back to you. What to correct is on the request.`,
      actionUrl: staffTaskUrl(task.id), actionLabel: 'Open the request',
    }));
  });
}

const STAFF_ROLES = ['DESK_ADMIN', 'ACCOUNT_MANAGER', 'DESK_VA'] as const;

/** Module 61: completed work charged as an overage → active staff whose position approves charges and who can open it. No amounts. */
async function notifyChargeApproval(db: Db, task: NotifiableTask, actorId: string): Promise<void> {
  await safely('charge approval', async () => {
    const staff = await db.user.findMany({ where: { role: { in: [...STAFF_ROLES] }, isActive: true }, select: { id: true } });
    const open = canOpen(db, task.id);
    const people = await eligible(db, staff.map((u) => u.id), actorId, async (scope) => scope.kind !== 'AGENCY' && can(scope, 'charges.approve') && open(scope));
    if (!people.length) return;
    const agency = await agencyName(db, task.agencyId);
    await deliver(db, { event: 'CHARGE_APPROVAL_NEEDED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `A charge on request #${task.reference} needs approval`,
      detail: `A completed request for ${agency} (${TASK_TYPE_LABELS[task.type]}) was charged as an overage. Approve, adjust or waive it before it's billed.`,
      actionUrl: '/desk-ops/charges', actionLabel: 'Review charges',
    }));
  });
}

/**
 * A note on a request (Module 61):
 *  - from the agency → whoever has it, else its Account Manager;
 *  - internal, from staff → whoever has it and its Account Manager;
 *  - shared with the agency, from staff → the agency (a request update).
 */
export async function notifyTaskNote(
  db: Db, task: NotifiableTask, actorId: string, note: { fromAgency: boolean; visibility: 'INTERNAL' | 'AGENCY'; resumed: boolean },
): Promise<void> {
  if (note.fromAgency) return notifyAgencyNote(db, task, actorId, note.resumed);
  if (note.visibility === 'AGENCY') {
    if (task.parentTaskId) return;
    return safely('shared note', async () => {
      const people = await agencyRecipients(db, task, actorId);
      await deliver(db, { event: 'REQUEST_UPDATED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
        headline: `New note on request #${task.reference}`,
        detail: `Your Desk team added a note on your request (${TASK_TYPE_LABELS[task.type]}).`,
        actionUrl: agencyRequestUrl(task.id), actionLabel: 'Read it',
      }));
    });
  }
  return safely('internal note', async () => {
    const open = canOpen(db, task.id);
    const people = await eligible(db, [task.assigneeId, task.amId], actorId, async (scope) => scope.kind !== 'AGENCY' && open(scope));
    if (!people.length) return;
    const [agency, actor] = await Promise.all([agencyName(db, task.agencyId), db.user.findUnique({ where: { id: actorId }, select: PERSON })]);
    await deliver(db, { event: 'INTERNAL_NOTE', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `Internal note on request #${task.reference}`,
      detail: `${actor ? nameOf(actor) : 'A colleague'} added an internal note on a request for ${agency} (${TASK_TYPE_LABELS[task.type]}).`,
      actionUrl: staffTaskUrl(task.id), actionLabel: 'Open the request',
    }));
  });
}

/** The agency added a note on a request: tell whoever has it, else its Account Manager. */
export async function notifyAgencyNote(db: Db, task: NotifiableTask, actorId: string, resumed: boolean): Promise<void> {
  await safely('agency reply', async () => {
    const people = await firstReachable(db, [[task.assigneeId], [task.amId]], actorId, async (scope) =>
      scope.kind !== 'AGENCY' && canOpen(db, task.id)(scope));
    if (!people.length) return;
    const agency = await agencyName(db, task.agencyId);
    await deliver(db, { event: 'AGENCY_REPLIED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `${agency} replied on request #${task.reference}`,
      detail: `There's a new note from ${agency} on a request (${TASK_TYPE_LABELS[task.type]}).${resumed ? " It was waiting on them, so it's back in progress." : ''}`,
      actionUrl: staffTaskUrl(task.id), actionLabel: 'Open the request',
    }));
  });
}

// ── Messages ──

/**
 * A new message in an agency's conversation: the other side is told, once
 * until they open the conversation. Further messages before then don't send
 * another email.
 */
export async function notifyMessage(
  db: Db, message: { id: string; agencyId: string; side: DeskMessageSide; authorId: string }
): Promise<void> {
  await safely('message', async () => {
    const other: DeskMessageSide = message.side === 'AGENCY' ? 'DESK' : 'AGENCY';
    const takesPart = (scope: DeskScope) => sideFor(scope, message.agencyId) === other;
    let people: Person[];
    if (other === 'AGENCY') {
      const members = await db.user.findMany({ where: { agencyId: message.agencyId, isActive: true }, select: { id: true } });
      people = await eligible(db, members.map((m) => m.id), message.authorId, takesPart);
    } else {
      const desk = await db.agencyDeskAssignment.findUnique({ where: { agencyId: message.agencyId }, select: { primaryAmId: true, backupAmId: true } });
      people = await firstReachable(db, [[desk?.primaryAmId, desk?.backupAmId]], message.authorId, takesPart);
    }
    if (!people.length) return;

    // Only those with nothing unread from this side yet.
    const reads = await db.deskMessageRead.findMany({
      where: { agencyId: message.agencyId, userId: { in: people.map((p) => p.id) } }, select: { userId: true, lastReadAt: true },
    });
    const since = new Map(reads.map((r) => [r.userId, r.lastReadAt]));
    const earlier = await Promise.all(people.map((p) => db.deskMessage.count({
      where: {
        agencyId: message.agencyId, side: message.side, id: { not: message.id },
        ...(since.has(p.id) ? { createdAt: { gt: since.get(p.id)! } } : {}),
      },
    })));
    people = people.filter((_, i) => earlier[i] === 0);
    if (!people.length) return;

    const agency = other === 'DESK' ? await agencyName(db, message.agencyId) : '';
    await deliver(db, { event: 'MESSAGE_RECEIVED', agencyId: message.agencyId, messageId: message.id }, people, () => (other === 'AGENCY'
      ? {
          headline: 'New message from your Desk team',
          detail: 'Your Desk team sent you a message in The Desk.',
          actionUrl: '/desk/messages', actionLabel: 'Read the message',
        }
      : {
          headline: `New message from ${agency}`,
          detail: `${agency} sent your Desk team a message.`,
          actionUrl: `/desk-ops/messages?agency=${message.agencyId}`, actionLabel: 'Read the message',
        }));
  });
}

// ── Escalation (Module 41) ──

/** Escalated by hand: the Operations Managers and the task's Account Manager, other than whoever did it. */
export async function notifyEscalated(db: Db, task: NotifiableTask & { escalated: boolean }, actorId: string): Promise<void> {
  if (!task.escalated) return;
  await safely('escalation', async () => {
    const people = await eligible(db, [...(await operationsManagerIds(db)), task.amId], actorId, canOpen(db, task.id));
    if (!people.length) return;
    const [agency, actor] = await Promise.all([agencyName(db, task.agencyId), db.user.findUnique({ where: { id: actorId }, select: PERSON })]);
    await deliver(db, { event: 'TASK_ESCALATED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `Request #${task.reference} was escalated`,
      detail: `${actor ? nameOf(actor) : 'Someone'} escalated a request for ${agency} (${TASK_TYPE_LABELS[task.type]}). The reason is on the request.`,
      actionUrl: staffTaskUrl(task.id), actionLabel: 'Open the request',
    }));
  });
}

// ── Module 57: overage authorisation ──

/** The agency's Owner / Admin users and the people it named to authorise overages. */
async function authorisers(db: Db, task: NotifiableTask, actorId: string): Promise<Person[]> {
  const open = canOpen(db, task.id);
  const asAgency = async (scope: DeskScope) => scope.kind === 'AGENCY' && scope.agencyId === task.agencyId && open(scope);
  return eligible(db, [...await authorisedIds(db, task.agencyId)], actorId, asAgency);
}

/** Work is about to begin on an expected overage: ask those who may authorise it. No amounts in the email. */
export async function notifyAuthorisationRequested(db: Db, task: NotifiableTask, actorId: string): Promise<void> {
  await safely('authorisation request', async () => {
    const people = await authorisers(db, task, actorId);
    if (!people.length) return;
    await deliver(db, { event: 'OVERAGE_AUTH_REQUESTED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `Request #${task.reference} needs your authorisation`,
      detail: `Your request (${TASK_TYPE_LABELS[task.type]}) is beyond what your plan includes this month, so it would be charged as an overage. Your Desk team will start once it is authorised.`,
      actionUrl: agencyRequestUrl(task.id), actionLabel: 'Review and authorise',
    }));
  });
}

/** Nobody at the agency answered an authorisation request: tell the Account Manager. Returns how many were told. */
export async function notifyAuthorisationUnanswered(db: Db, task: NotifiableTask, days: number): Promise<number> {
  if (notificationsOff()) return 0;
  let sent = 0;
  await safely('unanswered authorisation', async () => {
    const people = await accountManagers(db, task, canOpen(db, task.id));
    if (!people.length) return;
    const agency = await agencyName(db, task.agencyId);
    sent = await deliver(db, { event: 'OVERAGE_AUTH_UNANSWERED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `Request #${task.reference} is still waiting for authorisation`,
      detail: `${agency} hasn't authorised the overage on a request (${TASK_TYPE_LABELS[task.type]}) after ${days} business days. Follow it up with them, or cancel the request.`,
      actionUrl: staffTaskUrl(task.id), actionLabel: 'Open the request',
    }));
  });
  return sent;
}

/** The task's Account Manager, else the agency's, else the Operations Managers. */
async function accountManagers(db: Db, task: NotifiableTask, open: (scope: DeskScope) => Promise<boolean>) {
  const desk = await db.agencyDeskAssignment.findUnique({ where: { agencyId: task.agencyId }, select: { primaryAmId: true, backupAmId: true } });
  return firstReachable(db, [[task.amId], [desk?.primaryAmId, desk?.backupAmId]], '', open);
}

/**
 * Module 60: everyone holding a position, by its code: holders of the active
 * position, and staff with no position whose role's default it is (as their
 * permissions do, lib/desk/positions.ts).
 */
async function positionHolderIds(db: Db, code: string): Promise<string[]> {
  const held = await db.deskPositionHolder.findMany({ where: { position: { is: { code, isActive: true } } }, select: { userId: true } });
  const role = DEFAULT_POSITIONS.find((p) => p.code === code)?.legacyRole;
  let byRole: string[] = [];
  if (role) {
    const people = (await db.user.findMany({ where: { role, isActive: true }, select: { id: true } })).map((u) => u.id);
    const placed = new Set((await db.deskPositionHolder.findMany({ where: { userId: { in: people } }, select: { userId: true } })).map((h) => h.userId));
    byRole = people.filter((id) => !placed.has(id));
  }
  return [...new Set([...held.map((h) => h.userId), ...byRole])];
}

/** The people a ladder step names (lib/desk/escalation-ladder.ts), who can open the request. */
async function ladderPeople(db: Db, task: NotifiableTask & Pick<Task, 'podId'>, recipients: string[]): Promise<Person[]> {
  const open = canOpen(db, task.id);
  const found: Person[] = [];
  for (const key of recipients) {
    if (key === 'ASSIGNEE') found.push(...await eligible(db, [task.assigneeId], '', open));
    else if (key === 'POD_LEADER') {
      const leads = task.podId ? await db.podMember.findMany({ where: { podId: task.podId, isLead: true }, select: { userId: true } }) : [];
      found.push(...await eligible(db, leads.map((l) => l.userId), '', open));
    } else if (key === 'ACCOUNT_MANAGER') found.push(...await accountManagers(db, task, open));
    else if (key.startsWith(POSITION_PREFIX)) found.push(...await eligible(db, await positionHolderIds(db, key.slice(POSITION_PREFIX.length)), '', open));
  }
  const unique = [...new Map(found.map((p) => [p.id, p])).values()];
  if (unique.length) return unique;
  // Nobody the step names can be told: the COO and Operations Managers instead.
  return eligible(db, [...await operationsManagerIds(db), ...await positionHolderIds(db, 'COO')], '', open);
}

/**
 * Module 60: one step of a request's escalation ladder (lib/desk/alerts.ts),
 * to the people it names (and those of steps it passed while the check wasn't
 * running). Returns how many people it was sent to (0 when notifications are
 * off). Never throws.
 */
export async function sendLadderAlert(
  db: Db, task: NotifiableTask & Pick<Task, 'podId'>,
  step: { kind: AlertKind; ladder: EscalationLadder; minutes: number; recipients: string[] },
): Promise<number> {
  if (notificationsOff()) return 0;
  try {
    const people = await ladderPeople(db, task, step.recipients);
    if (!people.length) return 0;
    const agency = await agencyName(db, task.agencyId);
    const what = `${step.ladder === 'URGENT' ? 'An urgent request' : 'A request'} for ${agency} (${TASK_TYPE_LABELS[task.type]})`;
    const expiring = step.ladder === 'EXPIRING' ? ' Its policy expires soon.' : '';
    const hours = Math.round((Math.abs(step.minutes) / 60) * 100) / 100;
    const event: DeskNotificationEvent = step.kind === 'due_soon' ? 'TASK_DUE_SOON' : step.kind === 'overdue' ? 'TASK_OVERDUE' : 'TASK_ESCALATED';
    const past = step.minutes > 0 ? `is more than ${hours} business hours past its internal target` : 'has passed its internal target';
    const content = step.kind === 'due_soon'
      ? { headline: `Request #${task.reference} is due soon`, detail: `${what} reaches its internal target within ${hours} business hours and isn't done yet.${expiring}` }
      : step.kind === 'overdue'
        ? { headline: `Request #${task.reference} is overdue`, detail: `${what} ${past} and isn't done yet.${expiring}` }
        : { headline: `Request #${task.reference} is escalated: overdue`, detail: `${what} ${past} and isn't done yet, so it has been escalated.${expiring}` };
    return await deliver(db, { event, agencyId: task.agencyId, taskId: task.id }, people, () => ({ ...content, actionUrl: staffTaskUrl(task.id), actionLabel: 'Open the request' }));
  } catch (err) {
    console.error('[desk/notifications] alert failed', err);
    return 0;
  }
}

// ── Module 61 ──

/** Staff shared a document with the agency on a request it sees: tell the agency. Never the file's name. */
export async function notifyDocumentShared(db: Db, task: NotifiableTask, actorId: string): Promise<void> {
  if (task.parentTaskId) return;
  await safely('shared document', async () => {
    const people = await agencyRecipients(db, task, actorId);
    await deliver(db, { event: 'DOCUMENT_SHARED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `A document for you on request #${task.reference}`,
      detail: `Your Desk team shared a document with you on your request (${TASK_TYPE_LABELS[task.type]}).`,
      actionUrl: agencyRequestUrl(task.id), actionLabel: 'See the document',
    }));
  });
}

/**
 * Security notice: what a person can see or do in The Desk changed (a
 * position given or taken, a position's permissions or reach, sensitive
 * document access, an agency role or book access). Mandatory, to the person
 * themselves, never to whoever made the change. `what` says what changed, in
 * a few words; it holds no account or request detail.
 */
export async function notifyAccessChanged(db: Db, userIds: readonly string[], actorId: string, what: string): Promise<void> {
  await safely('access change', async () => {
    const people = await db.user.findMany({ where: { id: { in: [...new Set(userIds)].filter((id) => id !== actorId) }, isActive: true }, select: PERSON });
    await Promise.all(people.map(async (person) => {
      const side = sideOfRole(person.role);
      if (!side) return;
      await deliver(db, { event: 'ACCESS_CHANGED', agencyId: side === 'AGENCY' ? person.agencyId : null }, [person], () => ({
        headline: 'Your access to The Desk changed',
        detail: `${what} If you didn't expect this, tell your ${side === 'AGENCY' ? 'agency\'s Owner / Admin' : 'manager'}.`,
        actionUrl: side === 'AGENCY' ? '/desk' : '/desk-ops', actionLabel: 'Open The Desk',
      }));
    }));
  });
}

/** How far ahead the agency is told that remarketing credits expire. */
export const CREDIT_EXPIRY_NOTICE_DAYS = 30;

/**
 * Remarketing credits that expire within 30 days, not yet announced: the
 * agency's authorised users are told once (how many, and the first date),
 * and the lots are marked. `agencyIds` limits it (tests); the scheduled run
 * passes none. Returns how many agencies were told. Never throws.
 */
export async function noticeExpiringCredits(db: Db, opts: { now?: Date; agencyIds?: string[] } = {}): Promise<number> {
  if (notificationsOff()) return 0;
  const now = opts.now ?? new Date();
  const until = new Date(now.getTime() + CREDIT_EXPIRY_NOTICE_DAYS * 86_400_000);
  let told = 0;
  try {
    const lots = await db.deskCreditLot.findMany({
      where: {
        available: { gt: 0 }, expiresAt: { gt: now, lte: until },
        OR: [{ expiryNoticeAt: null }, { expiryNoticeAt: { isSet: false } }],
        ...(opts.agencyIds ? { agencyId: { in: opts.agencyIds } } : {}),
      },
      select: { id: true, agencyId: true, available: true, expiresAt: true },
    });
    const byAgency = new Map<string, typeof lots>();
    for (const lot of lots) byAgency.set(lot.agencyId, [...(byAgency.get(lot.agencyId) ?? []), lot]);
    for (const [agencyId, group] of byAgency) {
      try {
        const units = group.reduce((n, l) => n + l.available, 0);
        const first = new Date(Math.min(...group.map((l) => l.expiresAt.getTime())));
        const people = await eligible(db, [...await authorisedIds(db, agencyId)], '', (scope) => scope.kind === 'AGENCY' && scope.agencyId === agencyId);
        const date = first.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
        const sent = await deliver(db, { event: 'CREDITS_EXPIRING', agencyId }, people, () => ({
          headline: `${units} remarketing credit${units === 1 ? '' : 's'} expire${units === 1 ? 's' : ''} soon`,
          detail: `${units} of your remarketing credits expire${group.length > 1 ? ', the first' : ''} on ${date}. Ask your Desk team for remarketing work before then to use them.`,
          actionUrl: '/desk/requests/new', actionLabel: 'Send a request',
        }));
        await db.deskCreditLot.updateMany({ where: { id: { in: group.map((l) => l.id) } }, data: { expiryNoticeAt: now } });
        if (sent) told += 1;
      } catch (err) {
        console.error('[desk/notifications] credit expiry notice failed', err);
      }
    }
  } catch (err) {
    console.error('[desk/notifications] credit expiry notices failed', err);
  }
  return told;
}

// ── Module 62 ──

/** A follow-up with the carrier or insured is due: whoever has the request, else its Account Manager (else the Operations Managers). */
export async function notifyFollowUpDue(db: Db, task: NotifiableTask, info: { waitedBusinessDays: number | null }): Promise<void> {
  await safely('follow-up', async () => {
    const open = canOpen(db, task.id);
    const people = await firstReachable(db, [[task.assigneeId], [task.amId]], '', async (scope) => scope.kind !== 'AGENCY' && open(scope));
    if (!people.length) return;
    const agency = await agencyName(db, task.agencyId);
    const who = task.status === 'WAITING_ON_INSURED' ? 'the insured' : 'the carrier';
    const waited = info.waitedBusinessDays ? ` for ${info.waitedBusinessDays} business day${info.waitedBusinessDays === 1 ? '' : 's'}` : '';
    await deliver(db, { event: 'FOLLOW_UP_DUE', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `Follow up on request #${task.reference}`,
      detail: `A request for ${agency} (${TASK_TYPE_LABELS[task.type]}) has been waiting on ${who}${waited}. It's time to follow up with them.`,
      actionUrl: staffTaskUrl(task.id), actionLabel: 'Open the request',
    }));
  });
}

/**
 * Module 63: a renewal request The Desk opened itself from a policy's
 * expiration. The agency's Owner / Admins (nobody filed it), and its Account
 * Manager. Like every notice, no title or policy details: the request has them.
 */
export async function notifyRenewalStarted(db: Db, task: NotifiableTask): Promise<void> {
  await safely('renewal started', async () => {
    const people = await agencyRecipients(db, task, '');
    await deliver(db, { event: 'RENEWAL_STARTED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `Renewal started: request #${task.reference}`,
      detail: 'Your Desk team has opened a renewal request for one of your policies nearing expiration. Open the request to see which policy.',
      actionUrl: agencyRequestUrl(task.id), actionLabel: 'View the request',
    }));
  });
  await safely('renewal opened', async () => {
    const people = await firstReachable(db, [[task.amId]], '', canOpen(db, task.id));
    if (!people.length) return;
    const agency = await agencyName(db, task.agencyId);
    await deliver(db, { event: 'REQUEST_RECEIVED', agencyId: task.agencyId, taskId: task.id }, people, () => ({
      headline: `Renewal request #${task.reference} opened for ${agency}`,
      detail: `The Desk opened a renewal request for ${agency} automatically, from a policy nearing expiration.`,
      actionUrl: staffTaskUrl(task.id), actionLabel: 'Open the request',
    }));
  });
}
