/**
 * The Desk, Module 65: retention settings.
 *
 * Unfinished imports expire after a set period; removed documents can be
 * restored for a set period, then their files are purged. Covers the settings
 * (who may change them, limits, audit, concurrent saves), restoring (who, how
 * long, the request's file limit, what is logged), the scheduled run (what it
 * removes and what it leaves, storage failing or missing), and the wiring.
 * Temporary agencies, users, pods and imports only; the Desk's retention row is
 * put back as it was.
 * Run with:  npx tsx script/verify-desk-retention.ts
 */
import 'dotenv/config';
import { readFileSync, existsSync } from 'fs';
import { NextRequest } from 'next/server';
import type { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createSession } from '../lib/auth';
import { DeskAccessError, resolveDeskScope } from '../lib/desk/access';
import { AUDIT_ACTIONS } from '../lib/desk/audit';
import { MAX_DOCUMENTS_PER_TASK } from '../lib/desk/document-files';
import { listImports } from '../lib/desk/imports';
import { itemAllowed, navItemFor } from '../lib/desk/navigation';
import {
  DEFAULT_RETENTION, RETENTION_ID, RETENTION_LIMITS, draftExpiresAt, getRetentionSetup, loadRetention, restorableUntil, runRetentionJob, saveRetention,
} from '../lib/desk/retention';
import { getTaskDetail } from '../lib/desk/task-api';
import { addTaskDocument, removeTaskDocument, restoreTaskDocument, type DocumentStore } from '../lib/desk/task-documents';
import { GET as retentionGet, PUT as retentionPut } from '../app/api/desk/admin/retention/route';
import { POST as restoreRoute } from '../app/api/desk/documents/[id]/restore/route';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail?: unknown) => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== undefined ? `  → ${JSON.stringify(detail)}` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};

