/**
 * Modules 65–66: how long the Desk keeps things, then deletes them for good.
 *
 * Short periods (Module 65, client's provisional answer 30 days each):
 *  - An import uploaded but never committed (a draft) is removed, rows and all,
 *    once it has gone `importDraftDays` without a change. The log entries stay.
 *  - A removed document can be restored for `removedDocumentDays`; then its
 *    stored file is deleted. The record stays, marked removed, so the request's
 *    history still says what was attached and removed.
 *
 * Long periods (Module 66, client's provisional answer 7 years each):
 *  - A closed request is deleted, with its subtasks, history, files, charge
 *    steps, flags and notifications, `taskHistoryYears` after its last activity
 *    (and its subtasks' last activity). Credit-ledger entries and renewal claims
 *    stay, without the link to it.
 *  - Audit entries are deleted `auditLogYears` after they were written.
 *  - A committed or undone import (its rows) is deleted `importHistoryYears`
 *    after its last change; what it added to the book stays, no longer linked.
 *
 * Desk operations (`settings.operations`) set every period, within limits, and
 * may give an agency its own (DeskAgencyRetention). A legal hold (DeskLegalHold)
 * on an agency, or on a request (covering the request and its subtasks), stops
 * every deletion for it until lifted. All of it is audited (retention-admin.ts).
 * A change applies to everything already waiting, from the next run.
 *
 * The scheduled run (`runRetentionJob`) follows the credit and renewal runs on
 * the same timer, and records counts only.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { DeskAccessError, type DeskScope, type GuardContext } from './access';
import { assertDeskPlatform } from './agency-setup';
import { recordAudit } from './audit';
import type { DocumentStore } from './task-documents';
import { TOP_LEVEL } from './task-filters';
import { deleteObject, isStorageConfigured } from '../storage/r2';

type Db = PrismaClient;
/** What the run needs of the file store (the app's is R2; tests pass their own). */
type FileStore = Pick<DocumentStore, 'configured' | 'remove'>;
const r2Files: FileStore = { configured: isStorageConfigured, remove: deleteObject };

export const RETENTION_ID = 'default';
export const RETENTION_JOB_ID = 'retention';
export const DEFAULT_RETENTION = { importDraftDays: 30, removedDocumentDays: 30, taskHistoryYears: 7, auditLogYears: 7, importHistoryYears: 7 } as const;
/** Days, for the short periods. */
export const RETENTION_LIMITS = { min: 7, max: 365 } as const;
/** Years, for the long ones. */
export const RETENTION_YEAR_LIMITS = { min: 1, max: 25 } as const;
/** A run handles at most this many of each, so one run never takes long; the next picks up the rest. */
export const RETENTION_BATCH_MAX = 500;
/** Closed requests deleted per run (each is several deletions). */
export const RETENTION_REQUEST_MAX = 200;

export const DAY_FIELDS = ['importDraftDays', 'removedDocumentDays'] as const;
export const YEAR_FIELDS = ['taskHistoryYears', 'auditLogYears', 'importHistoryYears'] as const;
export const RETENTION_FIELDS = [...DAY_FIELDS, ...YEAR_FIELDS] as const;
export type RetentionField = (typeof RETENTION_FIELDS)[number];
export const FIELD_LABELS: Record<RetentionField, string> = {
  importDraftDays: 'Unfinished imports', removedDocumentDays: 'Removed documents',
  taskHistoryYears: 'Closed requests', auditLogYears: 'Audit log', importHistoryYears: 'Import history',
};

const DAY = 86_400_000;
const CHANGED_ELSEWHERE = 'Someone else just changed the retention settings. Reload and try again.';
/** Import statuses that are history, not drafts: finished, stopped part way, or undone. */
const IMPORT_HISTORY = ['COMMITTED', 'COMMITTING', 'UNDONE'] as const;

export type RetentionSettings = Record<RetentionField, number>;
export type RetentionOverrides = Partial<Record<RetentionField, number | null>>;

const isYears = (f: RetentionField) => (YEAR_FIELDS as readonly string[]).includes(f);

