/**
 * Module 66: per-agency retention periods and legal holds, set on the Retention
 * page by Desk operations (`settings.operations`). Every change is audited.
 *
 *  - An agency's own periods replace the Desk's, field by field; a field left
 *    empty follows the Desk. Clearing every field removes the exception.
 *  - A legal hold is placed on an agency, or on one request (which covers the
 *    request and all its subtasks), with a reason. While it is in place the
 *    retention run deletes nothing it covers. It is lifted with a note; lifted
 *    holds are kept as a record.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { DeskAccessError, isObjectId, type DeskScope, type GuardContext } from './access';
import { assertDeskPlatform } from './agency-setup';
import { recordAudit, type AuditAction } from './audit';
import { ACTIVE_HOLD, FIELD_LABELS, getRetentionSetup, RETENTION_FIELDS, retentionValue, type RetentionField } from './retention';

type Db = PrismaClient;

const NEED = ['settings.operations'] as const;
const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 };
const LIST_MAX = 500;
const LIFTED_SHOWN = 20;
export const HOLD_TEXT_MAX = 500;
export const EXCEPTION_NOTE_MAX = 300;

const bad = (message: string) => new DeskAccessError(400, message);
const notFound = () => new DeskAccessError(404, 'Not found');
const CHANGED_ELSEWHERE = "Someone else just changed this agency's retention. Reload and try again.";

async function inTransaction<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await db.$transaction(fn, TX_OPTIONS);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2034' || err.code === 'P2002')) throw new DeskAccessError(409, CHANGED_ELSEWHERE);
    throw err;
  }
}

const audit = (tx: Prisma.TransactionClient | Db, scope: DeskScope, ctx: GuardContext, action: AuditAction, entityType: string, entityId: string, agencyId: string, metadata: Record<string, unknown>) =>
  recordAudit(tx, { actor: { id: scope.userId, role: scope.role }, action, entityType, entityId, agencyId, metadata, ip: ctx.ip, userAgent: ctx.userAgent });

async function findAgency(db: Db, agencyId: unknown) {
  if (!isObjectId(agencyId)) throw notFound();
  const agency = await db.agency.findUnique({ where: { id: agencyId }, select: { id: true, name: true } });
  if (!agency) throw notFound();
  return agency;
}

function text(value: unknown, what: string, max: number, required: boolean): string | null {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${what} is required.`);
    return null;
  }
  if (typeof value !== 'string') throw bad(`${what} must be text.`);
  const t = value.trim();
  if (!t) {
    if (required) throw bad(`${what} is required.`);
    return null;
  }
  if (t.length > max) throw bad(`${what} is too long (${max} characters at most).`);
  return t;
}

type Overrides = Record<RetentionField, number | null>;
const overridesOf = (row: Partial<Record<RetentionField, number | null>> | null): Overrides =>
  Object.fromEntries(RETENTION_FIELDS.map((f) => [f, typeof row?.[f] === 'number' ? row[f] : null])) as Overrides;

/** Agency exceptions, holds (in place, and the latest lifted) and the agencies to choose from. */
export async function getRetentionAdmin(db: Db, scope: DeskScope) {
  assertDeskPlatform(scope, NEED);
  const [exceptions, active, lifted] = await Promise.all([
    db.deskAgencyRetention.findMany(),
    db.deskLegalHold.findMany({ where: ACTIVE_HOLD, orderBy: { placedAt: 'desc' }, take: LIST_MAX }),
    db.deskLegalHold.findMany({ where: { liftedAt: { not: null } }, orderBy: { liftedAt: 'desc' }, take: LIFTED_SHOWN }),
  ]);
  const holds = [...active, ...lifted];
  const taskIds = [...new Set(holds.flatMap((h) => (h.taskId ? [h.taskId] : [])))];
  const userIds = [...new Set(holds.flatMap((h) => [h.placedById, ...(h.liftedById ? [h.liftedById] : [])]))];
  const [agencies, tasks, users] = await Promise.all([
    db.agency.findMany({
      where: { OR: [{ deskEnabled: true }, { id: { in: [...new Set([...exceptions.map((e) => e.agencyId), ...holds.map((h) => h.agencyId)])] } }] },
      select: { id: true, name: true }, orderBy: { name: 'asc' }, take: LIST_MAX,
    }),
    taskIds.length ? db.task.findMany({ where: { id: { in: taskIds } }, select: { id: true, reference: true } }) : [],
    userIds.length ? db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [],
  ]);
  const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
  const reference = new Map(tasks.map((t) => [t.id, t.reference]));
  const person = new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email]));
  const holdView = (h: (typeof holds)[number]) => ({
    id: h.id, agencyId: h.agencyId, agencyName: agencyName.get(h.agencyId) ?? 'Unknown agency',
    taskId: h.taskId, reference: h.taskId ? reference.get(h.taskId) ?? null : null,
    reason: h.reason, placedAt: h.placedAt.toISOString(), placedBy: person.get(h.placedById) ?? 'Former user',
    liftedAt: h.liftedAt?.toISOString() ?? null, liftedBy: h.liftedById ? person.get(h.liftedById) ?? 'Former user' : null, liftNote: h.liftNote,
  });
  return {
    agencies,
    exceptions: exceptions
      .map((e) => ({ agencyId: e.agencyId, agencyName: agencyName.get(e.agencyId) ?? 'Unknown agency', version: e.updatedAt.toISOString(), note: e.note, ...overridesOf(e) }))
      .sort((a, b) => a.agencyName.localeCompare(b.agencyName)),
    holds: active.map(holdView),
    lifted: lifted.map(holdView),
  };
}

