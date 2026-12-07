/**
 * Module 61: a person's in-app notifications and their notification
 * preferences.
 *
 * Items are written by lib/desk/notifications.ts. They are listed only to
 * their recipient, and only while that person could still be told about them
 * today: the event is for their side; an agency user sees only their own
 * agency's; one about a request only while they can open the request; one
 * about a conversation only while they take part in it; a financial one only
 * while they are one of the agency's authorised users. So losing access to a
 * request (or to The Desk) also hides what was said about it.
 */
import type { DeskNotificationEvent, Prisma, PrismaClient } from '@prisma/client';
import { DeskAccessError, isObjectId, taskWhere, type DeskScope, type GuardContext } from './access';
import { sideFor } from './message-view';
import {
  channelsFor, eventsForSide, GROUP_ORDER, MANDATORY_REASONS, NOTIFICATION_KINDS, reachesSide,
} from './notification-catalogue';

type Db = PrismaClient;

/** A page of the list. */
export const INBOX_PAGE = 30;
/** Unread items looked at for the count; the badge shows "99+" past 99 anyway. */
const UNREAD_SCAN = 500;

const sideOf = (scope: DeskScope): 'STAFF' | 'AGENCY' => (scope.kind === 'AGENCY' ? 'AGENCY' : 'STAFF');

const ITEM = {
  id: true, event: true, agencyId: true, taskId: true, messageId: true, headline: true, detail: true,
  link: true, linkLabel: true, readAt: true, createdAt: true,
} as const;
type Item = Prisma.DeskInboxItemGetPayload<{ select: typeof ITEM }>;

/** The person's own items, of events for their side (and their agency, for agency users). */
function mine(scope: DeskScope): Prisma.DeskInboxItemWhereInput {
  return {
    recipientId: scope.userId,
    event: { in: eventsForSide(sideOf(scope)) },
    ...(scope.kind === 'AGENCY' ? { agencyId: scope.agencyId } : {}),
  };
}

/** Which of these items the person may still see. */
async function stillVisible(db: Db, scope: DeskScope, items: Item[]): Promise<Item[]> {
  const taskIds = [...new Set(items.map((i) => i.taskId).filter((id): id is string => !!id))];
  const open = taskIds.length
    ? new Set((await db.task.findMany({ where: { AND: [{ id: { in: taskIds } }, taskWhere(scope)] }, select: { id: true } })).map((t) => t.id))
    : new Set<string>();
  let authorised: boolean | null = null;
  if (scope.kind === 'AGENCY' && items.some((i) => NOTIFICATION_KINDS[i.event].financial)) {
    const [admin, settings] = await Promise.all([
      db.user.count({ where: { id: scope.userId, agencyId: scope.agencyId, role: 'ADMIN', isActive: true } }),
      db.agencyOverageSettings.findUnique({ where: { agencyId: scope.agencyId }, select: { authoriserIds: true } }),
    ]);
    authorised = admin > 0 || !!settings?.authoriserIds.includes(scope.userId);
  }
  return items.filter((i) => {
    if (!reachesSide(i.event, sideOf(scope))) return false;
    if (scope.kind === 'AGENCY' && i.agencyId !== scope.agencyId) return false;
    if (i.taskId && !open.has(i.taskId)) return false;
    if (i.messageId && (!i.agencyId || sideFor(scope, i.agencyId) === null)) return false;
    if (scope.kind === 'AGENCY' && NOTIFICATION_KINDS[i.event].financial && !authorised) return false;
    return true;
  });
}

const view = (i: Item) => ({
  id: i.id, event: i.event, label: NOTIFICATION_KINDS[i.event].label,
  headline: i.headline, detail: i.detail, link: i.link, linkLabel: i.linkLabel,
  read: !!i.readAt, createdAt: i.createdAt.toISOString(),
});
export type InboxItemView = ReturnType<typeof view>;

/** How many unread items the person may see. */
export async function unreadCount(db: Db, scope: DeskScope): Promise<number> {
  const items = await db.deskInboxItem.findMany({
    where: { AND: [mine(scope), { OR: [{ readAt: null }, { readAt: { isSet: false } }] }] },
    orderBy: { createdAt: 'desc' }, take: UNREAD_SCAN, select: ITEM,
  });
  return (await stillVisible(db, scope, items)).length;
}

/**
 * The newest items first, a page at a time: `before` is the last item of the
 * previous page. `unread` lists only unread ones.
 */