/** The Desk's periods (a field never saved is the default). */
function deskSettings(row: Partial<Record<RetentionField, number | null>> | null): RetentionSettings {
  const out = { ...DEFAULT_RETENTION } as RetentionSettings;
  for (const f of RETENTION_FIELDS) if (typeof row?.[f] === 'number') out[f] = row[f]!;
  return out;
}

/** The Desk's settings over which an agency's own fields are laid. Pure. */
export function mergeRetention(desk: RetentionSettings, own: RetentionOverrides | null | undefined): RetentionSettings {
  const out = { ...desk };
  for (const f of RETENTION_FIELDS) if (typeof own?.[f] === 'number') out[f] = own[f]!;
  return out;
}

/** The periods that apply: the Desk's, or one agency's (its own over the Desk's). */
export async function loadRetention(db: Pick<Db, 'deskRetention' | 'deskAgencyRetention'>, agencyId?: string | null): Promise<RetentionSettings> {
  const [row, own] = await Promise.all([
    db.deskRetention.findUnique({ where: { id: RETENTION_ID } }),
    agencyId ? db.deskAgencyRetention.findUnique({ where: { agencyId } }) : null,
  ]);
  return mergeRetention(deskSettings(row), own);
}

/** Is the agency under a legal hold? (A request's own hold isn't checked here.) */
export async function agencyOnHold(db: Pick<Db, 'deskLegalHold'>, agencyId: string): Promise<boolean> {
  return (await db.deskLegalHold.count({ where: { agencyId, taskId: null, ...ACTIVE_HOLD } })) > 0;
}

/** Is this request under a legal hold: its own, its agency's, or one on its main request or any of its subtasks (a hold covers the whole request)? */
export async function taskOnHold(db: Pick<Db, 'deskLegalHold' | 'task'>, task: { id: string; agencyId: string; parentTaskId?: string | null }): Promise<boolean> {
  const root = task.parentTaskId ?? task.id;
  const children = await db.task.findMany({ where: { parentTaskId: root }, select: { id: true } });
  const ids = [root, ...children.map((c) => c.id)];
  return (await db.deskLegalHold.count({ where: { agencyId: task.agencyId, ...ACTIVE_HOLD, OR: [{ taskId: null }, { taskId: { in: ids } }] } })) > 0;
}

/** A hold still in place. */
export const ACTIVE_HOLD = { OR: [{ liftedAt: null }, { liftedAt: { isSet: false } }] } satisfies Prisma.DeskLegalHoldWhereInput;

/** Until when a document removed at `deletedAt` can be restored. Pure. */
export const restorableUntil = (deletedAt: Date, s: Pick<RetentionSettings, 'removedDocumentDays'>) => new Date(deletedAt.getTime() + s.removedDocumentDays * DAY);
/** When an unfinished import last changed at `updatedAt` is removed. Pure. */
export const draftExpiresAt = (updatedAt: Date, s: Pick<RetentionSettings, 'importDraftDays'>) => new Date(updatedAt.getTime() + s.importDraftDays * DAY);
/** The moment `years` before `now` (same date and time, in UTC). Pure. */
export function yearsBefore(now: Date, years: number): Date {
  const d = new Date(now.getTime());
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d;
}

// ── Settings ──

export async function getRetentionSetup(db: Db, scope: DeskScope) {
  assertDeskPlatform(scope, ['settings.operations']);
  const [row, drafts, kept, run] = await Promise.all([
    db.deskRetention.findUnique({ where: { id: RETENTION_ID } }),
    db.importBatch.count({ where: { status: { in: ['STAGED', 'FAILED'] } } }),
    db.taskDocument.count({ where: { fileKept: true, deletedAt: { not: null } } }),
    db.deskJobRun.findUnique({ where: { id: RETENTION_JOB_ID } }),
  ]);
  return {
    version: row?.updatedAt.toISOString() ?? null,
    ...deskSettings(row),
    defaults: DEFAULT_RETENTION,
    limits: RETENTION_LIMITS,
    yearLimits: RETENTION_YEAR_LIMITS,
    /** What is waiting now, across every agency. */
    waiting: { draftImports: drafts, removedDocuments: kept },
    lastRun: run ? { at: (run.finishedAt ?? run.startedAt).toISOString(), result: run.result, failed: !!run.error } : null,
  };
}

