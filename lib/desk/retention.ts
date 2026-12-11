/**
 * Module 65: how long the Desk keeps what is on its way out (client answer,
 * provisional: 30 days each).
 *
 *  - An import uploaded but never committed (a draft) is removed, rows and all,
 *    once it has gone `importDraftDays` without a change. Its rows are client
 *    data. The log entries stay.
 *  - A removed document can be restored for `removedDocumentDays`; then its
 *    stored file is deleted for good. The record stays, marked removed, so the
 *    request's history still says what was attached and removed.
 *
 * Desk operations (`settings.operations`) set both periods, within limits;
 * every change is audited. A change applies to everything already waiting,
 * from the next run: a shorter period lets older items go at that run.
 *
 * The scheduled run (`runRetentionJob`) follows the credit and renewal runs on
 * the same timer, and records counts only.
 */
import { Prisma, type PrismaClient } from '@prisma/client';
import { DeskAccessError, type DeskScope, type GuardContext } from './access';
import { assertDeskPlatform } from './agency-setup';
import { recordAudit } from './audit';
import type { DocumentStore } from './task-documents';
import { deleteObject, isStorageConfigured } from '../storage/r2';

type Db = PrismaClient;
/** What the run needs of the file store (the app's is R2; tests pass their own). */
type FileStore = Pick<DocumentStore, 'configured' | 'remove'>;
const r2Files: FileStore = { configured: isStorageConfigured, remove: deleteObject };

export const RETENTION_ID = 'default';
export const RETENTION_JOB_ID = 'retention';
export const DEFAULT_RETENTION = { importDraftDays: 30, removedDocumentDays: 30 } as const;
export const RETENTION_LIMITS = { min: 7, max: 365 } as const;
/** A run handles at most this many of each, so one run never takes long; the next picks up the rest. */
export const RETENTION_BATCH_MAX = 500;

const DAY = 86_400_000;
const CHANGED_ELSEWHERE = 'Someone else just changed the retention settings. Reload and try again.';

export interface RetentionSettings { importDraftDays: number; removedDocumentDays: number }

export async function loadRetention(db: Pick<Db, 'deskRetention'>): Promise<RetentionSettings> {
  const row = await db.deskRetention.findUnique({ where: { id: RETENTION_ID } });
  return row ? { importDraftDays: row.importDraftDays, removedDocumentDays: row.removedDocumentDays } : { ...DEFAULT_RETENTION };
}

/** Until when a document removed at `deletedAt` can be restored. Pure. */
export const restorableUntil = (deletedAt: Date, s: RetentionSettings) => new Date(deletedAt.getTime() + s.removedDocumentDays * DAY);
/** When an unfinished import last changed at `updatedAt` is removed. Pure. */
export const draftExpiresAt = (updatedAt: Date, s: RetentionSettings) => new Date(updatedAt.getTime() + s.importDraftDays * DAY);

// ── Settings ──

export async function getRetentionSetup(db: Db, scope: DeskScope) {
  assertDeskPlatform(scope, ['settings.operations']);
  const [row, settings, drafts, kept, run] = await Promise.all([
    db.deskRetention.findUnique({ where: { id: RETENTION_ID } }),
    loadRetention(db),
    db.importBatch.count({ where: { status: { in: ['STAGED', 'FAILED'] } } }),
    db.taskDocument.count({ where: { fileKept: true, deletedAt: { not: null } } }),
    db.deskJobRun.findUnique({ where: { id: RETENTION_JOB_ID } }),
  ]);
  return {
    version: row?.updatedAt.toISOString() ?? null,
    ...settings,
    defaults: DEFAULT_RETENTION,
    limits: RETENTION_LIMITS,
    /** What is waiting now, across every agency. */
    waiting: { draftImports: drafts, removedDocuments: kept },
    lastRun: run ? { at: (run.finishedAt ?? run.startedAt).toISOString(), result: run.result, failed: !!run.error } : null,
  };
}

function days(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < RETENTION_LIMITS.min || value > RETENTION_LIMITS.max) {
    throw new DeskAccessError(400, `${what}: choose a whole number of days from ${RETENTION_LIMITS.min} to ${RETENTION_LIMITS.max}.`);
  }
  return value;
}

