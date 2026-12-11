/**
 * The Desk, Module 66: long-term retention, agency exceptions and legal holds.
 *
 * Closed requests, the audit log and import history are deleted after a number
 * of years (7 by default); an agency can have its own periods; a legal hold on
 * an agency or a request stops every deletion for it. Covers the settings, the
 * exceptions and holds (who, validation, audit, concurrent saves), how the
 * short periods follow them, the scheduled run (what goes, what stays, and
 * with what), the routes and the screens.
 * Temporary agencies, users and records only; the Desk's retention row is put
 * back as it was.
 * Run with:  npx tsx script/verify-desk-long-retention.ts
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { NextRequest } from 'next/server';
import type { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createSession } from '../lib/auth';
import { DeskAccessError, resolveDeskScope } from '../lib/desk/access';
import { AUDIT_ACTIONS } from '../lib/desk/audit';
import { listImports } from '../lib/desk/imports';
import {
  DEFAULT_RETENTION, RETENTION_ID, RETENTION_YEAR_LIMITS, agencyOnHold, loadRetention, mergeRetention, runRetentionJob, saveRetention, taskOnHold, yearsBefore,
} from '../lib/desk/retention';
import {
  getRetentionAdmin, getRetentionPage, liftLegalHold, placeLegalHold, removeAgencyRetention, saveAgencyRetention,
} from '../lib/desk/retention-admin';
import { getTaskDetail } from '../lib/desk/task-api';
import { addTaskDocument, removeTaskDocument, restoreTaskDocument, type DocumentStore } from '../lib/desk/task-documents';
import { GET as pageGet, PUT as pagePut } from '../app/api/desk/admin/retention/route';
import { PUT as agencyPut, DELETE as agencyDelete } from '../app/api/desk/admin/retention/agencies/[agencyId]/route';
import { POST as holdPost } from '../app/api/desk/admin/retention/holds/route';
import { DELETE as holdDelete } from '../app/api/desk/admin/retention/holds/[id]/route';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail?: unknown) => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== undefined ? `  → ${JSON.stringify(detail)}` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};

const TAG = `m66test${Date.now()}`;
const JOB = `${TAG}-job`;
const DAY = 86_400_000;
const STARTED = new Date();
const cleanup = { agencyIds: [] as string[], userIds: [] as string[], podIds: [] as string[] };
const read = (p: string) => readFileSync(p, 'utf8');
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  await prisma.deskLegalHold.deleteMany({ where: { agencyId } });
  await prisma.deskAgencyRetention.deleteMany({ where: { agencyId } });
  await prisma.deskInboxItem.deleteMany({ where: { OR: [{ agencyId }, { recipientId: { in: cleanup.userIds } }] } });
  await prisma.deskNotification.deleteMany({ where: { OR: [{ agencyId }, { recipientId: { in: cleanup.userIds } }] } });
  await prisma.classificationFlag.deleteMany({ where: { agencyId } });
  await prisma.deskChargeStep.deleteMany({ where: { agencyId } });
  await prisma.deskCreditEntry.deleteMany({ where: { agencyId } });
  await prisma.deskAutoTaskClaim.deleteMany({ where: { agencyId } });
  await prisma.taskDocument.deleteMany({ where: { agencyId } });
  await prisma.taskEvent.deleteMany({ where: { agencyId } });
  await prisma.task.deleteMany({ where: { agencyId, parentTaskId: { not: null } } });
  await prisma.task.deleteMany({ where: { agencyId } });
  await prisma.importRow.deleteMany({ where: { agencyId } });
  await prisma.importBatch.deleteMany({ where: { agencyId } });
  await prisma.insuredAccount.deleteMany({ where: { agencyId } });
  await prisma.agencyPodAccess.deleteMany({ where: { agencyId } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.podMember.deleteMany({ where: { podId: { in: cleanup.podIds } } });
  await prisma.pod.deleteMany({ where: { id: { in: cleanup.podIds } } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: { in: cleanup.userIds } }] } });
  // The run's own summaries for a limited run carry no agency.
  await prisma.deskAuditLog.deleteMany({ where: { action: { in: ['audit.purged', 'notification.purged'] }, agencyId: null, createdAt: { gte: STARTED } } });
  await prisma.session.deleteMany({ where: { userId: { in: cleanup.userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
  await prisma.deskJobRun.deleteMany({ where: { id: { startsWith: TAG } } });
}

const PDF = new Uint8Array([...Buffer.from('%PDF-1.7\n', 'latin1'), ...Buffer.from('x'.repeat(200))]);
function memoryStore() {
  const files = new Map<string, Uint8Array>();
  const store: DocumentStore & { files: typeof files; removed: string[]; failRemove?: boolean; on: boolean } = {
    files, removed: [], on: true,
    configured: () => store.on,
    put: async (key, b) => { files.set(key, b); },
    link: async (key) => `https://files.example.test/${encodeURIComponent(key)}`,
    remove: async (key) => { if (store.failRemove) throw new Error('store down'); store.removed.push(key); files.delete(key); },
  };
  return store;
}
const refusal = async (fn: () => Promise<unknown>) => {
  try { await fn(); return null; } catch (err) { return err instanceof DeskAccessError ? { status: err.status, message: err.message } : { status: -1, message: String(err) }; }
};
const req = (url: string, token: string, init: { method?: string; body?: unknown } = {}) =>
  new NextRequest(`http://local.test${url}`, {
    method: init.method ?? 'GET', headers: { cookie: `session_token=${token}`, 'content-type': 'application/json' },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

(async () => {
  const savedRow = await prisma.deskRetention.findUnique({ where: { id: RETENTION_ID } });
  try {
    await prisma.deskRetention.deleteMany({ where: { id: RETENTION_ID } });

    console.log('The rules');
    ok('defaults: 7 years for closed requests, the audit log and import history', DEFAULT_RETENTION.taskHistoryYears === 7 && DEFAULT_RETENTION.auditLogYears === 7 && DEFAULT_RETENTION.importHistoryYears === 7);
    ok('…and still 30 days for the short periods', DEFAULT_RETENTION.importDraftDays === 30 && DEFAULT_RETENTION.removedDocumentDays === 30);
    ok('limits: 1 to 25 years', RETENTION_YEAR_LIMITS.min === 1 && RETENTION_YEAR_LIMITS.max === 25);
    ok('years before: same date and time', yearsBefore(new Date('2033-12-11T10:00:00Z'), 7).toISOString() === '2026-12-11T10:00:00.000Z');
    ok('…a 29 February falls on 1 March', yearsBefore(new Date('2032-02-29T00:00:00Z'), 1).toISOString() === '2031-03-01T00:00:00.000Z');
    const merged = mergeRetention({ ...DEFAULT_RETENTION }, { auditLogYears: 3, importDraftDays: null });
    ok('an agency\'s own field replaces the Desk\'s; an empty one follows it', merged.auditLogYears === 3 && merged.importDraftDays === 30 && merged.taskHistoryYears === 7);
    ok('the new actions are known audit actions', ['retention.exception_set', 'retention.exception_removed', 'legal_hold.placed', 'legal_hold.lifted', 'task.purged', 'import.purged', 'audit.purged', 'notification.purged']
      .every((a) => (AUDIT_ACTIONS as readonly string[]).includes(a)));

    // ── The world ──
    const mkAgency = async (n: string) => { const a = await prisma.agency.create({ data: { name: `${TAG} ${n}`, deskEnabled: true } }); cleanup.agencyIds.push(a.id); return a; };
    const mkUser = async (n: string, role: UserRole, agencyId: string | null = null) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, role, agencyId, firstName: `${TAG}${n}`, lastName: 'Person', mustChangePassword: false } });
      cleanup.userIds.push(u.id); return u;
    };
    const A = await mkAgency('A'), D = await mkAgency('D'), E = await mkAgency('E'), G = await mkAgency('G'), outside = await mkAgency('outside');
    const admin = await mkUser('admin', 'ADMIN', A.id);
    const am = await mkUser('am', 'ACCOUNT_MANAGER');
    const ops = await mkUser('ops', 'DESK_ADMIN');
    const va = await mkUser('va', 'DESK_VA');
    const pod = await prisma.pod.create({ data: { code: TAG, name: `${TAG} Pod` } }); cleanup.podIds.push(pod.id);
    await prisma.podMember.create({ data: { podId: pod.id, userId: va.id } });
    for (const ag of [A, D, E, G, outside]) {
      await prisma.agencyPodAccess.create({ data: { agencyId: ag.id, podId: pod.id } });
      await prisma.agencyDeskAssignment.create({ data: { agencyId: ag.id, primaryAmId: am.id } });
    }
    const scope = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sAdmin, sAm, sOps, sVa] = await Promise.all([admin, am, ops, va].map(scope));
    const C = { ip: '10.0.0.66', userAgent: 'verify-long-retention' };
    const store = memoryStore();
    let n = 0;
    const yearsAgo = (y: number, extraDays = 0) => new Date(yearsBefore(new Date(), y).getTime() - extraDays * DAY);
    const mkTask = (title: string, agencyId: string, data: object = {}) => {
      n += 1;
      return prisma.task.create({ data: { reference: 940_000_000 + (Date.now() % 50_000_000) + n, agencyId, type: 'COI', title: `${TAG} ${title}`, podId: pod.id, createdById: admin.id, restrictedToUserIds: [], parentTaskId: null, ...data } });
    };
    const closedAt = (y: number, extraDays = 1) => { const at = yearsAgo(y, extraDays); return { status: 'COMPLETED' as const, completedAt: at, lastActivityAt: at }; };

    console.log('Settings in years');
    ok('read with the defaults', (await getRetentionPage(prisma, sOps)).taskHistoryYears === 7);
    for (const [label, input] of [
      ['0 years: too short', { taskHistoryYears: 0 }], ['26 years: too long', { auditLogYears: 26 }],
      ['a fraction', { importHistoryYears: 1.5 }], ['text', { taskHistoryYears: '7' }],
    ] as const) {
      ok(`refused: ${label}`, (await refusal(() => saveRetention(prisma, sOps, { importDraftDays: 30, removedDocumentDays: 30, ...input })))?.status === 400);
    }
    ok('nothing saved by the refusals', !(await prisma.deskRetention.findUnique({ where: { id: RETENTION_ID } })));
    ok('an Account Manager can\'t change them', (await refusal(() => saveRetention(prisma, sAm, { importDraftDays: 30, removedDocumentDays: 30, taskHistoryYears: 3 })))?.status === 403);
    ok('the edges are allowed (1 and 25)', await saveRetention(prisma, sOps, { importDraftDays: 30, removedDocumentDays: 30, taskHistoryYears: 1, auditLogYears: 25, importHistoryYears: 7 }, C));
    const yAudit = await prisma.deskAuditLog.findFirst({ where: { action: 'retention.changed', actorId: ops.id }, orderBy: { createdAt: 'desc' } });
    ok('logged from and to, years included', (yAudit?.metadata as Json)?.from?.taskHistoryYears === 7 && (yAudit?.metadata as Json)?.to?.taskHistoryYears === 1 && (yAudit?.metadata as Json)?.to?.auditLogYears === 25);
    ok('a save without the years keeps them', await saveRetention(prisma, sOps, { importDraftDays: 20, removedDocumentDays: 30 }, C)
      && (await loadRetention(prisma)).taskHistoryYears === 1 && (await loadRetention(prisma)).auditLogYears === 25 && (await loadRetention(prisma)).importDraftDays === 20);
    await saveRetention(prisma, sOps, { importDraftDays: 30, removedDocumentDays: 30, taskHistoryYears: 7, auditLogYears: 7, importHistoryYears: 7 }, C);

    console.log('Agency exceptions');
    ok('an Account Manager can\'t set one: 403', (await refusal(() => saveAgencyRetention(prisma, sAm, D.id, { auditLogYears: 3 })))?.status === 403);
    ok('…nor a VA, nor an agency admin', (await refusal(() => saveAgencyRetention(prisma, sVa, D.id, { auditLogYears: 3 })))?.status === 403 && !!(await refusal(() => saveAgencyRetention(prisma, sAdmin, A.id, { auditLogYears: 3 }))));
    ok('an unknown agency: 404', (await refusal(() => saveAgencyRetention(prisma, sOps, '0123456789abcdef01234567', { auditLogYears: 3 })))?.status === 404
      && (await refusal(() => saveAgencyRetention(prisma, sOps, 'nope', { auditLogYears: 3 })))?.status === 404);
    const badOwn = await refusal(() => saveAgencyRetention(prisma, sOps, D.id, { auditLogYears: 30 }));
    ok('a period out of range: 400, naming the agency', badOwn?.status === 400 && badOwn.message.includes(D.name));
    ok('…days below 7 too', (await refusal(() => saveAgencyRetention(prisma, sOps, D.id, { importDraftDays: 3 })))?.status === 400);
    ok('a note too long: 400', (await refusal(() => saveAgencyRetention(prisma, sOps, D.id, { auditLogYears: 3, note: 'x'.repeat(301) })))?.status === 400);
    ok('nothing saved by the refusals', !(await prisma.deskAgencyRetention.findUnique({ where: { agencyId: D.id } })));
    ok('saved', await saveAgencyRetention(prisma, sOps, D.id, { importDraftDays: 60, removedDocumentDays: 10, taskHistoryYears: 10, auditLogYears: 3, importHistoryYears: null, note: '  Longer contract  ' }, C));
    const dSettings = await loadRetention(prisma, D.id);
    ok('the agency\'s periods: its own over the Desk\'s', dSettings.importDraftDays === 60 && dSettings.removedDocumentDays === 10 && dSettings.taskHistoryYears === 10 && dSettings.auditLogYears === 3 && dSettings.importHistoryYears === 7);
    ok('another agency keeps the Desk\'s', JSON.stringify(await loadRetention(prisma, A.id)) === JSON.stringify(await loadRetention(prisma)));
    const exAudit = await prisma.deskAuditLog.findFirst({ where: { action: 'retention.exception_set', agencyId: D.id } });
    ok('logged with the caller, from nothing to the new periods', !!exAudit && exAudit.actorId === ops.id && exAudit.ipAddress === C.ip && (exAudit.metadata as Json).from === null && (exAudit.metadata as Json).to.auditLogYears === 3);
    const admin1 = await getRetentionAdmin(prisma, sOps);
    const listedD = admin1.exceptions.find((e) => e.agencyId === D.id);
    ok('listed, note trimmed, an empty field shown as following the Desk', listedD?.note === 'Longer contract' && listedD.auditLogYears === 3 && listedD.importHistoryYears === null);
    ok('the agencies to choose from include it', admin1.agencies.some((a) => a.id === D.id));
    ok('the same again: no change, nothing logged', !(await saveAgencyRetention(prisma, sOps, D.id, { importDraftDays: 60, removedDocumentDays: 10, taskHistoryYears: 10, auditLogYears: 3, note: 'Longer contract' }, C))
      && await prisma.deskAuditLog.count({ where: { action: 'retention.exception_set', agencyId: D.id } }) === 1);
    ok('a save from a stale form: 409', (await refusal(() => saveAgencyRetention(prisma, sOps, D.id, { version: '2020-01-01T00:00:00.000Z', auditLogYears: 4 })))?.status === 409);
    const tmp = await saveAgencyRetention(prisma, sOps, G.id, { auditLogYears: 2 }, C);
    ok('every field cleared: the exception is removed, and logged', tmp && (await saveAgencyRetention(prisma, sOps, G.id, { auditLogYears: null }, C)) === true
      && !(await prisma.deskAgencyRetention.findUnique({ where: { agencyId: G.id } })) && await prisma.deskAuditLog.count({ where: { action: 'retention.exception_removed', agencyId: G.id } }) === 1);
    ok('removing one an agency doesn\'t have: false', !(await removeAgencyRetention(prisma, sOps, G.id, C)));

    console.log('Legal holds');
    ok('an Account Manager can\'t place one: 403', (await refusal(() => placeLegalHold(prisma, sAm, { agencyId: E.id, reason: 'Litigation' })))?.status === 403);
    ok('…nor a VA', (await refusal(() => placeLegalHold(prisma, sVa, { agencyId: E.id, reason: 'Litigation' })))?.status === 403);
    ok('a reason is required', (await refusal(() => placeLegalHold(prisma, sOps, { agencyId: E.id, reason: '   ' })))?.status === 400);
    ok('…and limited in length', (await refusal(() => placeLegalHold(prisma, sOps, { agencyId: E.id, reason: 'x'.repeat(501) })))?.status === 400);
    ok('an unknown agency: 404', (await refusal(() => placeLegalHold(prisma, sOps, { agencyId: '0123456789abcdef01234567', reason: 'x' })))?.status === 404);
    const otherReq = await mkTask('other agency', outside.id);
    ok('a request number that isn\'t the agency\'s: 400', (await refusal(() => placeLegalHold(prisma, sOps, { agencyId: A.id, reference: otherReq.reference, reason: 'x' })))?.status === 400);
    ok('a request number that isn\'t a number: 400', (await refusal(() => placeLegalHold(prisma, sOps, { agencyId: A.id, reference: 'abc', reason: 'x' })))?.status === 400);
    ok('nothing placed by the refusals', await prisma.deskLegalHold.count({ where: { agencyId: { in: cleanup.agencyIds } } }) === 0);

    const eHold = await placeLegalHold(prisma, sOps, { agencyId: E.id, reason: 'Litigation: preserve everything' }, C);
    ok('placed on an agency', !!(await prisma.deskLegalHold.findUnique({ where: { id: eHold.id } })) && await agencyOnHold(prisma, E.id));
    ok('the same hold twice: 409', (await refusal(() => placeLegalHold(prisma, sOps, { agencyId: E.id, reason: 'again' })))?.status === 409);
    const hAudit = await prisma.deskAuditLog.findFirst({ where: { action: 'legal_hold.placed', entityId: eHold.id } });
    ok('logged with the caller and the reason', hAudit?.actorId === ops.id && hAudit.agencyId === E.id && (hAudit.metadata as Json).reason === 'Litigation: preserve everything' && hAudit.ipAddress === C.ip);

    // A request in A with a subtask; the hold is placed on the subtask by its number, with a #.
    const heldRoot = await mkTask('held root', A.id, closedAt(8));
    const heldSub = await mkTask('held sub', A.id, { ...closedAt(8), parentTaskId: heldRoot.id });
    const rHold = await placeLegalHold(prisma, sOps, { agencyId: A.id, reference: `#${heldSub.reference}`, reason: 'Claim dispute' }, C);
    ok('placed on a request by its number', (await prisma.deskLegalHold.findUniqueOrThrow({ where: { id: rHold.id } })).taskId === heldSub.id);
    ok('it covers the request, its main request\'s view, and not the agency', await taskOnHold(prisma, heldSub) && !(await agencyOnHold(prisma, A.id)));
    const openTask = await mkTask('open', A.id, { status: 'IN_PROGRESS', assigneeId: va.id });
    ok('…and on its main request\'s screen (a hold covers the whole request)', (await getTaskDetail(prisma, sOps, heldRoot.id) as Json).legalHold === true);
    const rootHeld = await mkTask('root held', A.id, closedAt(8));
    const rootHeldSub = await mkTask('root held sub', A.id, { ...closedAt(8), parentTaskId: rootHeld.id });
    await placeLegalHold(prisma, sOps, { agencyId: A.id, reference: rootHeld.reference, reason: 'Main request held' }, C);
    ok('…and a hold on the main request shows on its subtasks', (await getTaskDetail(prisma, sOps, rootHeldSub.id) as Json).legalHold === true);
    ok('the request screen shows the hold to staff', (await getTaskDetail(prisma, sOps, heldSub.id) as Json).legalHold === true && (await getTaskDetail(prisma, sVa, openTask.id) as Json).legalHold === false);
    ok('…never to the agency', !('legalHold' in (await getTaskDetail(prisma, sAdmin, openTask.id) as Json)));
    const admin2 = await getRetentionAdmin(prisma, sOps);
    const listedHold = admin2.holds.find((h) => h.id === rHold.id);
    ok('listed with the agency, request number, reason and who placed it', listedHold?.agencyName === A.name && listedHold.reference === heldSub.reference && listedHold.reason === 'Claim dispute' && listedHold.placedBy === `${TAG}ops Person`);

    console.log('The short periods follow the exception and the hold');
    const dTask = await mkTask('d open', D.id, { status: 'IN_PROGRESS', assigneeId: va.id });
    const dDoc = await addTaskDocument(prisma, sVa, dTask.id, { fileName: 'd.pdf', bytes: PDF, sensitivity: 'POLICY' }, C, store);
    const dRemoved = await removeTaskDocument(prisma, sVa, dDoc.id, C, store) as Json;
    ok('removing in D: restorable for D\'s 10 days', Math.round((new Date(dRemoved.restorableUntil).getTime() - Date.now()) / DAY) === 10);
    await prisma.taskDocument.update({ where: { id: dDoc.id }, data: { deletedAt: new Date(Date.now() - 15 * DAY) } });
    ok('removed 15 days ago in D: past its period, no longer offered or restorable', (await getTaskDetail(prisma, sAm, dTask.id) as Json).removedDocuments.length === 0
      && (await refusal(() => restoreTaskDocument(prisma, sAm, dDoc.id, C)))?.status === 409);
    const mkBatch = async (agencyId: string, status: 'STAGED' | 'FAILED' | 'COMMITTED' | 'COMMITTING' | 'UNDONE', at: Date) => {
      const b = await prisma.importBatch.create({ data: { agencyId, uploadedById: admin.id, fileName: `${TAG}-${status}.csv`, status, rowCount: 2 } });
      await prisma.importRow.createMany({ data: [1, 2].map((rowNumber) => ({ batchId: b.id, agencyId, rowNumber, data: ['Acme', 'GL-1'] })) });
      await prisma.$runCommandRaw({ update: 'ImportBatch', updates: [{ q: { _id: { $oid: b.id } }, u: { $set: { updatedAt: { $date: at.toISOString() } } } }] });
      return { ...b, updatedAt: at };
    };
    const eAdmin = await mkUser('eadmin', 'ADMIN', E.id);
    const eDraft = await mkBatch(E.id, 'STAGED', new Date(Date.now() - 40 * DAY));
    const eList = await listImports(prisma, await scope(eAdmin));
    ok('an agency under hold: its Import page shows no removal date', eList.imports.find((i) => i.id === eDraft.id)?.expiresAt === null);
    const dDraft40 = await mkBatch(D.id, 'STAGED', new Date(Date.now() - 40 * DAY));
    const dDraft61 = await mkBatch(D.id, 'STAGED', new Date(Date.now() - 61 * DAY));
    const aDraft40 = await mkBatch(A.id, 'STAGED', new Date(Date.now() - 40 * DAY));

    // ── Long-term records ──
    const aOld = await mkTask('a old', A.id, closedAt(8));
    const aOldSub = await mkTask('a old sub', A.id, { status: 'IN_PROGRESS', parentTaskId: aOld.id });
    await prisma.task.update({ where: { id: aOld.id }, data: { status: 'IN_PROGRESS' } });
    await addTaskDocument(prisma, sAm, aOld.id, { fileName: 'kept.pdf', bytes: PDF, sensitivity: 'POLICY' }, C, store);
    const gone = await addTaskDocument(prisma, sAm, aOld.id, { fileName: 'removed.pdf', bytes: PDF, sensitivity: 'POLICY' }, C, store);
    await addTaskDocument(prisma, sAm, aOldSub.id, { fileName: 'sub.pdf', bytes: PDF, sensitivity: 'GENERAL' }, C, store);
    await removeTaskDocument(prisma, sAm, gone.id, C, store);
    await prisma.task.update({ where: { id: aOld.id }, data: closedAt(8) });
    await prisma.task.update({ where: { id: aOldSub.id }, data: closedAt(8) });
    const oldEvents = await prisma.taskEvent.count({ where: { taskId: { in: [aOld.id, aOldSub.id] } } });
    await prisma.classificationFlag.create({ data: { agencyId: A.id, taskId: aOld.id, target: 'REQUEST', suggested: 'MIDDLE_MARKET', reason: 'x', flaggedById: va.id } });
    await prisma.deskChargeStep.create({ data: { agencyId: A.id, taskId: aOld.id, kind: 'FLAGGED', actorId: va.id } });
    const credit = await prisma.deskCreditEntry.create({ data: { agencyId: A.id, lotId: '0123456789abcdef01234567', taskId: aOld.id, kind: 'USED', units: 1, at: yearsAgo(8) } });
    const claim = await prisma.deskAutoTaskClaim.create({ data: { kind: `${TAG}-renewal`, policyId: '0123456789abcdef01234568', expiration: yearsAgo(8), agencyId: A.id, taskId: aOld.id } });
    const inboxFor = (taskId: string | null, at: Date, agencyId = A.id) => prisma.deskInboxItem.create({ data: { recipientId: am.id, event: 'REQUEST_COMPLETED', agencyId, taskId, headline: 'h', detail: 'd', link: '/x', linkLabel: 'Open', createdAt: at } });
    await inboxFor(aOld.id, new Date());
    await prisma.deskNotification.create({ data: { event: 'REQUEST_COMPLETED', recipientId: am.id, agencyId: A.id, taskId: aOld.id, status: 'SENT', createdAt: new Date() } });

    const aRecent = await mkTask('a 6 years', A.id, closedAt(6));
    const aOpenSub = await mkTask('a open sub', A.id, closedAt(8));
    await mkTask('a open sub child', A.id, { status: 'IN_PROGRESS', lastActivityAt: yearsAgo(8), parentTaskId: aOpenSub.id });
    const aRecentSub = await mkTask('a recent sub', A.id, closedAt(8));
    await mkTask('a recent sub child', A.id, { ...closedAt(2), parentTaskId: aRecentSub.id });
    const aStillOpen = await mkTask('a open, old', A.id, { status: 'IN_PROGRESS', lastActivityAt: yearsAgo(8) });
    const aCancelled = await mkTask('a cancelled', A.id, { status: 'CANCELLED', cancelledAt: yearsAgo(8), lastActivityAt: yearsAgo(8) });
    const d8 = await mkTask('d 8 years', D.id, closedAt(8));
    const d11 = await mkTask('d 11 years', D.id, closedAt(11));
    const e8 = await mkTask('e 8 years', E.id, closedAt(8));
    // An agency with its own (shorter) period that is also on hold: the hold wins.
    const H = await mkAgency('H');
    await saveAgencyRetention(prisma, sOps, H.id, { taskHistoryYears: 2 }, C);
    await placeLegalHold(prisma, sOps, { agencyId: H.id, reason: 'Held with its own periods' }, C);
    const h5 = await mkTask('h 5 years', H.id, closedAt(5));
    const out8 = await mkTask('outside 8 years', outside.id, closedAt(8));

    const aOldImport = await mkBatch(A.id, 'COMMITTED', yearsAgo(8));
    const insured = await prisma.insuredAccount.create({ data: { agencyId: A.id, name: `${TAG} Imported`, nameKey: `${TAG} imported`, importBatchId: aOldImport.id } });
    const aUndone = await mkBatch(A.id, 'UNDONE', yearsAgo(8));
    const aStopped = await mkBatch(A.id, 'COMMITTING', yearsAgo(8));
    const aRecentImport = await mkBatch(A.id, 'COMMITTED', yearsAgo(6));
    const dOldImport = await mkBatch(D.id, 'COMMITTED', yearsAgo(8));
    const eOldImport = await mkBatch(E.id, 'COMMITTED', yearsAgo(8));

    const log = (agencyId: string | null, at: Date, extra: object = {}) => prisma.deskAuditLog.create({ data: { action: 'task.viewed', entityType: 'Task', agencyId, actorId: am.id, createdAt: at, metadata: { tag: TAG }, ...extra } });
    const aLog8 = await log(A.id, yearsAgo(8)), aLog6 = await log(A.id, yearsAgo(6)), dLog4 = await log(D.id, yearsAgo(4)), dLog2 = await log(D.id, yearsAgo(2)), eLog8 = await log(E.id, yearsAgo(8));
    const heldLog = await log(A.id, yearsAgo(8), { entityId: heldRoot.id });
    const heldMeta = await log(A.id, yearsAgo(8), { entityType: 'TaskDocument', metadata: { taskId: heldSub.id } });
    const outLog = await log(outside.id, yearsAgo(8));
    const inbox8 = await inboxFor(null, yearsAgo(8)), inbox6 = await inboxFor(null, yearsAgo(6)), inboxHeld = await inboxFor(heldRoot.id, yearsAgo(8));
    const eInbox = await inboxFor(null, yearsAgo(8), E.id);

    console.log('The scheduled run');
    const agencies = [A.id, D.id, E.id, G.id, H.id];
    const run = (extra: { store?: typeof store } = {}) => runRetentionJob(prisma, { agencyIds: agencies, jobId: JOB, store, ...extra });
    const exists = async (id: string) => !!(await prisma.task.findUnique({ where: { id } }));
    const r1 = await run();
    ok('no failures', r1.failed === 0, r1);
    ok('a closed request 8 years old is deleted, with its subtask', !(await exists(aOld.id)) && !(await exists(aOldSub.id)));
    ok('…its history, files, flags, charge steps and notifications too', await prisma.taskEvent.count({ where: { taskId: { in: [aOld.id, aOldSub.id] } } }) === 0 && oldEvents > 0
      && await prisma.taskDocument.count({ where: { taskId: { in: [aOld.id, aOldSub.id] } } }) === 0
      && await prisma.classificationFlag.count({ where: { taskId: aOld.id } }) === 0 && await prisma.deskChargeStep.count({ where: { taskId: aOld.id } }) === 0
      && await prisma.deskInboxItem.count({ where: { taskId: aOld.id } }) === 0 && await prisma.deskNotification.count({ where: { taskId: aOld.id } }) === 0);
    ok('…the stored files of attached and removed-but-kept documents', ['-kept.pdf', '-removed.pdf', '-sub.pdf', '-d.pdf'].every((end) => store.removed.some((k) => k.endsWith(end))) && store.removed.length === 4, store.removed);
    ok('the credit ledger and the renewal claim stay, without the link', (await prisma.deskCreditEntry.findUniqueOrThrow({ where: { id: credit.id } })).taskId === null
      && (await prisma.deskAutoTaskClaim.findUniqueOrThrow({ where: { id: claim.id } })).taskId === null);
    const pa = await prisma.deskAuditLog.findFirst({ where: { action: 'task.purged', entityId: aOld.id } });
    ok('logged by the Desk itself, with the number and counts, never the title', !!pa && pa.actorId === null && pa.agencyId === A.id && (pa.metadata as Json).reference === aOld.reference
      && (pa.metadata as Json).subtasks === 1 && (pa.metadata as Json).files === 3 && (pa.metadata as Json).years === 7 && !JSON.stringify(pa.metadata).includes(TAG));
    ok('a cancelled request 8 years old is deleted too', !(await exists(aCancelled.id)));
    ok('kept: closed 6 years ago', await exists(aRecent.id));
    ok('kept: an open subtask, or one active 2 years ago, keeps its request', await exists(aOpenSub.id) && await exists(aRecentSub.id));
    ok('kept: an open request, however old', await exists(aStillOpen.id));
    ok('kept: the request on hold, and its subtask', await exists(heldRoot.id) && await exists(heldSub.id));
    ok('D\'s 10 years: 8 years old kept, 11 deleted', await exists(d8.id) && !(await exists(d11.id)));
    ok('kept: everything of the agency on hold', await exists(e8.id));
    ok('kept: an agency on hold with its own shorter period', await exists(h5.id));
    ok('kept: a request held on its main request, with its subtask', await exists(rootHeld.id) && await exists(rootHeldSub.id));
    ok('kept: an agency outside the run', await exists(out8.id));
    ok('counted', r1.requestsPurged === 3 && r1.held >= 1, r1);

    ok('import history 8 years old deleted, rows and all: committed, undone, stopped', (await prisma.importBatch.count({ where: { id: { in: [aOldImport.id, aUndone.id, aStopped.id] } } })) === 0
      && await prisma.importRow.count({ where: { batchId: { in: [aOldImport.id, aUndone.id, aStopped.id] } } }) === 0);
    ok('…what it added to the book stays, unlinked', (await prisma.insuredAccount.findUniqueOrThrow({ where: { id: insured.id } })).importBatchId === null);
    ok('…logged with counts', (await prisma.deskAuditLog.findFirst({ where: { action: 'import.purged', entityId: aOldImport.id } }))?.metadata?.toString() !== undefined
      && ((await prisma.deskAuditLog.findFirst({ where: { action: 'import.purged', entityId: aOldImport.id } }))!.metadata as Json).rowCount === 2);
    ok('kept: an import 6 years old, and one of the agency on hold', !!(await prisma.importBatch.findUnique({ where: { id: aRecentImport.id } })) && !!(await prisma.importBatch.findUnique({ where: { id: eOldImport.id } })));
    ok('D (no import exception) follows the Desk\'s 7 years', !(await prisma.importBatch.findUnique({ where: { id: dOldImport.id } })));
    ok('unfinished imports: A\'s 40-day draft removed, D\'s kept until 60 days, the held agency\'s kept',
      !(await prisma.importBatch.findUnique({ where: { id: aDraft40.id } })) && !!(await prisma.importBatch.findUnique({ where: { id: dDraft40.id } }))
      && !(await prisma.importBatch.findUnique({ where: { id: dDraft61.id } })) && !!(await prisma.importBatch.findUnique({ where: { id: eDraft.id } })));
    ok('removed file in D past its 10 days: purged', (await prisma.taskDocument.findUniqueOrThrow({ where: { id: dDoc.id } })).fileKept === false);
    ok('counted', r1.importsPurged === 4 && r1.importsExpired === 2 && r1.documentsPurged === 1, r1);

    const logGone = async (id: string) => !(await prisma.deskAuditLog.findUnique({ where: { id } }));
    ok('audit entries 8 years old deleted; 6 kept', await logGone(aLog8.id) && !(await logGone(aLog6.id)));
    ok('D\'s 3 years: 4 years old deleted, 2 kept', await logGone(dLog4.id) && !(await logGone(dLog2.id)));
    ok('kept: the held agency\'s, and those about a held request', !(await logGone(eLog8.id)) && !(await logGone(heldLog.id)) && !(await logGone(heldMeta.id)));
    ok('kept: an agency outside the run', !(await logGone(outLog.id)));
    ok('the deletion logged with a count', (await prisma.deskAuditLog.count({ where: { action: 'audit.purged', createdAt: { gte: STARTED } } })) >= 1 && r1.auditPurged >= 2, r1);
    const inboxGone = async (id: string) => !(await prisma.deskInboxItem.findUnique({ where: { id } }));
    ok('notifications 8 years old deleted; 6 years and a held request\'s kept', await inboxGone(inbox8.id) && !(await inboxGone(inbox6.id)) && !(await inboxGone(inboxHeld.id)) && !(await inboxGone(eInbox.id)));
    ok('recorded as a run, counts only', JSON.stringify((await prisma.deskJobRun.findUniqueOrThrow({ where: { id: JOB } })).result) === JSON.stringify(r1));

    console.log('Storage, failures and lifting holds');
    const gFile = await mkTask('g file', G.id, { status: 'IN_PROGRESS', assigneeId: va.id });
    const gDoc = await addTaskDocument(prisma, sAm, gFile.id, { fileName: 'g.pdf', bytes: PDF, sensitivity: 'POLICY' }, C, store);
    await prisma.task.update({ where: { id: gFile.id }, data: closedAt(8) });
    store.on = false;
    const r2 = await run();
    ok('storage not set up: a request with files waits, nothing claimed', await exists(gFile.id) && r2.skipped >= 1 && (await prisma.taskDocument.findUniqueOrThrow({ where: { id: gDoc.id } })).deletedAt === null);
    store.on = true;
    store.failRemove = true;
    const r3 = await run();
    const gAfter = await prisma.taskDocument.findUniqueOrThrow({ where: { id: gDoc.id } });
    ok('the file store failing: the request stays, the document as it was, the failure recorded', await exists(gFile.id) && r3.failed >= 1 && gAfter.deletedAt === null && gAfter.purgedAt === null
      && !!(await prisma.deskJobRun.findUniqueOrThrow({ where: { id: JOB } })).error);
    store.failRemove = false;
    ok('the next run finishes it', (await run()).requestsPurged === 1 && !(await exists(gFile.id)));

    ok('lifting needs a note', (await refusal(() => liftLegalHold(prisma, sOps, eHold.id, { note: '' })))?.status === 400);
    ok('…and Desk operations', (await refusal(() => liftLegalHold(prisma, sAm, eHold.id, { note: 'done' })))?.status === 403);
    ok('an unknown hold: 404', (await refusal(() => liftLegalHold(prisma, sOps, '0123456789abcdef01234567', { note: 'done' })))?.status === 404);
    await liftLegalHold(prisma, sOps, eHold.id, { note: 'Case settled' }, C);
    ok('lifted, with who and why, and logged', !(await agencyOnHold(prisma, E.id)) && (await prisma.deskLegalHold.findUniqueOrThrow({ where: { id: eHold.id } })).liftNote === 'Case settled'
      && (await prisma.deskAuditLog.findFirst({ where: { action: 'legal_hold.lifted', entityId: eHold.id } }))?.actorId === ops.id);
    ok('lifting twice: 409', (await refusal(() => liftLegalHold(prisma, sOps, eHold.id, { note: 'again' })))?.status === 409);
    ok('listed under recently lifted', (await getRetentionAdmin(prisma, sOps)).lifted.some((h) => h.id === eHold.id && h.liftedBy === `${TAG}ops Person`));
    const r4 = await run();
    ok('the next run deletes what the hold kept', !(await exists(e8.id)) && !(await prisma.importBatch.findUnique({ where: { id: eOldImport.id } })) && !(await prisma.importBatch.findUnique({ where: { id: eDraft.id } }))
      && await logGone(eLog8.id) && await inboxGone(eInbox.id), r4);
    ok('the request hold still keeps its request', await exists(heldRoot.id) && !(await logGone(heldLog.id)));
    ok('a hold can be placed again once lifted', !!(await placeLegalHold(prisma, sOps, { agencyId: E.id, reason: 'New matter' }, C)).id);

    console.log('Routes');
    const [tOps, tAm] = await Promise.all([ops, am].map((u) => createSession(u.id)));
    const g = await pageGet(req('/api/desk/admin/retention', tOps));
    const gj = await g.json();
    ok('the page: periods, exceptions, holds and agencies', g.status === 200 && gj.taskHistoryYears === 7 && Array.isArray(gj.exceptions) && Array.isArray(gj.holds) && Array.isArray(gj.agencies) && Array.isArray(gj.lifted));
    ok('…refused to an Account Manager', (await pageGet(req('/api/desk/admin/retention', tAm))).status === 403);
    const p = await pagePut(req('/api/desk/admin/retention', tOps, { method: 'PUT', body: { version: gj.version, importDraftDays: 30, removedDocumentDays: 30, taskHistoryYears: 8 } }));
    ok('saving the years through the route', p.status === 200 && (await p.json()).setup.taskHistoryYears === 8);
    const ap = await agencyPut(req(`/api/desk/admin/retention/agencies/${G.id}`, tOps, { method: 'PUT', body: { auditLogYears: 5 } }), { params: Promise.resolve({ agencyId: G.id }) });
    ok('an agency\'s periods through the route', ap.status === 200 && (await ap.json()).setup.exceptions.some((e: Json) => e.agencyId === G.id && e.auditLogYears === 5));
    ok('…refused to an Account Manager', (await agencyPut(req(`/api/desk/admin/retention/agencies/${G.id}`, tAm, { method: 'PUT', body: { auditLogYears: 5 } }), { params: Promise.resolve({ agencyId: G.id }) })).status === 403);
    const ad = await agencyDelete(req(`/api/desk/admin/retention/agencies/${G.id}`, tOps, { method: 'DELETE' }), { params: Promise.resolve({ agencyId: G.id }) });
    ok('…and removed through the route', ad.status === 200 && (await ad.json()).changed === true && !(await prisma.deskAgencyRetention.findUnique({ where: { agencyId: G.id } })));
    const hp = await holdPost(req('/api/desk/admin/retention/holds', tOps, { method: 'POST', body: { agencyId: G.id, reason: 'Route test' } }));
    const hj = await hp.json();
    ok('a hold placed through the route: 201', hp.status === 201 && typeof hj.id === 'string' && hj.setup.holds.some((h: Json) => h.id === hj.id));
    ok('…refused to an Account Manager', (await holdPost(req('/api/desk/admin/retention/holds', tAm, { method: 'POST', body: { agencyId: G.id, reason: 'x' } }))).status === 403);
    ok('…a bad body: 400', (await holdPost(req('/api/desk/admin/retention/holds', tOps, { method: 'POST', body: [] }))).status === 400);
    const hd = await holdDelete(req(`/api/desk/admin/retention/holds/${hj.id}`, tOps, { method: 'DELETE', body: { note: 'Route lift' } }), { params: Promise.resolve({ id: hj.id }) });
    ok('lifted through the route', hd.status === 200 && !(await agencyOnHold(prisma, G.id)));
    ok('…refused to an Account Manager', (await holdDelete(req(`/api/desk/admin/retention/holds/${hj.id}`, tAm, { method: 'DELETE', body: { note: 'x' } }), { params: Promise.resolve({ id: hj.id }) })).status === 403);

    console.log('The screens and the wiring');
    const editor = read('app/components/desk/admin/RetentionEditor.tsx');
    ok('the Retention screen: the three periods in years', ['requests', 'audit', 'imports'].every((id) => editor.includes(`id: '${id}'`)) && editor.includes('data-testid={`desk-retention-${f.id}`}'));
    ok('…agencies with their own periods', editor.includes('data-testid="desk-retention-exceptions"') && editor.includes('data-testid="desk-retention-exception-form"'));
    ok('…legal holds: in place, placing, lifting with a note, recently lifted', ['desk-retention-holds', 'desk-retention-hold-form', 'desk-retention-lift-note', 'desk-retention-lifted'].every((t) => editor.includes(`data-testid="${t}"`)));
    ok('…the last run\'s new counts', editor.includes('requestsPurged') && editor.includes('auditPurged') && editor.includes('kept by a hold'));
    ok('the request screen shows a hold to staff', read('app/components/desk/workspace/TaskWorkspace.tsx').includes('data-testid="desk-task-legal-hold"') && !read('app/components/desk/tracker/AgencyRequest.tsx').includes('legalHold'));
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
      const left = await prisma.user.count({ where: { email: { startsWith: TAG } } }) + await prisma.agency.count({ where: { name: { startsWith: TAG } } })
        + await prisma.pod.count({ where: { code: { startsWith: TAG } } }) + await prisma.deskAutoTaskClaim.count({ where: { kind: { startsWith: TAG } } });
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