/** One period, checked against its limits. `what` names it in the message. */
export function retentionValue(field: RetentionField, value: unknown, what = FIELD_LABELS[field]): number {
  const { min, max } = isYears(field) ? RETENTION_YEAR_LIMITS : RETENTION_LIMITS;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new DeskAccessError(400, `${what}: choose a whole number of ${isYears(field) ? 'years' : 'days'} from ${min} to ${max}.`);
  }
  return value;
}

/**
 * Saves the Desk's periods. The two in days are required; a period in years
 * left out keeps its value. Returns false when nothing changed.
 */
export async function saveRetention(db: Db, scope: DeskScope, input: { version?: unknown } & Partial<Record<RetentionField, unknown>>, ctx: GuardContext = {}): Promise<boolean> {
  assertDeskPlatform(scope, ['settings.operations']);
  const current = await db.deskRetention.findUnique({ where: { id: RETENTION_ID } });
  const before = deskSettings(current);
  const next = { ...before };
  for (const f of RETENTION_FIELDS) {
    if (isYears(f) && input[f] === undefined) continue;
    next[f] = retentionValue(f, input[f]);
  }
  if (current && input.version !== undefined && input.version !== current.updatedAt.toISOString()) throw new DeskAccessError(409, CHANGED_ELSEWHERE);
  if (current && RETENTION_FIELDS.every((f) => before[f] === next[f])) return false;
  try {
    await db.$transaction(async (tx) => {
      if (current) {
        // Only if nobody saved since this one read it.
        const { count } = await tx.deskRetention.updateMany({ where: { id: RETENTION_ID, updatedAt: current.updatedAt }, data: { ...next, updatedById: scope.userId } });
        if (count !== 1) throw new DeskAccessError(409, CHANGED_ELSEWHERE);
      } else {
        await tx.deskRetention.create({ data: { id: RETENTION_ID, ...next, updatedById: scope.userId } });
      }
      await recordAudit(tx, {
        actor: { id: scope.userId, role: scope.role }, action: 'retention.changed', entityType: 'DeskRetention', entityId: RETENTION_ID,
        metadata: { from: before, to: next }, ip: ctx.ip, userAgent: ctx.userAgent,
      });
    }, { timeout: 20_000, maxWait: 10_000 });
  } catch (err) {
    // Two first saves at once: the second finds the row already made.
    if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2002' || err.code === 'P2034')) throw new DeskAccessError(409, CHANGED_ELSEWHERE);
    throw err;
  }
  return true;
}

// ── The scheduled run ──

export interface RetentionRunResult {
  importsExpired: number; documentsPurged: number;
  requestsPurged: number; importsPurged: number; auditPurged: number; notificationsPurged: number;
  /** Unfinished imports, removed files and closed requests due but kept by a legal hold (an agency's held requests aren't counted). */
  held: number;
  skipped: number; failed: number;
}

/** Who is held, and each agency's own periods, read once per run. */
interface RunPlan {
  desk: RetentionSettings;
  own: Map<string, RetentionOverrides>;
  heldAgencies: Set<string>;
  /** Every request covered by a hold on it, its main request or one of its subtasks. */
  heldTasks: Set<string>;
  /** Limits the run to these agencies (tests). */
  limit?: string[];
}

async function runPlan(db: Db, limit?: string[]): Promise<RunPlan> {
  const [row, own, holds] = await Promise.all([
    db.deskRetention.findUnique({ where: { id: RETENTION_ID } }),
    db.deskAgencyRetention.findMany(),
    db.deskLegalHold.findMany({ where: ACTIVE_HOLD, select: { agencyId: true, taskId: true } }),
  ]);
  const heldAgencies = new Set(holds.filter((h) => !h.taskId).map((h) => h.agencyId));
  const named = [...new Set(holds.flatMap((h) => (h.taskId ? [h.taskId] : [])))];
  const heldTasks = new Set<string>();
  if (named.length) {
    // The hold covers the whole request: its main request and every subtask.
    const tasks = await db.task.findMany({ where: { id: { in: named } }, select: { id: true, parentTaskId: true } });
    const roots = [...new Set(tasks.map((t) => t.parentTaskId ?? t.id))];
    const children = await db.task.findMany({ where: { parentTaskId: { in: roots } }, select: { id: true } });
    for (const id of [...named, ...roots, ...children.map((c) => c.id)]) heldTasks.add(id);
  }
  return { desk: deskSettings(row), own: new Map(own.map((o) => [o.agencyId, o])), heldAgencies, heldTasks, limit };
}