export async function listInbox(db: Db, scope: DeskScope, opts: { before?: string | null; unread?: boolean } = {}) {
  const and: Prisma.DeskInboxItemWhereInput[] = [mine(scope)];
  if (opts.unread) and.push({ OR: [{ readAt: null }, { readAt: { isSet: false } }] });
  if (opts.before) {
    if (!isObjectId(opts.before)) throw new DeskAccessError(400, 'Invalid page.');
    const from = await db.deskInboxItem.findFirst({ where: { id: opts.before, recipientId: scope.userId }, select: { id: true, createdAt: true } });
    if (!from) throw new DeskAccessError(400, 'Invalid page.');
    and.push({ OR: [{ createdAt: { lt: from.createdAt } }, { createdAt: from.createdAt, id: { lt: from.id } }] });
  }
  // Hidden items don't count towards a page; read a little more to fill it.
  const items: Item[] = [];
  let cursor: Prisma.DeskInboxItemWhereInput[] = and;
  let more = false;
  for (let round = 0; round < 5 && items.length < INBOX_PAGE; round++) {
    const batch = await db.deskInboxItem.findMany({ where: { AND: cursor }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: INBOX_PAGE * 2, select: ITEM });
    const seen = await stillVisible(db, scope, batch);
    items.push(...seen);
    more = batch.length === INBOX_PAGE * 2;
    if (!more) break;
    const last = batch[batch.length - 1];
    cursor = [...and, { OR: [{ createdAt: { lt: last.createdAt } }, { createdAt: last.createdAt, id: { lt: last.id } }] }];
  }
  const page = items.slice(0, INBOX_PAGE);
  return { items: page.map(view), more: more || items.length > INBOX_PAGE, unread: await unreadCount(db, scope) };
}

/** Body: { ids: string[] } or { all: true }. Marks the person's own items read; anyone else's are left alone. */
export async function markInboxRead(db: Db, scope: DeskScope, body: Record<string, unknown>) {
  const now = new Date();
  const unreadOnly = { OR: [{ readAt: null }, { readAt: { isSet: false } }] };
  if (body.all === true) {
    await db.deskInboxItem.updateMany({ where: { AND: [{ recipientId: scope.userId }, unreadOnly] }, data: { readAt: now } });
  } else {
    const ids = body.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(isObjectId)) throw new DeskAccessError(400, 'Choose notifications to mark as read.');
    await db.deskInboxItem.updateMany({ where: { AND: [{ id: { in: ids as string[] }, recipientId: scope.userId }, unreadOnly] }, data: { readAt: now } });
  }
  return { unread: await unreadCount(db, scope) };
}

// ── Preferences ──

/** Every kind the person can receive, grouped, with how it reaches them now. */
export async function getPreferences(db: Db, scope: DeskScope) {
  const events = eventsForSide(sideOf(scope));
  const rows = await db.deskNotificationPreference.findMany({ where: { userId: scope.userId }, select: { event: true, email: true, inApp: true } });
  const chosen = new Map(rows.map((r) => [r.event, r]));
  return {
    groups: GROUP_ORDER.map((group) => ({
      group,
      kinds: events.filter((e) => NOTIFICATION_KINDS[e].group === group).map((event) => {
        const kind = NOTIFICATION_KINDS[event];
        return {
          event, label: kind.label, description: kind.description, ...channelsFor(event, chosen.get(event)),
          mandatory: kind.mandatory ? MANDATORY_REASONS[kind.mandatory] : null,
          defaults: { email: kind.email, inApp: kind.inApp },
        };
      }),
    })).filter((g) => g.kinds.length),
  };
}

/**
 * Body: { event, email, inApp }. One kind at a time. Mandatory kinds can't be
 * changed; an event for the other side is refused as unknown.
 */
export async function setPreference(db: Db, scope: DeskScope, body: Record<string, unknown>, _ctx: GuardContext = {}) {
  const event = body.event as DeskNotificationEvent;
  if (typeof event !== 'string' || !Object.hasOwn(NOTIFICATION_KINDS, event) || !reachesSide(event, sideOf(scope))) {
    throw new DeskAccessError(400, 'Unknown kind of notification.');
  }
  if (typeof body.email !== 'boolean' || typeof body.inApp !== 'boolean') throw new DeskAccessError(400, 'Choose email and in-app, on or off.');
  const kind = NOTIFICATION_KINDS[event];
  if (kind.mandatory) throw new DeskAccessError(409, `"${kind.label}" is always sent by email and in-app, and can't be turned off.`, 'MANDATORY');
  const data = { email: body.email, inApp: body.inApp };
  await db.deskNotificationPreference.upsert({
    where: { userId_event: { userId: scope.userId, event } },
    create: { userId: scope.userId, event, ...data },
    update: data,
  });
  return getPreferences(db, scope);
}