/** Saves both periods. Returns false when nothing changed. */
export async function saveRetention(db: Db, scope: DeskScope, input: { version?: unknown; importDraftDays?: unknown; removedDocumentDays?: unknown }, ctx: GuardContext = {}): Promise<boolean> {
  assertDeskPlatform(scope, ['settings.operations']);
  const next = { importDraftDays: days(input.importDraftDays, 'Unfinished imports'), removedDocumentDays: days(input.removedDocumentDays, 'Removed documents') };
  const current = await db.deskRetention.findUnique({ where: { id: RETENTION_ID } });
  if (current && input.version !== undefined && input.version !== current.updatedAt.toISOString()) throw new DeskAccessError(409, CHANGED_ELSEWHERE);
  const before = current ? { importDraftDays: current.importDraftDays, removedDocumentDays: current.removedDocumentDays } : { ...DEFAULT_RETENTION };
  if (current && before.importDraftDays === next.importDraftDays && before.removedDocumentDays === next.removedDocumentDays) return false;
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

export interface RetentionRunResult { importsExpired: number; documentsPurged: number; skipped: number; failed: number }

/**
 * Removes unfinished imports past their period and deletes the stored files of
 * documents removed longer ago than theirs. `agencyIds` limits it (tests); the
 * scheduled run passes none. Recorded as a DeskJobRun under `jobId`, counts only.
 */
export async function runRetentionJob(db: Db, opts: { now?: Date; agencyIds?: string[]; jobId?: string; store?: FileStore } = {}): Promise<RetentionRunResult> {
  const now = opts.now ?? new Date();
  const store = opts.store ?? r2Files;
  const result: RetentionRunResult = { importsExpired: 0, documentsPurged: 0, skipped: 0, failed: 0 };
  let error = null as string | null;
  const fail = (err: unknown, what: string) => {
    result.failed += 1;
    error ??= err instanceof Error ? err.message : String(err);
    console.error(`[desk/retention] ${what} failed`, err);
  };
  const agencies = opts.agencyIds ? { agencyId: { in: opts.agencyIds } } : {};
  try {
    const settings = await loadRetention(db);

    // Unfinished imports. Marked FAILED first, as a discard does, so a commit
    // can't start on rows being removed, and only if nobody touched it meanwhile.
    // Its last-changed time is kept, so one left part way is finished next run.
    const draftCutoff = new Date(now.getTime() - settings.importDraftDays * DAY);
    const drafts = await db.importBatch.findMany({
      where: { ...agencies, status: { in: ['STAGED', 'FAILED'] }, updatedAt: { lte: draftCutoff } },
      select: { id: true, agencyId: true, updatedAt: true, rowCount: true, createdAt: true },
      orderBy: { updatedAt: 'asc' }, take: RETENTION_BATCH_MAX,
    });
    for (const batch of drafts) {
      try {
        const { count } = await db.importBatch.updateMany({ where: { id: batch.id, status: { in: ['STAGED', 'FAILED'] }, updatedAt: batch.updatedAt }, data: { status: 'FAILED', updatedAt: batch.updatedAt } });
        if (count !== 1) { result.skipped += 1; continue; }
        await recordAudit(db, {
          actor: null, action: 'import.expired', entityType: 'ImportBatch', entityId: batch.id, agencyId: batch.agencyId,
          metadata: { rowCount: batch.rowCount, uploadedAt: batch.createdAt.toISOString(), lastChangedAt: batch.updatedAt.toISOString(), days: settings.importDraftDays },
        });
        // As removeRows (lib/desk/imports.ts), which imports this file.
        await db.$runCommandRaw({ delete: 'ImportRow', deletes: [{ q: { batchId: { $oid: batch.id } }, limit: 0 }] });
        await db.importBatch.delete({ where: { id: batch.id } });
        result.importsExpired += 1;
      } catch (err) {
        // Left FAILED: the next run (or a discard) finishes it.
        fail(err, `expiring import ${batch.id}`);
      }
    }

    // Removed documents. Claimed first (no longer restorable), then the file is
    // deleted; if that fails the claim is undone and the next run tries again.
    const docCutoff = new Date(now.getTime() - settings.removedDocumentDays * DAY);
    const removed = await db.taskDocument.findMany({
      where: { ...agencies, fileKept: true, deletedAt: { not: null, lte: docCutoff } },
      select: { id: true, agencyId: true, taskId: true, storageKey: true, deletedAt: true, sensitivity: true },
      orderBy: { deletedAt: 'asc' }, take: RETENTION_BATCH_MAX,
    });
    if (removed.length && !store.configured()) {
      // Nothing claimed: the files wait until storage is back.
      result.skipped += removed.length;
      console.error('[desk/retention] storage is not configured; removed files are kept until it is');
    } else {
      for (const doc of removed) {
        const { count } = await db.taskDocument.updateMany({
          where: { id: doc.id, fileKept: true, deletedAt: { not: null, lte: docCutoff } },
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
            metadata: { taskId: doc.taskId, sensitivity: doc.sensitivity, removedAt: doc.deletedAt!.toISOString(), days: settings.removedDocumentDays },
          });
        } catch (err) {
          // The file is gone either way; the run records the failure.
          fail(err, `logging the purge of document ${doc.id}`);
        }
        result.documentsPurged += 1;
      }
    }
  } catch (err) {
    fail(err, 'the run');
  }
  const run = { startedAt: now, finishedAt: new Date(), result: { ...result }, error: error?.slice(0, 500) ?? null };
  const jobId = opts.jobId ?? RETENTION_JOB_ID;
  try {
    await db.deskJobRun.upsert({ where: { id: jobId }, create: { id: jobId, ...run }, update: run });
  } catch (err) {
    console.error('[desk/retention] could not record the run', err);
  }
  return result;
}