/**
 * The agencies sharing one period for `field`: those on the Desk's (every one
 * without its own, and, for log entries, those with no agency), then each with
 * its own. Agencies under a hold are in none.
 */
function groupsFor(plan: RunPlan, field: RetentionField) {
  const own = [...plan.own.entries()].filter(([, o]) => typeof o[field] === 'number').map(([id, o]) => ({ id, value: o[field] as number }));
  const notIn = [...new Set([...plan.heldAgencies, ...own.map((o) => o.id)])];
  const groups: { in?: string[]; notIn: string[]; value: number }[] = [{ in: plan.limit, notIn, value: plan.desk[field] }];
  for (const o of own) {
    if (plan.heldAgencies.has(o.id) || (plan.limit && !plan.limit.includes(o.id))) continue;
    groups.push({ in: [o.id], notIn: [], value: o.value });
  }
  return groups;
}
const agencyWhere = (g: { in?: string[]; notIn: string[] }) => ({ agencyId: { ...(g.in ? { in: g.in } : {}), notIn: g.notIn } });
/** The same, for a raw command: ids as ObjectIds. An empty `$nin` also matches entries with no agency. */
const rawAgency = (g: { in?: string[]; notIn: string[] }) => ({ ...(g.in ? { $in: g.in.map(oid) } : {}), $nin: g.notIn.map(oid) });
const oid = (id: string) => ({ $oid: id });
const rawDate = (d: Date) => ({ $date: d.toISOString() });

/** Deletes with one raw command (no Prisma emulation needed); returns how many went. */
async function rawDelete(db: Db, collection: string, q: Prisma.InputJsonObject): Promise<number> {
  const res = await db.$runCommandRaw({ delete: collection, deletes: [{ q, limit: 0 }] }) as { n?: number };
  return Number(res.n ?? 0);
}

/**
 * Removes what has passed its period, for every agency not under a legal hold:
 * unfinished imports and removed files (days), then closed requests, import
 * history, notifications and audit entries (years). `agencyIds` limits it
 * (tests); the scheduled run passes none, and only then are entries with no
 * agency included. Recorded as a DeskJobRun under `jobId`, counts only.
 */