const TAG = `m65test${Date.now()}`;
const JOB = `${TAG}-job`;
const DAY = 86_400_000;
const cleanup = { agencyIds: [] as string[], userIds: [] as string[], podIds: [] as string[] };
const read = (p: string) => readFileSync(p, 'utf8');

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  await prisma.taskDocument.deleteMany({ where: { agencyId } });
  await prisma.taskEvent.deleteMany({ where: { agencyId } });
  await prisma.task.deleteMany({ where: { agencyId } });
  await prisma.importRow.deleteMany({ where: { agencyId } });
  await prisma.importBatch.deleteMany({ where: { agencyId } });
  await prisma.insuredAccount.deleteMany({ where: { agencyId } });
  await prisma.agencyPodAccess.deleteMany({ where: { agencyId } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.podMember.deleteMany({ where: { podId: { in: cleanup.podIds } } });
  await prisma.pod.deleteMany({ where: { id: { in: cleanup.podIds } } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: { in: cleanup.userIds } }] } });
  await prisma.session.deleteMany({ where: { userId: { in: cleanup.userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
  await prisma.deskJobRun.deleteMany({ where: { id: { startsWith: TAG } } });
}

const PDF = new Uint8Array([...Buffer.from('%PDF-1.7\n', 'latin1'), ...Buffer.from('x'.repeat(200))]);

function memoryStore(on = true) {
  const files = new Map<string, Uint8Array>();
  const calls: string[] = [];
  const store: DocumentStore & { files: typeof files; calls: string[]; failRemove?: boolean; on: boolean } = {
    files, calls, on,
    configured: () => store.on,
    put: async (key, b) => { calls.push(`put ${key}`); files.set(key, b); },
    link: async (key) => `https://files.example.test/${encodeURIComponent(key)}`,
    remove: async (key) => { calls.push(`remove ${key}`); if (store.failRemove) throw new Error('store down'); files.delete(key); },
  };
  return store;
}

const refusal = async (fn: () => Promise<unknown>) => {
  try { await fn(); return null; } catch (err) { return err instanceof DeskAccessError ? { status: err.status, code: err.code, message: err.message } : { status: -1, code: String(err), message: '' }; }
};

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const req = (url: string, token: string, init: { method?: string; body?: unknown } = {}) =>
  new NextRequest(`http://local.test${url}`, {
    method: init.method ?? 'GET', headers: { cookie: `session_token=${token}`, 'content-type': 'application/json' },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

(async () => {
  const savedRow = await prisma.deskRetention.findUnique({ where: { id: RETENTION_ID } });
  try {
    await prisma.deskRetention.deleteMany({ where: { id: RETENTION_ID } });

    console.log('The rules');
    ok('defaults: 30 days each (the client\'s proposal)', DEFAULT_RETENTION.importDraftDays === 30 && DEFAULT_RETENTION.removedDocumentDays === 30);
    ok('limits: 7 to 365 days', RETENTION_LIMITS.min === 7 && RETENTION_LIMITS.max === 365);
    const t0 = new Date('2030-03-01T12:00:00Z');
    ok('restorable until: removal + the period', restorableUntil(t0, { importDraftDays: 1, removedDocumentDays: 30 }).toISOString() === '2030-03-31T12:00:00.000Z');
    ok('a draft expires: last change + the period', draftExpiresAt(t0, { importDraftDays: 10, removedDocumentDays: 1 }).toISOString() === '2030-03-11T12:00:00.000Z');
    ok('with nothing saved, the defaults apply', JSON.stringify(await loadRetention(prisma)) === JSON.stringify(DEFAULT_RETENTION));
    ok('the new actions are known audit actions', ['retention.changed', 'document.restored', 'document.purged', 'import.expired'].every((a) => (AUDIT_ACTIONS as readonly string[]).includes(a)));

    // ── The world ──
    const mkAgency = async (n: string) => { const a = await prisma.agency.create({ data: { name: `${TAG} ${n}`, deskEnabled: true } }); cleanup.agencyIds.push(a.id); return a; };
    const mkUser = async (n: string, role: UserRole, agencyId: string | null = null, extra: object = {}) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, role, agencyId, firstName: `${TAG}${n}`, lastName: 'Person', mustChangePassword: false, ...extra } });
      cleanup.userIds.push(u.id); return u;
    };
    const A = await mkAgency('A'), B = await mkAgency('B');
    const admin = await mkUser('admin', 'ADMIN', A.id);
    const csr = await mkUser('csr', 'CSR', A.id, { bookAccess: 'ALL' });
    const am = await mkUser('am', 'ACCOUNT_MANAGER');
    const ops = await mkUser('ops', 'DESK_ADMIN');
    const va = await mkUser('va', 'DESK_VA');
    const va2 = await mkUser('vatwo', 'DESK_VA');
    const pod = await prisma.pod.create({ data: { code: TAG, name: `${TAG} Pod` } }); cleanup.podIds.push(pod.id);
    await prisma.podMember.createMany({ data: [{ podId: pod.id, userId: va.id }, { podId: pod.id, userId: va2.id }] });
    await prisma.agencyPodAccess.create({ data: { agencyId: A.id, podId: pod.id } });
    await prisma.agencyDeskAssignment.create({ data: { agencyId: A.id, primaryAmId: am.id } });
    const acme = await prisma.insuredAccount.create({ data: { agencyId: A.id, name: `${TAG} Acme`, nameKey: `${TAG} acme` } });
    let n = 0;
    const mkTask = (title: string, data: object = {}, agencyId = A.id) => {
      n += 1;
      return prisma.task.create({ data: { reference: 930_000_000 + (Date.now() % 60_000_000) + n, agencyId, type: 'COI', title: `${TAG} ${title}`, podId: pod.id, createdById: admin.id, restrictedToUserIds: [], insuredId: agencyId === A.id ? acme.id : null, ...data } });
    };
    const task = await mkTask('open', { status: 'IN_PROGRESS', assigneeId: va.id });
    const bTask = await mkTask('b', {}, B.id);

    const scope = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sAdmin, sCsr, sAm, sOps, sVa, sVa2] = await Promise.all([admin, csr, am, ops, va, va2].map(scope));
    const store = memoryStore();
    const C = { ip: '10.0.0.9', userAgent: 'verify-retention' };
    const add = (s: typeof sVa, taskId: string, fileName: string, extra: object = {}) =>
      addTaskDocument(prisma, s, taskId, { fileName, bytes: PDF, sensitivity: 'POLICY', ...extra }, C, store);
    const detail = async (s: typeof sVa, taskId = task.id) => (await getTaskDetail(prisma, s, taskId)) as Json;
    const doc = (id: string) => prisma.taskDocument.findUniqueOrThrow({ where: { id } });
    const audits = (action: string, entityId: string) => prisma.deskAuditLog.findMany({ where: { action, entityId } });
    const [tOps, tAm, tCsr] = await Promise.all([ops, am, csr].map((u) => createSession(u.id)));

    console.log('Settings');
    const setup0 = await getRetentionSetup(prisma, sOps);
    ok('read by Desk operations: the defaults, never saved', setup0.version === null && setup0.importDraftDays === 30 && setup0.removedDocumentDays === 30);
    ok('…with what is waiting and the last run', typeof setup0.waiting.draftImports === 'number' && typeof setup0.waiting.removedDocuments === 'number' && 'lastRun' in setup0);
    ok('an Account Manager can\'t read them: 403', (await refusal(() => getRetentionSetup(prisma, sAm)))?.status === 403);
    ok('…nor a VA, nor an agency admin', (await refusal(() => getRetentionSetup(prisma, sVa)))?.status === 403 && !!(await refusal(() => getRetentionSetup(prisma, sAdmin))));
    ok('nor change them', (await refusal(() => saveRetention(prisma, sAm, { importDraftDays: 10, removedDocumentDays: 10 })))?.status === 403 && !(await prisma.deskRetention.findUnique({ where: { id: RETENTION_ID } })));
    for (const [label, input] of [
      ['6 days: too short', { importDraftDays: 6, removedDocumentDays: 30 }],
      ['366 days: too long', { importDraftDays: 30, removedDocumentDays: 366 }],
      ['a fraction', { importDraftDays: 7.5, removedDocumentDays: 30 }],
      ['text', { importDraftDays: '30', removedDocumentDays: 30 }],
      ['missing', { importDraftDays: 30 }],
    ] as [string, Record<string, unknown>][]) {
      ok(`refused, ${label}: 400`, (await refusal(() => saveRetention(prisma, sOps, input)))?.status === 400);
    }
    ok('nothing saved by the refusals', !(await prisma.deskRetention.findUnique({ where: { id: RETENTION_ID } })));
    ok('the edges are allowed (7 and 365)', await saveRetention(prisma, sOps, { importDraftDays: 7, removedDocumentDays: 365 }, C));
    const first = await prisma.deskRetention.findUniqueOrThrow({ where: { id: RETENTION_ID } });
    ok('saved, with who saved it', first.importDraftDays === 7 && first.removedDocumentDays === 365 && first.updatedById === ops.id);
    const firstAudit = await prisma.deskAuditLog.findFirst({ where: { action: 'retention.changed', actorId: ops.id }, orderBy: { createdAt: 'desc' } });
    ok('logged, from the defaults to the new values, with the caller', JSON.stringify((firstAudit?.metadata as Json)?.from) === JSON.stringify({ importDraftDays: 30, removedDocumentDays: 30, taskHistoryYears: 7, auditLogYears: 7, importHistoryYears: 7 })
      && JSON.stringify((firstAudit?.metadata as Json)?.to) === JSON.stringify({ importDraftDays: 7, removedDocumentDays: 365, taskHistoryYears: 7, auditLogYears: 7, importHistoryYears: 7 }) && firstAudit?.ipAddress === C.ip);
    const v1 = (await getRetentionSetup(prisma, sOps)).version!;
    ok('the same values again: no change, nothing logged', !(await saveRetention(prisma, sOps, { version: v1, importDraftDays: 7, removedDocumentDays: 365 }))
      && await prisma.deskAuditLog.count({ where: { action: 'retention.changed', actorId: ops.id } }) === 1);
    ok('changed', await saveRetention(prisma, sOps, { version: v1, importDraftDays: 30, removedDocumentDays: 30 }, C));
    ok('a save from a stale form: 409, nothing changed', (await refusal(() => saveRetention(prisma, sOps, { version: v1, importDraftDays: 50, removedDocumentDays: 50 })))?.status === 409
      && (await loadRetention(prisma)).importDraftDays === 30);
    const getRes = await retentionGet(req('/api/desk/admin/retention', tOps));
    ok('the route: read', getRes.status === 200 && (await getRes.json() as Json).importDraftDays === 30);
    const v2 = (await getRetentionSetup(prisma, sOps)).version;
    const putRes = await retentionPut(req('/api/desk/admin/retention', tOps, { method: 'PUT', body: { version: v2, importDraftDays: 30, removedDocumentDays: 30 } }));
    ok('the route: save, answers with the new setup', putRes.status === 200 && (await putRes.json() as Json).changed === false);
    ok('the route: an Account Manager is refused', (await retentionGet(req('/api/desk/admin/retention', tAm))).status === 403
      && (await retentionPut(req('/api/desk/admin/retention', tAm, { method: 'PUT', body: { importDraftDays: 9, removedDocumentDays: 9 } }))).status === 403);
    ok('the route: a body that isn\'t an object: 400', (await retentionPut(req('/api/desk/admin/retention', tOps, { method: 'PUT', body: [1] }))).status === 400);

    console.log('Removing keeps the file, for a while');
    const vaDoc = await add(sVa, task.id, 'binder.pdf');
    const vaKey = (await doc(vaDoc.id)).storageKey;
    const removed = await removeTaskDocument(prisma, sVa, vaDoc.id, C, store);
    ok('removed, and told until when it can be restored', removed.removed && Math.abs(removed.restorableUntil.getTime() - (Date.now() + 30 * DAY)) < 60_000);
    const vaRow = await doc(vaDoc.id);
    ok('marked removed, file kept', !!vaRow.deletedAt && vaRow.deletedById === va.id && vaRow.fileKept === true && store.files.has(vaKey) && !store.calls.includes(`remove ${vaKey}`));
    const vaView = await detail(sVa);
    ok('gone from the list', !vaView.documents.some((d: Json) => d.id === vaDoc.id));
    const mineRemoved = vaView.removedDocuments.find((d: Json) => d.id === vaDoc.id);
    ok('the remover sees it under recently removed, as removed by "You"', !!mineRemoved && mineRemoved.removedBy === 'You' && mineRemoved.fileName === 'binder.pdf');
    ok('…with the day it can be restored until', new Date(mineRemoved.restorableUntil).getTime() === vaRow.deletedAt!.getTime() + 30 * DAY);
    const amRemoved = (await detail(sAm)).removedDocuments.find((d: Json) => d.id === vaDoc.id);
    ok('the Account Manager sees it too, by the remover\'s name', !!amRemoved && amRemoved.removedBy.includes(`${TAG}va`));
    ok('another VA in the pod doesn\'t', !(await detail(sVa2)).removedDocuments.some((d: Json) => d.id === vaDoc.id));
    ok('nor the agency (an internal file)', !(await detail(sAdmin)).removedDocuments.some((d: Json) => d.id === vaDoc.id));
    ok('the request view logs which removed files were listed', !!(await prisma.deskAuditLog.findFirst({ where: { action: 'task.viewed', actorId: am.id, entityId: task.id }, orderBy: { createdAt: 'desc' } }).then((a) => ((a?.metadata as Json)?.removedDocumentIds ?? []).includes(vaDoc.id))));

    console.log('Restoring');
    const denied0 = await prisma.deskAuditLog.count({ where: { action: 'access.denied', actorId: va2.id } });
    ok('another VA can\'t restore it: 404, as if it weren\'t there', (await refusal(() => restoreTaskDocument(prisma, sVa2, vaDoc.id, C)))?.status === 404);
    ok('…and the attempt is logged', await prisma.deskAuditLog.count({ where: { action: 'access.denied', actorId: va2.id } }) === denied0 + 1);
    ok('nor the agency: 404', (await refusal(() => restoreTaskDocument(prisma, sAdmin, vaDoc.id, C)))?.status === 404);
    ok('a made-up id: 404', (await refusal(() => restoreTaskDocument(prisma, sVa, 'nonsense', C)))?.status === 404);
    const before = (await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).lastActivityAt;
    ok('the remover restores it', (await restoreTaskDocument(prisma, sVa, vaDoc.id, C)).restored);
    const back = await doc(vaDoc.id);
    ok('back as it was, with who restored it', !back.deletedAt && !back.deletedById && back.fileKept === null && back.restoredById === va.id && !!back.restoredAt && back.visibility === 'INTERNAL' && back.sensitivity === 'POLICY');
    ok('in the list again, and out of recently removed', (await detail(sVa)).documents.some((d: Json) => d.id === vaDoc.id) && !(await detail(sVa)).removedDocuments.some((d: Json) => d.id === vaDoc.id));
    const ev = await prisma.taskEvent.findFirst({ where: { taskId: task.id, kind: 'DOCUMENT_RESTORED' } });
    ok('in the history, as visible as the file', ev?.visibility === 'INTERNAL' && ev.body === 'binder.pdf' && ev.actorId === va.id);
    const ra = await audits('document.restored', vaDoc.id);
    ok('logged, with when and by whom it was removed', ra.length === 1 && (ra[0].metadata as Json).removedBy === va.id && !!(ra[0].metadata as Json).removedAt && ra[0].ipAddress === C.ip);
    ok('the request shows activity', (await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).lastActivityAt > before);
    ok('restoring it again: 404', (await refusal(() => restoreTaskDocument(prisma, sVa, vaDoc.id, C)))?.status === 404);
    const staffLabel = read('lib/desk/task-workspace.ts').includes("case 'DOCUMENT_RESTORED': return 'Document restored';");
    ok('the history says "Document restored", for staff and agencies', staffLabel && read('lib/desk/tracker-view.ts').includes("case 'DOCUMENT_RESTORED': return 'Document restored';"));

    // The agency, through the route.
    const csrDoc = await add(sCsr, task.id, 'loss runs.pdf');
    await removeTaskDocument(prisma, sCsr, csrDoc.id, C, store);
    const agencyList = (await detail(sCsr)).removedDocuments;
    ok('an agency user sees the file they removed', agencyList.length === 1 && agencyList[0].id === csrDoc.id && agencyList[0].removedBy === 'You');
    ok('their agency admin doesn\'t (not theirs to restore)', !(await detail(sAdmin)).removedDocuments.some((d: Json) => d.id === csrDoc.id));
    const viaRoute = await restoreRoute(req(`/api/desk/documents/${csrDoc.id}/restore`, tCsr, { method: 'POST' }), ctx(csrDoc.id));
    ok('restored through the route', viaRoute.status === 200 && !(await doc(csrDoc.id)).deletedAt);
    ok('the route: someone else\'s answers 404', (await restoreRoute(req(`/api/desk/documents/${vaDoc.id}/restore`, tCsr, { method: 'POST' }), ctx(vaDoc.id))).status === 404);

    // A closed request: managers only.
    const adminDoc = await add(sAdmin, task.id, 'schedule.pdf');
    await removeTaskDocument(prisma, sAdmin, adminDoc.id, C, store);
    await prisma.task.update({ where: { id: task.id }, data: { status: 'COMPLETED', completedAt: new Date() } });
    ok('once the request closes, the remover no longer sees it', !(await detail(sAdmin)).removedDocuments.some((d: Json) => d.id === adminDoc.id));
    const closedRefusal = await refusal(() => restoreTaskDocument(prisma, sAdmin, adminDoc.id, C));
    ok('…and can\'t restore it: 403, sent to their Account Manager', closedRefusal?.status === 403 && closedRefusal.code === 'TASK_CLOSED' && closedRefusal.message.includes('Account Manager'));
    ok('the Account Manager still sees it', (await detail(sAm)).removedDocuments.some((d: Json) => d.id === adminDoc.id));
    ok('and restores it', (await restoreTaskDocument(prisma, sAm, adminDoc.id, C)).restored);
    await prisma.task.update({ where: { id: task.id }, data: { status: 'IN_PROGRESS', completedAt: null } });

    // Past the period.
    const oldDoc = await add(sVa, task.id, 'old.pdf');
    await removeTaskDocument(prisma, sVa, oldDoc.id, C, store);
    await prisma.taskDocument.update({ where: { id: oldDoc.id }, data: { deletedAt: new Date(Date.now() - 31 * DAY) } });
    ok('removed 31 days ago: no longer listed', !(await detail(sAm)).removedDocuments.some((d: Json) => d.id === oldDoc.id));
    const late = await refusal(() => restoreTaskDocument(prisma, sAm, oldDoc.id, C));
    ok('…and can\'t be restored, even by a manager, though the run hasn\'t purged it yet', late?.status === 409 && late.code === 'PAST_RETENTION' && (await doc(oldDoc.id)).fileKept === true);
    await saveRetention(prisma, sOps, { importDraftDays: 30, removedDocumentDays: 45 }, C);
    ok('a longer period brings it back within reach', (await detail(sAm)).removedDocuments.some((d: Json) => d.id === oldDoc.id));
    await saveRetention(prisma, sOps, { importDraftDays: 30, removedDocumentDays: 30 }, C);

    // Removed before Module 65: the file is already gone.
    const legacy = await prisma.taskDocument.create({ data: { taskId: task.id, agencyId: A.id, storageKey: `${TAG}/legacy`, fileName: 'legacy.pdf', fileSize: 10, contentType: 'application/pdf', sensitivity: 'POLICY', uploadedById: va.id, deletedAt: new Date(), deletedById: va.id } });
    ok('a file removed before Module 65 is never offered (its copy was deleted then)', !(await detail(sAm)).removedDocuments.some((d: Json) => d.id === legacy.id)
      && (await refusal(() => restoreTaskDocument(prisma, sAm, legacy.id, C)))?.status === 404);

    // Another agency's file.
    const bDoc = await prisma.taskDocument.create({ data: { taskId: bTask.id, agencyId: B.id, storageKey: `${TAG}/b`, fileName: 'b.pdf', fileSize: 10, contentType: 'application/pdf', sensitivity: 'POLICY', visibility: 'AGENCY', uploadedById: admin.id, deletedAt: new Date(), deletedById: admin.id, fileKept: true } });
    ok('an agency the Account Manager doesn\'t cover: 404', (await refusal(() => restoreTaskDocument(prisma, sAm, bDoc.id, C)))?.status === 404);
    ok('the Operations Manager reaches it', (await restoreTaskDocument(prisma, sOps, bDoc.id, C)).restored);

    // The request's file limit.
    const live = await prisma.taskDocument.count({ where: { taskId: task.id, OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }] } });
    const fill = await add(sVa, task.id, 'fill.pdf');
    await removeTaskDocument(prisma, sVa, fill.id, C, store);
    await prisma.taskDocument.createMany({ data: Array.from({ length: MAX_DOCUMENTS_PER_TASK - live }, (_, i) => ({ taskId: task.id, agencyId: A.id, storageKey: `${TAG}/f${i}`, fileName: `f${i}.pdf`, fileSize: 1, contentType: 'application/pdf', sensitivity: 'POLICY' as const, uploadedById: va.id })) });
    const full = await refusal(() => restoreTaskDocument(prisma, sVa, fill.id, C));
    ok(`a request already holding ${MAX_DOCUMENTS_PER_TASK} files: 409, and it stays removed`, full?.status === 409 && full.code === 'TOO_MANY_DOCUMENTS' && !!(await doc(fill.id)).deletedAt);
    await prisma.taskDocument.deleteMany({ where: { taskId: task.id, storageKey: { startsWith: `${TAG}/f` } } });

    console.log('The scheduled run: removed documents');
    const run = (opts: { now?: Date; store?: DocumentStore } = {}) => runRetentionJob(prisma, { agencyIds: [A.id, B.id], jobId: JOB, store, ...opts });
    const mkRemoved = async (name: string, daysAgo: number, agencyId = A.id, taskId = task.id, extra: object = {}) => {
      const key = `${TAG}/${name}`;
      store.files.set(key, PDF);
      return prisma.taskDocument.create({ data: { taskId, agencyId, storageKey: key, fileName: name, fileSize: 1, contentType: 'application/pdf', sensitivity: 'POLICY', uploadedById: va.id, deletedAt: new Date(Date.now() - daysAgo * DAY), deletedById: va.id, fileKept: true, ...extra } });
    };
    await prisma.taskDocument.deleteMany({ where: { id: { in: [oldDoc.id, fill.id] } } });
    const d31 = await mkRemoved('d31', 31), d29 = await mkRemoved('d29', 29), dLegacy = await mkRemoved('dlegacy', 90, A.id, task.id, { fileKept: undefined });
    await prisma.taskDocument.update({ where: { id: dLegacy.id }, data: { fileKept: { unset: true } } });
    const outside = await prisma.agency.create({ data: { name: `${TAG} Outside`, deskEnabled: true } }); cleanup.agencyIds.push(outside.id);
    const oTask = await mkTask('outside', {}, outside.id);
    const dOutside = await mkRemoved('doutside', 60, outside.id, oTask.id);
    const r1 = await run();
    ok('purged: the file removed 31 days ago', r1.documentsPurged === 1 && r1.failed === 0, r1);
    const p31 = await doc(d31.id);
    ok('its file deleted, its record kept and marked purged', !store.files.has(d31.storageKey) && p31.fileKept === false && !!p31.purgedAt && !!p31.deletedAt);
    const pa = await audits('document.purged', d31.id);
    ok('logged as done by the Desk itself, with the period', pa.length === 1 && pa[0].actorId === null && (pa[0].metadata as Json).days === 30 && pa[0].agencyId === A.id);
    ok('kept: the file removed 29 days ago', store.files.has(d29.storageKey) && (await doc(d29.id)).fileKept === true);
    ok('untouched: a file removed before Module 65', !store.calls.includes(`remove ${dLegacy.storageKey}`));
    ok('untouched: an agency outside the run', store.files.has(dOutside.storageKey) && (await doc(dOutside.id)).fileKept === true);
    ok('a purged file can\'t be restored', (await refusal(() => restoreTaskDocument(prisma, sOps, d31.id, C)))?.status === 404);
    const rec = await prisma.deskJobRun.findUnique({ where: { id: JOB } });
    ok('the run is recorded, counts only', !!rec && (rec.result as Json).documentsPurged === 1 && (rec.result as Json).importsExpired === 0 && rec.error === null);
    ok('a second run finds nothing more', (await run()).documentsPurged === 0);

    const d40 = await mkRemoved('d40', 40);
    store.failRemove = true;
    const r2 = await run();
    ok('storage failing: counted as failed, and the file stays restorable-in-principle for the next run', r2.failed === 1 && r2.documentsPurged === 0 && (await doc(d40.id)).fileKept === true && !(await doc(d40.id)).purgedAt);
    ok('…with the error recorded', !!(await prisma.deskJobRun.findUnique({ where: { id: JOB } }))?.error);
    store.failRemove = false;
    ok('the next run finishes it', (await run()).documentsPurged === 1 && (await doc(d40.id)).fileKept === false);

    const d50 = await mkRemoved('d50', 50);
    store.on = false;
    const r3 = await run();
    ok('storage not set up: nothing claimed, the files wait', r3.skipped >= 1 && r3.documentsPurged === 0 && (await doc(d50.id)).fileKept === true);
    store.on = true;

    await saveRetention(prisma, sOps, { importDraftDays: 30, removedDocumentDays: 60 }, C);
    ok('a longer period: a file removed 50 days ago is kept', (await run()).documentsPurged === 0 && (await doc(d50.id)).fileKept === true);
    await saveRetention(prisma, sOps, { importDraftDays: 30, removedDocumentDays: 7 }, C);
    ok('a shorter one: the 29-day-old file goes at the next run', (await run()).documentsPurged === 2 && (await doc(d29.id)).fileKept === false);
    await saveRetention(prisma, sOps, { importDraftDays: 30, removedDocumentDays: 30 }, C);

    console.log('The scheduled run: unfinished imports');
    const mkBatch = async (status: 'STAGED' | 'FAILED' | 'COMMITTED' | 'COMMITTING' | 'UNDONE', daysAgo: number, agencyId = A.id) => {
      const b = await prisma.importBatch.create({ data: { agencyId, uploadedById: admin.id, fileName: `${TAG}-${status}-${daysAgo}.csv`, status, rowCount: 2 } });
      await prisma.importRow.createMany({ data: [1, 2].map((rowNumber) => ({ batchId: b.id, agencyId, rowNumber, data: ['Acme', 'GL-1'] })) });
      const at = new Date(Date.now() - daysAgo * DAY);
      await prisma.$runCommandRaw({ update: 'ImportBatch', updates: [{ q: { _id: { $oid: b.id } }, u: { $set: { updatedAt: { $date: at.toISOString() } } } }] });
      return { ...b, updatedAt: at };
    };
    const staleStaged = await mkBatch('STAGED', 31), staleFailed = await mkBatch('FAILED', 45), fresh = await mkBatch('STAGED', 29);
    const committed = await mkBatch('COMMITTED', 200), committing = await mkBatch('COMMITTING', 200), undone = await mkBatch('UNDONE', 200);
    const elsewhere = await mkBatch('STAGED', 100, outside.id);

    const list = await listImports(prisma, sAdmin);
    const listed = (id: string) => list.imports.find((i) => i.id === id);
    ok('the Import page shows when an unfinished import will be removed', listed(fresh.id)?.expiresAt === draftExpiresAt(fresh.updatedAt, DEFAULT_RETENTION).toISOString() && list.draftDays === 30);
    ok('…and nothing for a finished one', listed(committed.id)?.expiresAt === null && listed(undone.id)?.expiresAt === null);

    const r4 = await run();
    ok('two expired imports removed', r4.importsExpired === 2 && r4.failed === 0, r4);
    ok('the stale draft and the stale failed one are gone, rows and all', !(await prisma.importBatch.findUnique({ where: { id: staleStaged.id } })) && !(await prisma.importBatch.findUnique({ where: { id: staleFailed.id } }))
      && await prisma.importRow.count({ where: { batchId: { in: [staleStaged.id, staleFailed.id] } } }) === 0);
    const ea = await audits('import.expired', staleStaged.id);
    ok('logged by the Desk itself, with counts and dates only', ea.length === 1 && ea[0].actorId === null && (ea[0].metadata as Json).rowCount === 2 && (ea[0].metadata as Json).days === 30 && ea[0].agencyId === A.id
      && !JSON.stringify(ea[0].metadata).includes('Acme'));
    ok('kept: a draft changed 29 days ago, with its rows', !!(await prisma.importBatch.findUnique({ where: { id: fresh.id } })) && await prisma.importRow.count({ where: { batchId: fresh.id } }) === 2);
    ok('kept: committed, part-committed and undone imports (the history)', (await prisma.importBatch.count({ where: { id: { in: [committed.id, committing.id, undone.id] } } })) === 3);
    ok('kept: an agency outside the run', !!(await prisma.importBatch.findUnique({ where: { id: elsewhere.id } })));

    await saveRetention(prisma, sOps, { importDraftDays: 7, removedDocumentDays: 30 }, C);
    ok('a shorter period: the 29-day-old draft goes at the next run', (await run()).importsExpired === 1 && !(await prisma.importBatch.findUnique({ where: { id: fresh.id } })));
    await saveRetention(prisma, sOps, { importDraftDays: 30, removedDocumentDays: 30 }, C);

    console.log('The wiring');
    const timer = read('instrumentation.ts');
    ok('the in-app timer runs it, in its own try, after the renewals', /runRenewalJob\(prisma\)[\s\S]*\}\s*try \{[\s\S]*runRetentionJob\(prisma\)/.test(timer) && timer.includes("import('./lib/desk/retention')") && /runRetentionJob[\s\S]*finally \{\s*running = false;/.test(timer));
    ok('the scheduler\'s route runs it', read('app/api/desk/cron/alerts/route.ts').includes('const retention = await runRetentionJob(prisma);'));
    ok('and the one-off script, failing on its failures', read('script/desk-alert-check.ts').includes('await runRetentionJob(prisma)') && read('script/desk-alert-check.ts').includes('r.retention.failed'));
    ok('removing no longer deletes the file at once', !/removeTaskDocument[\s\S]*?store\.remove\(doc\.storageKey\)[\s\S]*?\/\/ ── Restoring/.test(read('lib/desk/task-documents.ts')));
    const nav = navItemFor('/super-admin/desk/retention');
    ok('a Retention page in Desk setup, for Desk operations', nav?.permissions?.includes('settings.operations') === true && nav.module === 65);
    ok('…shown to an Operations Manager, not to an Account Manager', itemAllowed('/super-admin/desk/retention', 'DESK_ADMIN') && !itemAllowed('/super-admin/desk/retention', 'ACCOUNT_MANAGER'));
    ok('the page exists and checks access', existsSync('app/(main)/super-admin/desk/retention/page.tsx') && read('app/(main)/super-admin/desk/retention/page.tsx').includes("deskPageAccess('ADMIN', '/super-admin/desk/retention')"));
    const editor = read('app/components/desk/admin/RetentionEditor.tsx');
    ok('the screen warns that a shorter period applies to what is waiting', editor.includes('data-testid="desk-retention-shorter"') && editor.includes('anything older than the new period is deleted at the next scheduled run'));
    ok('both request screens offer recently removed files', read('app/components/desk/workspace/TaskWorkspace.tsx').includes('<RemovedDocuments') && read('app/components/desk/tracker/AgencyRequest.tsx').includes('<RemovedDocuments'));
    ok('the Import page shows the date', read('app/components/desk/imports/ImportCenter.tsx').includes('desk-import-expires-'));
  } catch (err) {
    console.error(err);
    fail++;
  } finally {
    try {
      await wipe();
      await prisma.deskRetention.deleteMany({ where: { id: RETENTION_ID } });
      if (savedRow) await prisma.deskRetention.create({ data: savedRow });
      const after = await prisma.deskRetention.findUnique({ where: { id: RETENTION_ID } });
      ok('the Desk\'s retention settings are as they were', JSON.stringify(after && { ...after, updatedAt: null }) === JSON.stringify(savedRow && { ...savedRow, updatedAt: null }));
      const left = await prisma.user.count({ where: { email: { startsWith: TAG } } }) + await prisma.agency.count({ where: { name: { startsWith: TAG } } }) + await prisma.pod.count({ where: { code: { startsWith: TAG } } });
      ok('nothing left behind', left === 0);
    } catch (err) {
      console.error('cleanup failed', err);
      fail++;
    }
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();