/** Everything the Retention page shows: the Desk's periods (Module 65) and the above. */
export async function getRetentionPage(db: Db, scope: DeskScope) {
  const [setup, admin] = await Promise.all([getRetentionSetup(db, scope), getRetentionAdmin(db, scope)]);
  return { ...setup, ...admin };
}

/**
 * Sets an agency's own periods. A field null or left out follows the Desk's;
 * with none set the exception is removed. Returns false when nothing changed.
 */
export async function saveAgencyRetention(db: Db, scope: DeskScope, agencyId: string, input: Record<string, unknown>, ctx: GuardContext = {}): Promise<boolean> {
  assertDeskPlatform(scope, NEED);
  const agency = await findAgency(db, agencyId);
  const next = {} as Overrides;
  for (const f of RETENTION_FIELDS) {
    const v = input[f];
    next[f] = v === undefined || v === null || v === '' ? null : retentionValue(f, v, `${FIELD_LABELS[f]} for ${agency.name}`);
  }
  const note = text(input.note, 'The note', EXCEPTION_NOTE_MAX, false);
  const current = await db.deskAgencyRetention.findUnique({ where: { agencyId: agency.id } });
  if (current && input.version !== undefined && input.version !== current.updatedAt.toISOString()) throw new DeskAccessError(409, CHANGED_ELSEWHERE);
  const before = overridesOf(current);
  const none = RETENTION_FIELDS.every((f) => next[f] === null);
  if (none) return removeAgencyRetention(db, scope, agency.id, ctx);
  if (current && RETENTION_FIELDS.every((f) => before[f] === next[f]) && (current.note ?? null) === note) return false;
  await inTransaction(db, async (tx) => {
    let id: string;
    if (current) {
      const { count } = await tx.deskAgencyRetention.updateMany({ where: { id: current.id, updatedAt: current.updatedAt }, data: { ...next, note, updatedById: scope.userId } });
      if (count !== 1) throw new DeskAccessError(409, CHANGED_ELSEWHERE);
      id = current.id;
    } else {
      id = (await tx.deskAgencyRetention.create({ data: { agencyId: agency.id, ...next, note, updatedById: scope.userId } })).id;
    }
    await audit(tx, scope, ctx, 'retention.exception_set', 'DeskAgencyRetention', id, agency.id, { from: current ? before : null, to: next });
  });
  return true;
}