export async function runRetentionJob(db: Db, opts: { now?: Date; agencyIds?: string[]; jobId?: string; store?: FileStore } = {}): Promise<RetentionRunResult> {
  const now = opts.now ?? new Date();
  const store = opts.store ?? r2Files;
  const result: RetentionRunResult = { importsExpired: 0, documentsPurged: 0, requestsPurged: 0, importsPurged: 0, auditPurged: 0, notificationsPurged: 0, held: 0, skipped: 0, failed: 0 };
  let error = null as string | null;
  const fail = (err: unknown, what: string) => {
    result.failed += 1;
    error ??= err instanceof Error ? err.message : String(err);
    console.error(`[desk/retention] ${what} failed`, err);
  };
  const step = async (what: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (err) { fail(err, what); }
  };
  const limit = opts.agencyIds ? { agencyId: { in: opts.agencyIds } } : {};
  let plan: RunPlan;
  try {
    plan = await runPlan(db, opts.agencyIds);
  } catch (err) {
    fail(err, 'reading the settings');
    return record(db, opts.jobId, now, result, error);
  }
  const periodOf = (agencyId: string) => mergeRetention(plan.desk, plan.own.get(agencyId));

  // Unfinished imports. Marked FAILED first, as a discard does, so a commit
  // can't start on rows being removed, and only if nobody touched it meanwhile.
  // Its last-changed time is kept, so one left part way is finished next run.
  await step('expiring imports', async () => {
    const shortest = Math.min(plan.desk.importDraftDays, ...[...plan.own.values()].map((o) => o.importDraftDays ?? Infinity));
    const drafts = await db.importBatch.findMany({
      where: { ...limit, status: { in: ['STAGED', 'FAILED'] }, updatedAt: { lte: new Date(now.getTime() - shortest * DAY) } },
      select: { id: true, agencyId: true, updatedAt: true, rowCount: true, createdAt: true },
      orderBy: { updatedAt: 'asc' }, take: RETENTION_BATCH_MAX,
    });
    for (const batch of drafts) {
      const days = periodOf(batch.agencyId).importDraftDays;
      if (batch.updatedAt.getTime() > now.getTime() - days * DAY) continue; // its agency keeps them longer
      if (plan.heldAgencies.has(batch.agencyId)) { result.held += 1; continue; }
      try {
        const { count } = await db.importBatch.updateMany({ where: { id: batch.id, status: { in: ['STAGED', 'FAILED'] }, updatedAt: batch.updatedAt }, data: { status: 'FAILED', updatedAt: batch.updatedAt } });
        if (count !== 1) { result.skipped += 1; continue; }
        await recordAudit(db, {
          actor: null, action: 'import.expired', entityType: 'ImportBatch', entityId: batch.id, agencyId: batch.agencyId,
          metadata: { rowCount: batch.rowCount, uploadedAt: batch.createdAt.toISOString(), lastChangedAt: batch.updatedAt.toISOString(), days },
        });
        // As removeRows (lib/desk/imports.ts), which imports this file.
        await rawDelete(db, 'ImportRow', { batchId: oid(batch.id) });
        await db.importBatch.delete({ where: { id: batch.id } });
        result.importsExpired += 1;
      } catch (err) {
        // Left FAILED: the next run (or a discard) finishes it.
        fail(err, `expiring import ${batch.id}`);
      }
    }
  });

  // Removed documents. Claimed first (no longer restorable), then the file is
  // deleted; if that fails the claim is undone and the next run tries again.
  await step('purging removed files', async () => {
    const shortest = Math.min(plan.desk.removedDocumentDays, ...[...plan.own.values()].map((o) => o.removedDocumentDays ?? Infinity));
    const removed = await db.taskDocument.findMany({
      where: { ...limit, fileKept: true, deletedAt: { not: null, lte: new Date(now.getTime() - shortest * DAY) } },
      select: { id: true, agencyId: true, taskId: true, storageKey: true, deletedAt: true, sensitivity: true },
      orderBy: { deletedAt: 'asc' }, take: RETENTION_BATCH_MAX,
    });
    const due = removed.filter((d) => d.deletedAt!.getTime() <= now.getTime() - periodOf(d.agencyId).removedDocumentDays * DAY);
    const free = due.filter((d) => !plan.heldAgencies.has(d.agencyId) && !plan.heldTasks.has(d.taskId));
    result.held += due.length - free.length;
    if (free.length && !store.configured()) {
      // Nothing claimed: the files wait until storage is back.
      result.skipped += free.length;
      console.error('[desk/retention] storage is not configured; removed files are kept until it is');
      return;
    }
    for (const doc of free) {
      const days = periodOf(doc.agencyId).removedDocumentDays;
      const { count } = await db.taskDocument.updateMany({
        where: { id: doc.id, fileKept: true, deletedAt: { not: null, lte: new Date(now.getTime() - days * DAY) } },
        data: { fileKept: false, purgedAt: now },
      });
      if (count !== 1) { result.skipped += 1; continue; }
      try {
        await store.remove(doc.storageKey);
      } catch (err) {
        await db.taskDocument.update({ where: { id: doc.id }, data: { fileKept: true, purgedAt: null } }).catch(() => undefined);
        fail(err, `deleting the file of document ${doc.id}`);
        continue;
      }
      try {
        await recordAudit(db, {
          actor: null, action: 'document.purged', entityType: 'TaskDocument', entityId: doc.id, agencyId: doc.agencyId,
          metadata: { taskId: doc.taskId, sensitivity: doc.sensitivity, removedAt: doc.deletedAt!.toISOString(), days },
        });
      } catch (err) {
        // The file is gone either way; the run records the failure.
        fail(err, `logging the purge of document ${doc.id}`);
      }
      result.documentsPurged += 1;
    }
  });

  // Closed requests, each with its subtasks, once every one of them is closed
  // and past the period.
  await step('deleting closed requests', async () => {
    for (const g of groupsFor(plan, 'taskHistoryYears')) {
      const cutoff = yearsBefore(now, g.value);
      const roots = await db.task.findMany({
        where: { ...agencyWhere(g), ...TOP_LEVEL, status: { in: ['COMPLETED', 'CANCELLED'] }, lastActivityAt: { lte: cutoff } },
        select: { id: true, agencyId: true, reference: true, completedAt: true, cancelledAt: true, lastActivityAt: true },
        orderBy: { lastActivityAt: 'asc' }, take: RETENTION_REQUEST_MAX,
      });
      for (const root of roots) {
        if (plan.heldTasks.has(root.id)) { result.held += 1; continue; }
        try {
          const purged = await purgeRequest(db, root, cutoff, now, store, g.value);
          if (purged === 'purged') result.requestsPurged += 1;
          else if (purged === 'skipped') result.skipped += 1;
        } catch (err) {
          fail(err, `deleting request ${root.reference}`);
        }
      }
    }
  });

  // Import history. What the import added to the book stays, no longer linked.
  await step('deleting import history', async () => {
    for (const g of groupsFor(plan, 'importHistoryYears')) {
      const batches = await db.importBatch.findMany({
        where: { ...agencyWhere(g), status: { in: [...IMPORT_HISTORY] }, updatedAt: { lte: yearsBefore(now, g.value) } },
        select: { id: true, agencyId: true, status: true, rowCount: true, createdAt: true, committedAt: true, undoneAt: true, updatedAt: true },
        orderBy: { updatedAt: 'asc' }, take: RETENTION_BATCH_MAX,
      });
      for (const b of batches) {
        try {
          // Only if it hasn't changed since (an undo would).
          const gone = await db.importBatch.deleteMany({ where: { id: b.id, updatedAt: b.updatedAt } });
          if (gone.count !== 1) { result.skipped += 1; continue; }
          await rawDelete(db, 'ImportRow', { batchId: oid(b.id) });
          await db.insuredAccount.updateMany({ where: { importBatchId: b.id }, data: { importBatchId: null } });
          await db.policy.updateMany({ where: { importBatchId: b.id }, data: { importBatchId: null } });
          await recordAudit(db, {
            actor: null, action: 'import.purged', entityType: 'ImportBatch', entityId: b.id, agencyId: b.agencyId,
            metadata: { status: b.status, rowCount: b.rowCount, uploadedAt: b.createdAt.toISOString(), lastChangedAt: b.updatedAt.toISOString(), years: g.value },
          });
          result.importsPurged += 1;
        } catch (err) {
          fail(err, `deleting import ${b.id}`);
        }
      }
    }
  });

  // Notifications (emails sent, in-app items), on the request period. Those of
  // a held request stay.
  await step('deleting notifications', async () => {
    const tasks = { $nin: [...plan.heldTasks].map(oid) };
    for (const g of groupsFor(plan, 'taskHistoryYears')) {
      const q = { agencyId: rawAgency(g), taskId: tasks, createdAt: { $lte: rawDate(yearsBefore(now, g.value)) } };
      const n = (await rawDelete(db, 'DeskNotification', q)) + (await rawDelete(db, 'DeskInboxItem', q));
      if (!n) continue;
      result.notificationsPurged += n;
      await recordAudit(db, { actor: null, action: 'notification.purged', entityType: 'DeskNotification', agencyId: g.in?.length === 1 ? g.in[0] : null, metadata: { count: n, years: g.value } });
    }
  });

  // Audit entries, last. Those about a held request stay too.
  await step('deleting audit entries', async () => {
    const held = [...plan.heldTasks];
    for (const g of groupsFor(plan, 'auditLogYears')) {
      const n = await rawDelete(db, 'DeskAuditLog', {
        agencyId: rawAgency(g),
        createdAt: { $lte: rawDate(yearsBefore(now, g.value)) },
        entityId: { $nin: held },
        'metadata.taskId': { $nin: held },
      });
      if (!n) continue;
      result.auditPurged += n;
      await recordAudit(db, { actor: null, action: 'audit.purged', entityType: 'DeskAuditLog', agencyId: g.in?.length === 1 ? g.in[0] : null, metadata: { count: n, years: g.value } });
    }
  });

  return record(db, opts.jobId, now, result, error);
}

/**
 * Deletes one closed request and its subtasks: stored files first (claimed as
 * for removed files), then everything recorded against them, then the requests.
 * Left alone ('waiting') while any subtask is open or recent.
 */
async function purgeRequest(
  db: Db, root: { id: string; agencyId: string; reference: number; completedAt: Date | null; cancelledAt: Date | null; lastActivityAt: Date },
  cutoff: Date, now: Date, store: FileStore, years: number,
): Promise<'purged' | 'waiting' | 'skipped'> {
  const children = await db.task.findMany({ where: { parentTaskId: root.id }, select: { id: true, status: true, lastActivityAt: true } });
  if (children.some((c) => (c.status !== 'COMPLETED' && c.status !== 'CANCELLED') || c.lastActivityAt > cutoff)) return 'waiting';
  const ids = [root.id, ...children.map((c) => c.id)];

  // Files still stored: those attached, and those removed but kept.
  const files = await db.taskDocument.findMany({
    where: { taskId: { in: ids }, OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }, { fileKept: true }] },
    select: { id: true, storageKey: true, deletedAt: true, fileKept: true },
  });
  if (files.length && !store.configured()) {
    console.error('[desk/retention] storage is not configured; closed requests with files are kept until it is');
    return 'skipped';
  }
  for (const f of files) {
    await db.taskDocument.update({ where: { id: f.id }, data: { deletedAt: f.deletedAt ?? now, fileKept: false, purgedAt: now } });
    try {
      await store.remove(f.storageKey);
    } catch (err) {
      await db.taskDocument.update({ where: { id: f.id }, data: { deletedAt: f.deletedAt, fileKept: f.fileKept, purgedAt: null } }).catch(() => undefined);
      throw err;
    }
  }

  const taskIds = { taskId: { in: ids } };
  await db.deskInboxItem.deleteMany({ where: taskIds });
  await db.deskNotification.deleteMany({ where: taskIds });
  await db.classificationFlag.deleteMany({ where: taskIds });
  await db.deskChargeStep.deleteMany({ where: taskIds });
  // The ledger keeps its balance; the claim stops the renewal being opened again.
  await db.deskCreditEntry.updateMany({ where: taskIds, data: { taskId: null } });
  await db.deskAutoTaskClaim.updateMany({ where: taskIds, data: { taskId: null } });
  await db.taskEvent.deleteMany({ where: taskIds });
  await db.taskDocument.deleteMany({ where: taskIds });
  if (children.length) await db.task.deleteMany({ where: { id: { in: children.map((c) => c.id) } } });
  await db.task.delete({ where: { id: root.id } });
  await recordAudit(db, {
    actor: null, action: 'task.purged', entityType: 'Task', entityId: root.id, agencyId: root.agencyId,
    metadata: {
      reference: root.reference, subtasks: children.length, files: files.length,
      closedAt: (root.completedAt ?? root.cancelledAt ?? root.lastActivityAt).toISOString(), lastActivityAt: root.lastActivityAt.toISOString(), years,
    },
  });
  return 'purged';
}

async function record(db: Db, jobId: string | undefined, now: Date, result: RetentionRunResult, error: string | null) {
  const run = { startedAt: now, finishedAt: new Date(), result: { ...result }, error: error?.slice(0, 500) ?? null };
  try {
    await db.deskJobRun.upsert({ where: { id: jobId ?? RETENTION_JOB_ID }, create: { id: jobId ?? RETENTION_JOB_ID, ...run }, update: run });
  } catch (err) {
    console.error('[desk/retention] could not record the run', err);
  }
  return result;
}