/** Puts an agency back on the Desk's periods. Returns false if it had none of its own. */
export async function removeAgencyRetention(db: Db, scope: DeskScope, agencyId: string, ctx: GuardContext = {}): Promise<boolean> {
  assertDeskPlatform(scope, NEED);
  const agency = await findAgency(db, agencyId);
  const current = await db.deskAgencyRetention.findUnique({ where: { agencyId: agency.id } });
  if (!current) return false;
  await inTransaction(db, async (tx) => {
    const { count } = await tx.deskAgencyRetention.deleteMany({ where: { id: current.id } });
    if (count !== 1) return;
    await audit(tx, scope, ctx, 'retention.exception_removed', 'DeskAgencyRetention', current.id, agency.id, { from: overridesOf(current) });
  });
  return true;
}

/**
 * Places a legal hold on an agency, or on one of its requests by reference
 * number. Refused if the same hold is already in place.
 */
export async function placeLegalHold(db: Db, scope: DeskScope, input: { agencyId?: unknown; reference?: unknown; reason?: unknown }, ctx: GuardContext = {}): Promise<{ id: string }> {
  assertDeskPlatform(scope, NEED);
  const agency = await findAgency(db, input.agencyId);
  const reason = text(input.reason, 'The reason', HOLD_TEXT_MAX, true)!;
  let task: { id: string; reference: number } | null = null;
  if (input.reference !== undefined && input.reference !== null && input.reference !== '') {
    const ref = typeof input.reference === 'string' ? Number(input.reference.trim().replace(/^#/, '')) : input.reference;
    if (typeof ref !== 'number' || !Number.isInteger(ref) || ref < 1) throw bad('Enter the request number, such as 1042.');
    task = await db.task.findFirst({ where: { reference: ref, agencyId: agency.id }, select: { id: true, reference: true } });
    if (!task) throw bad(`${agency.name} has no request #${ref}.`);
  }
  const already = await db.deskLegalHold.count({ where: { agencyId: agency.id, taskId: task?.id ?? null, ...ACTIVE_HOLD } });
  if (already) throw new DeskAccessError(409, task ? `Request #${task.reference} is already on hold.` : `${agency.name} is already on hold.`);
  return inTransaction(db, async (tx) => {
    const hold = await tx.deskLegalHold.create({ data: { agencyId: agency.id, taskId: task?.id ?? null, reason, placedById: scope.userId, liftedAt: null } });
    await audit(tx, scope, ctx, 'legal_hold.placed', 'DeskLegalHold', hold.id, agency.id, { taskId: task?.id ?? null, reference: task?.reference ?? null, reason });
    return { id: hold.id };
  });
}

/** Lifts a hold, with a note. From the next run, what it kept is deleted when due. */
export async function liftLegalHold(db: Db, scope: DeskScope, holdId: unknown, input: { note?: unknown }, ctx: GuardContext = {}): Promise<void> {
  assertDeskPlatform(scope, NEED);
  if (!isObjectId(holdId)) throw notFound();
  const note = text(input.note, 'The note', HOLD_TEXT_MAX, true)!;
  const hold = await db.deskLegalHold.findUnique({ where: { id: holdId } });
  if (!hold) throw notFound();
  if (hold.liftedAt) throw new DeskAccessError(409, 'This hold has already been lifted.');
  await inTransaction(db, async (tx) => {
    const { count } = await tx.deskLegalHold.updateMany({ where: { id: hold.id, ...ACTIVE_HOLD }, data: { liftedAt: new Date(), liftedById: scope.userId, liftNote: note } });
    if (count !== 1) throw new DeskAccessError(409, 'This hold has already been lifted.');
    await audit(tx, scope, ctx, 'legal_hold.lifted', 'DeskLegalHold', hold.id, hold.agencyId, { taskId: hold.taskId, placedAt: hold.placedAt.toISOString(), note });
  });
}
