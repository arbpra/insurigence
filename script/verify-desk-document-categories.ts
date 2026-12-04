/**
 * The Desk, Module 59: document categories, separate from sensitivity.
 *
 *   npx tsx script/verify-desk-document-categories.ts
 *
 * The client's eleven, seeded once and never brought back once switched off;
 * documents from before categories filed by their sensitivity; what an upload
 * needs (a category, the sensitivity it suggests or one chosen) and that only
 * the sensitivity decides who can attach or open a file; the category shown on
 * a request and on the account; the administration (who, what may be saved,
 * the audit, switching off, at least one stays on); the routes; the screens.
 *
 * Temporary agencies, people, tasks and categories, removed at the end. Runs
 * only on the local test database: it files every uncategorised document and
 * switches the eleven off and on, then puts them back as they were.
 */
import 'dotenv/config';
import { readFileSync } from 'fs';
import { NextRequest } from 'next/server';
import type { DeskDocumentCategory, DocumentSensitivity, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createSession } from '../lib/auth';
import { DeskAccessError, resolveDeskScope, type DeskScope } from '../lib/desk/access';
import {
  CATEGORY_DESCRIPTION_MAX, CATEGORY_MAX, CATEGORY_NAME_MAX, DEFAULT_DOCUMENT_CATEGORIES, categoryNames, classifyUpload, documentCategoryChoices,
  ensureDocumentCategories, fileUncategorisedDocuments, getCategorySetup, saveDocumentCategory, setDocumentCategoryActive,
} from '../lib/desk/document-categories';
import { addTaskDocument, type DocumentStore } from '../lib/desk/task-documents';
import { getTaskDetail } from '../lib/desk/task-api';
import { getInsuredOverview } from '../lib/desk/book';
import { DESK_NAV } from '../lib/desk/navigation';
import { GET as choicesGet } from '../app/api/desk/document-categories/route';
import { GET as adminGet, POST as adminPost, PATCH as adminPatch } from '../app/api/desk/admin/document-categories/route';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail: unknown = '') => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== '' ? `  [${typeof detail === 'string' ? detail : JSON.stringify(detail)}]` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};

const TAG = `m59test${Date.now()}`;
const cleanup = { agencyIds: [] as string[], userIds: [] as string[], podIds: [] as string[] };
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (p: string) => readFileSync(p, 'utf8');
const LOCAL_DB = /127\.0\.0\.1:27018|localhost:27018/.test(process.env.DATABASE_URL ?? '');
let savedCategories: DeskDocumentCategory[] | null = null;

async function wipe() {
  const agencyId = { in: cleanup.agencyIds };
  await prisma.taskDocument.deleteMany({ where: { agencyId } });
  await prisma.taskEvent.deleteMany({ where: { agencyId } });
  await prisma.task.deleteMany({ where: { agencyId } });
  await prisma.insuredAccount.deleteMany({ where: { agencyId } });
  await prisma.agencyPodAccess.deleteMany({ where: { agencyId } });
  await prisma.agencyDeskAssignment.deleteMany({ where: { agencyId } });
  await prisma.deskStaffPermission.deleteMany({ where: { userId: { in: cleanup.userIds } } });
  await prisma.deskPositionHolder.deleteMany({ where: { userId: { in: cleanup.userIds } } });
  await prisma.podMember.deleteMany({ where: { podId: { in: cleanup.podIds } } });
  await prisma.pod.deleteMany({ where: { id: { in: cleanup.podIds } } });
  const ours = await prisma.deskDocumentCategory.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.deskAuditLog.deleteMany({ where: { OR: [{ agencyId }, { actorId: { in: cleanup.userIds } }, { entityId: { in: ours.map((c) => c.id) } }] } });
  await prisma.deskDocumentCategory.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.session.deleteMany({ where: { userId: { in: cleanup.userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
  await prisma.agency.deleteMany({ where: { id: agencyId } });
}

/** Keeps files in memory. */
function memoryStore(): DocumentStore {
  const files = new Map<string, Uint8Array>();
  return {
    configured: () => true,
    put: async (key, b) => { files.set(key, b); },
    link: async (key) => `https://files.example.test/${encodeURIComponent(key)}`,
    remove: async (key) => { files.delete(key); },
  };
}
const PDF = new Uint8Array([...Buffer.from('%PDF-1.7\n', 'latin1'), ...Buffer.from('x'.repeat(200))]);

const refusal = async (fn: () => Promise<unknown>) => {
  try { await fn(); return null; } catch (err) { return err instanceof DeskAccessError ? { status: err.status, code: err.code, message: err.message } : { status: -1, code: String(err), message: '' }; }
};

function pureChecks() {
  console.log('The eleven');
  const codes = DEFAULT_DOCUMENT_CATEGORIES.map((c) => c.code);
  ok('the client\'s eleven, in order', DEFAULT_DOCUMENT_CATEGORIES.map((c) => c.name).join() === 'General,Policy,Financial,Personal,Quotes,Applications,Loss Runs,Certificates,Proposals,Underwriting,Agency Internal');
  ok('each code once', new Set(codes).size === 11);
  ok('the first four match the four sensitivities, so old documents can be filed by them', ['GENERAL', 'POLICY', 'FINANCIAL', 'PERSONAL'].every((s, i) => codes[i] === s && DEFAULT_DOCUMENT_CATEGORIES[i].sensitivity === s));
  const suggests = (code: string) => DEFAULT_DOCUMENT_CATEGORIES.find((c) => c.code === code)?.sensitivity;
  ok('the others suggest a sensitivity: quotes, applications, loss runs, proposals, underwriting are policy documents', ['QUOTES', 'APPLICATIONS', 'LOSS_RUNS', 'PROPOSALS', 'UNDERWRITING'].every((c) => suggests(c) === 'POLICY'));
  ok('…certificates and the agency\'s own documents are general', suggests('CERTIFICATES') === 'GENERAL' && suggests('AGENCY_INTERNAL') === 'GENERAL');
  ok('each says what goes in it', DEFAULT_DOCUMENT_CATEGORIES.every((c) => c.description.length > 5 && c.description.length <= CATEGORY_DESCRIPTION_MAX && c.name.length <= CATEGORY_NAME_MAX));
}

(async () => {
  try {
    pureChecks();
    // Filing old documents and switching the eleven off touch every document and category: never on a shared database.
    if (!LOCAL_DB) throw new Error('Run this on the local test database (/h/mongodb-test/testdb.sh).');
    savedCategories = await prisma.deskDocumentCategory.findMany();

    console.log('Seeded once');
    await ensureDocumentCategories(prisma);
    const seeded = await prisma.deskDocumentCategory.findMany({ where: { isSystem: true } });
    ok('all eleven are there, marked as the client\'s', DEFAULT_DOCUMENT_CATEGORIES.every((d) => seeded.some((s) => s.code === d.code)));
    ok('seeding again creates nothing', (await ensureDocumentCategories(prisma)).length === 0 && (await prisma.deskDocumentCategory.count({ where: { isSystem: true } })) === seeded.length);
    const byCode = async (code: string) => prisma.deskDocumentCategory.findUniqueOrThrow({ where: { code } });

    const mkAgency = async (n: string) => { const a = await prisma.agency.create({ data: { name: `${TAG} ${n}`, deskEnabled: true } }); cleanup.agencyIds.push(a.id); return a; };
    const mkUser = async (n: string, role: UserRole, agencyId: string | null = null, extra: object = {}) => {
      const u = await prisma.user.create({ data: { email: `${TAG}-${n}@example.test`, role, agencyId, firstName: `${TAG}${n}`, lastName: 'Person', passwordHash: 'x', mustChangePassword: false, ...extra } });
      cleanup.userIds.push(u.id); return u;
    };
    const A = await mkAgency('A');
    const admin = await mkUser('admin', 'ADMIN', A.id);
    const am = await mkUser('am', 'ACCOUNT_MANAGER');
    const ops = await mkUser('ops', 'DESK_ADMIN'); // no position: the COO's by role, so documents.grant
    const va = await mkUser('va', 'DESK_VA');
    const dvo = await mkUser('dvo', 'DESK_VA');
    const dvoPosition = await prisma.deskPosition.findUniqueOrThrow({ where: { code: 'DIRECTOR_VIRTUAL_OPS' } });
    await prisma.deskPositionHolder.create({ data: { userId: dvo.id, positionId: dvoPosition.id } });
    const pod = await prisma.pod.create({ data: { code: TAG, name: `${TAG} Pod` } }); cleanup.podIds.push(pod.id);
    await prisma.podMember.create({ data: { podId: pod.id, userId: va.id } });
    await prisma.agencyPodAccess.create({ data: { agencyId: A.id, podId: pod.id } });
    await prisma.agencyDeskAssignment.create({ data: { agencyId: A.id, primaryAmId: am.id } });
    const acme = await prisma.insuredAccount.create({ data: { agencyId: A.id, name: `${TAG} Acme`, nameKey: `${TAG} acme` } });
    const task = await prisma.task.create({ data: {
      reference: 920_000_000 + (Date.now() % 70_000_000), agencyId: A.id, type: 'COI', title: `${TAG} open`, podId: pod.id, createdById: admin.id, restrictedToUserIds: [], insuredId: acme.id, amId: am.id,
    } });
    const scope = (u: { id: string }) => resolveDeskScope(prisma, u.id);
    const [sAdmin, sAm, sOps, sVa, sDvo] = await Promise.all([admin, am, ops, va, dvo].map(scope));

    console.log('Documents from before categories');
    const oldDocs = await Promise.all((['GENERAL', 'POLICY', 'FINANCIAL', 'PERSONAL'] as DocumentSensitivity[]).map((sensitivity, i) => prisma.taskDocument.create({ data: {
      taskId: task.id, agencyId: A.id, storageKey: `${TAG}/old${i}`, fileName: `${TAG}-old-${sensitivity}.pdf`, fileSize: 10, contentType: 'application/pdf', sensitivity, uploadedById: admin.id,
    } })));
    const beforeView = (await getTaskDetail(prisma, sOps, task.id) as Json).documents;
    ok('until filed, a document shows its sensitivity\'s name', beforeView.some((d: Json) => d.fileName.endsWith('old-POLICY.pdf') && d.categoryLabel === 'Policy documents'), beforeView.map((d: Json) => d.categoryLabel));
    const filed = await fileUncategorisedDocuments(prisma);
    const after = await prisma.taskDocument.findMany({ where: { id: { in: oldDocs.map((d) => d.id) } } });
    const codeOf = new Map((await prisma.deskDocumentCategory.findMany()).map((c) => [c.id, c.code]));
    ok('each is filed under the category of the same name', filed >= 4 && after.every((d) => d.categoryId && codeOf.get(d.categoryId) === d.sensitivity), after.map((d) => [d.sensitivity, d.categoryId && codeOf.get(d.categoryId)]));
    ok('…and its sensitivity is unchanged', oldDocs.every((o) => after.find((d) => d.id === o.id)?.sensitivity === o.sensitivity));
    const quotes = await byCode('QUOTES');
    await prisma.taskDocument.update({ where: { id: oldDocs[0].id }, data: { categoryId: quotes.id } });
    ok('filing again changes nothing already filed', (await fileUncategorisedDocuments(prisma)) === 0 && (await prisma.taskDocument.findUniqueOrThrow({ where: { id: oldDocs[0].id } })).categoryId === quotes.id);

    console.log('What an upload needs');
    const financial = await byCode('FINANCIAL');
    const certificates = await byCode('CERTIFICATES');
    const c1 = await classifyUpload(prisma, { categoryId: quotes.id });
    ok('a category alone: the sensitivity it suggests', c1.category.code === 'QUOTES' && c1.sensitivity === 'POLICY');
    const c2 = await classifyUpload(prisma, { categoryId: quotes.id, sensitivity: 'PERSONAL' });
    ok('a category and a sensitivity: the one chosen', c2.category.code === 'QUOTES' && c2.sensitivity === 'PERSONAL');
    const c3 = await classifyUpload(prisma, { sensitivity: 'FINANCIAL' });
    ok('a form from before categories (a sensitivity only): the category of the same name', c3.category.id === financial.id && c3.sensitivity === 'FINANCIAL');
    ok('blank values count as not given', (await classifyUpload(prisma, { categoryId: certificates.id, sensitivity: '' })).sensitivity === 'GENERAL');
    ok('neither: refused, asking what kind of document it is', (await refusal(() => classifyUpload(prisma, {})))?.code === 'NO_CATEGORY'
      && (await refusal(() => classifyUpload(prisma, { categoryId: '', sensitivity: null })))?.code === 'NO_CATEGORY');
    ok('a category that doesn\'t exist, or isn\'t an id: refused', (await refusal(() => classifyUpload(prisma, { categoryId: '5f0000000000000000000000' })))?.code === 'NO_CATEGORY'
      && (await refusal(() => classifyUpload(prisma, { categoryId: 'GENERAL' })))?.code === 'NO_CATEGORY' && (await refusal(() => classifyUpload(prisma, { categoryId: { $ne: null } })))?.code === 'NO_CATEGORY');
    ok('a sensitivity that doesn\'t exist: refused', (await refusal(() => classifyUpload(prisma, { categoryId: quotes.id, sensitivity: 'SECRET' })))?.code === 'NO_SENSITIVITY'
      && (await refusal(() => classifyUpload(prisma, { sensitivity: 'secret' })))?.status === 400);

    console.log('Attaching');
    const store = memoryStore();
    const add = (s: DeskScope, input: { categoryId?: unknown; sensitivity?: unknown; fileName?: string }) =>
      addTaskDocument(prisma, s, task.id, { fileName: `${TAG}.pdf`, bytes: PDF, ...input }, { ip: '10.0.0.1', userAgent: 'verify' }, store);
    const fromAgency = await add(sAdmin, { categoryId: quotes.id, fileName: `${TAG}-quote.pdf` }) as Json;
    const stored = await prisma.taskDocument.findUniqueOrThrow({ where: { id: fromAgency.id } });
    ok('the agency attaches a quote: filed under Quotes, a policy document', stored.categoryId === quotes.id && stored.sensitivity === 'POLICY', stored);
    const ev = await prisma.taskEvent.findFirst({ where: { taskId: task.id, kind: 'DOCUMENT_ADDED' }, orderBy: { createdAt: 'desc' } });
    const au = await prisma.deskAuditLog.findFirst({ where: { entityId: stored.id, action: 'document.uploaded' } });
    ok('the history and the audit name the category', (ev?.metadata as Json)?.category === 'QUOTES' && (au?.metadata as Json)?.category === 'QUOTES', [ev?.metadata, au?.metadata]);
    ok('a VA can\'t file a financial document: the category\'s suggestion is checked like any sensitivity', (await refusal(() => add(sVa, { categoryId: financial.id })))?.code === 'SENSITIVITY_NOT_HELD');
    ok('…nor a quote they mark personal', (await refusal(() => add(sVa, { categoryId: quotes.id, sensitivity: 'PERSONAL' })))?.code === 'SENSITIVITY_NOT_HELD');
    const vaCert = await add(sVa, { categoryId: certificates.id, fileName: `${TAG}-cert.pdf` }) as Json;
    ok('…but a certificate, yes', (await prisma.taskDocument.findUniqueOrThrow({ where: { id: vaCert.id } })).sensitivity === 'GENERAL');
    const amFin = await add(sAm, { categoryId: quotes.id, sensitivity: 'FINANCIAL', fileName: `${TAG}-quote-fin.pdf` }) as Json;
    ok('the AM marks a quote financial: it stays a quote, closed like any financial file', (await prisma.taskDocument.findUniqueOrThrow({ where: { id: amFin.id } })).sensitivity === 'FINANCIAL');
    const vaView = (await getTaskDetail(prisma, sVa, task.id) as Json).documents;
    ok('who can see it depends on the sensitivity alone: the VA doesn\'t see the financial quote', !vaView.some((d: Json) => d.id === amFin.id) && vaView.some((d: Json) => d.id === fromAgency.id));
    ok('no category: refused before anything is stored', (await refusal(() => add(sAdmin, {})))?.code === 'NO_CATEGORY');

    console.log('Shown on the request and the account');
    const opsDocs = (await getTaskDetail(prisma, sOps, task.id) as Json).documents;
    const shown = (id: string) => opsDocs.find((d: Json) => d.id === id);
    ok('the request lists each file\'s category and sensitivity', shown(fromAgency.id)?.categoryLabel === 'Quotes' && shown(fromAgency.id)?.sensitivityLabel === 'Policy documents'
      && shown(amFin.id)?.categoryLabel === 'Quotes' && shown(amFin.id)?.sensitivityLabel === 'Financial', shown(fromAgency.id));
    const agencyDocs = (await getTaskDetail(prisma, sAdmin, task.id) as Json).documents;
    ok('the agency sees the category of the files shared with it', agencyDocs.find((d: Json) => d.id === fromAgency.id)?.categoryLabel === 'Quotes');
    const overview = await getInsuredOverview(prisma, sOps, acme.id) as Json;
    const row = overview.documents.rows.find((d: Json) => d.id === fromAgency.id);
    ok('the account page lists the category, and the sensitivity', row?.categoryLabel === 'Quotes' && row?.sensitivityLabel === 'Policy documents', row);

    console.log('Administering them');
    ok('the COO (and Super Admin) may; the Director of Virtual Operations, an AM, a VA or the agency may not',
      Array.isArray((await getCategorySetup(prisma, sOps)).categories)
      && (await Promise.all([sDvo, sAm, sVa, sAdmin].map((s) => refusal(() => getCategorySetup(prisma, s))))).every((r) => r?.status === 403));
    const setup = await getCategorySetup(prisma, sOps);
    const quotesRow = setup.categories.find((c) => c.code === 'QUOTES')!;
    ok('every category with its suggestion and how many files it holds', quotesRow.files >= 3 && quotesRow.sensitivityLabel === 'Policy documents' && quotesRow.isSystem && setup.sensitivities.length === 4, quotesRow);
    const save = (input: Record<string, unknown>, s: DeskScope = sOps) => saveDocumentCategory(prisma, s, input, { ip: '10.0.0.2', userAgent: 'verify' });
    const why = async (input: Record<string, unknown>) => (await refusal(() => save(input)))?.message ?? 'saved';
    ok('a name is needed, up to 60 characters', /Enter a name/.test(await why({ name: '  ', sensitivity: 'GENERAL' })) && /60 characters/.test(await why({ name: `${TAG}${'n'.repeat(60)}`, sensitivity: 'GENERAL' })));
    ok('a description up to 200 characters, and text', /200 characters/.test(await why({ name: `${TAG} D`, description: 'd'.repeat(201), sensitivity: 'GENERAL' })) && /must be text/.test(await why({ name: `${TAG} D`, description: 5, sensitivity: 'GENERAL' })));
    ok('a sensitivity it suggests', /Choose the sensitivity/.test(await why({ name: `${TAG} D` })) && /Choose the sensitivity/.test(await why({ name: `${TAG} D`, sensitivity: 'SECRET' })));
    ok('an order from 0 to 100,000', /whole number/.test(await why({ name: `${TAG} D`, sensitivity: 'GENERAL', sortOrder: -1 })) && /whole number/.test(await why({ name: `${TAG} D`, sensitivity: 'GENERAL', sortOrder: 1.5 })));
    ok('no two with the same name, whatever the case', (await refusal(() => save({ name: 'quotes', sensitivity: 'GENERAL' })))?.status === 409);
    const last = await prisma.deskDocumentCategory.findFirst({ orderBy: { sortOrder: 'desc' } });
    const { id: newId } = await save({ name: `${TAG}  Binders `, description: ' Binders from carriers. ', sensitivity: 'POLICY' });
    const created = await prisma.deskDocumentCategory.findUniqueOrThrow({ where: { id: newId } });
    ok('a new one: its name tidied, its own code, last in the list, not the client\'s', created.name === `${TAG} Binders` && created.description === 'Binders from carriers.'
      && created.code.startsWith('CUSTOM_') && created.sortOrder === (last?.sortOrder ?? 0) + 10 && !created.isSystem && created.isActive && created.updatedById === ops.id, created);
    ok('…offered when attaching straight away', (await documentCategoryChoices(prisma)).some((c) => c.id === newId));
    const createdAudit = await prisma.deskAuditLog.findFirst({ where: { entityId: newId, action: 'document_category.changed' } });
    ok('…and audited: who, from nothing to what', createdAudit?.actorId === ops.id && (createdAudit.metadata as Json).from === null && (createdAudit.metadata as Json).to.sensitivity === 'POLICY' && createdAudit.ipAddress === '10.0.0.2', createdAudit);
    const twin = await save({ name: ` ${TAG}   BINDERS `, sensitivity: 'POLICY' }).catch((e) => e);
    ok('a name differing only in case and spaces is the same name', twin instanceof DeskAccessError && twin.status === 409);
    const auditsBefore = await prisma.deskAuditLog.count({ where: { entityId: newId } });
    await save({ id: newId, name: `${TAG} Binders`, description: 'Binders from carriers.', sensitivity: 'POLICY' });
    ok('saving without a change writes nothing', (await prisma.deskAuditLog.count({ where: { entityId: newId } })) === auditsBefore);

    // Renaming and changing the suggestion: files keep their sensitivity.
    const binderDoc = await add(sOps, { categoryId: newId, fileName: `${TAG}-binder.pdf` }) as Json;
    await save({ id: newId, name: `${TAG} Carrier Binders`, sensitivity: 'FINANCIAL' });
    const binderNow = await prisma.taskDocument.findUniqueOrThrow({ where: { id: binderDoc.id } });
    ok('rename it and change its suggestion: the file shows the new name, keeps its sensitivity', binderNow.sensitivity === 'POLICY'
      && (await categoryNames(prisma, [newId])).get(newId) === `${TAG} Carrier Binders`
      && (await getTaskDetail(prisma, sOps, task.id) as Json).documents.find((d: Json) => d.id === binderDoc.id)?.categoryLabel === `${TAG} Carrier Binders`);
    const editAudit = await prisma.deskAuditLog.findFirst({ where: { entityId: newId, action: 'document_category.changed' }, orderBy: { createdAt: 'desc' } });
    ok('…audited from and to', (editAudit?.metadata as Json)?.from?.sensitivity === 'POLICY' && (editAudit?.metadata as Json)?.to?.sensitivity === 'FINANCIAL'
      && (editAudit?.metadata as Json)?.to?.name === `${TAG} Carrier Binders`);
    ok('…new files take the new suggestion', (await classifyUpload(prisma, { categoryId: newId })).sensitivity === 'FINANCIAL');
    ok('an unknown or malformed id: not found', (await refusal(() => save({ id: '5f0000000000000000000000', name: 'x', sensitivity: 'GENERAL' })))?.status === 404
      && (await refusal(() => save({ id: 'nope', name: 'x', sensitivity: 'GENERAL' })))?.status === 404);
    ok('the Director of Virtual Operations can\'t save one', (await refusal(() => save({ name: `${TAG} X`, sensitivity: 'GENERAL' }, sDvo)))?.status === 403);

    console.log('Switching one off');
    const toggle = (id: unknown, on: unknown, s: DeskScope = sOps) => setDocumentCategoryActive(prisma, s, id, on, {});
    await toggle(newId, false);
    ok('off: not offered for new files', !(await documentCategoryChoices(prisma)).some((c) => c.id === newId));
    ok('…a file can\'t be attached to it', (await refusal(() => add(sOps, { categoryId: newId })))?.code === 'NO_CATEGORY');
    ok('…files already in it keep it, and its name', (await prisma.taskDocument.findUniqueOrThrow({ where: { id: binderDoc.id } })).categoryId === newId
      && (await getTaskDetail(prisma, sOps, task.id) as Json).documents.find((d: Json) => d.id === binderDoc.id)?.categoryLabel === `${TAG} Carrier Binders`);
    ok('…still listed for administrators, marked off', (await getCategorySetup(prisma, sOps)).categories.some((c) => c.id === newId && !c.isActive));
    const offAudit = await prisma.deskAuditLog.findFirst({ where: { entityId: newId }, orderBy: { createdAt: 'desc' } });
    ok('…audited', (offAudit?.metadata as Json)?.from?.isActive === true && (offAudit?.metadata as Json)?.to?.isActive === false);
    const auditsOff = await prisma.deskAuditLog.count({ where: { entityId: newId } });
    await toggle(newId, false);
    ok('switching off what is off changes nothing', (await prisma.deskAuditLog.count({ where: { entityId: newId } })) === auditsOff);
    ok('on or off only; an unknown id: not found; the Director: refused', (await refusal(() => toggle(newId, 'yes')))?.status === 400
      && (await refusal(() => toggle('5f0000000000000000000000', true)))?.status === 404 && (await refusal(() => toggle(newId, true, sDvo)))?.status === 403);
    await toggle(newId, true);
    ok('back on: offered again', (await documentCategoryChoices(prisma)).some((c) => c.id === newId));

    {
      console.log('The eleven themselves');
      const loss = await byCode('LOSS_RUNS');
      await toggle(loss.id, false);
      ok('a category of the client\'s switched off stays off when the seed runs again', (await ensureDocumentCategories(prisma)).length === 0 && !(await byCode('LOSS_RUNS')).isActive);
      ok('…and a form from before categories can\'t use a switched-off one', (await refusal(() => classifyUpload(prisma, { sensitivity: 'GENERAL' }))) === null);
      const general = await byCode('GENERAL');
      await toggle(general.id, false);
      ok('…the same-named category switched off: a sensitivity alone is refused', (await refusal(() => classifyUpload(prisma, { sensitivity: 'GENERAL' })))?.code === 'NO_CATEGORY');
      const inUse = await prisma.taskDocument.count({ where: { categoryId: (await byCode('AGENCY_INTERNAL')).id } });
      if (!inUse) {
        await prisma.deskDocumentCategory.delete({ where: { code: 'AGENCY_INTERNAL' } });
        ok('one of the eleven missing: the seed brings it back', (await ensureDocumentCategories(prisma)).join() === 'AGENCY_INTERNAL' && (await byCode('AGENCY_INTERNAL')).isSystem);
      }
      const onIds = (await prisma.deskDocumentCategory.findMany({ where: { isActive: true } })).map((c) => c.id);
      await prisma.deskDocumentCategory.updateMany({ where: { id: { in: onIds.slice(1) } }, data: { isActive: false } });
      ok('the last one on can\'t be switched off', (await refusal(() => toggle(onIds[0], false)))?.status === 409);
      const count = await prisma.deskDocumentCategory.count();
      await prisma.deskDocumentCategory.createMany({ data: Array.from({ length: Math.max(0, CATEGORY_MAX - count) }, (_, i) => ({ code: `${TAG}_FILL_${i}`, name: `${TAG} fill ${i}`, sensitivity: 'GENERAL' as const })) });
      ok(`up to ${CATEGORY_MAX} categories`, (await refusal(() => save({ name: `${TAG} one too many`, sensitivity: 'GENERAL' })))?.status === 409);
      // Back as they were for what follows.
      await prisma.deskDocumentCategory.deleteMany({ where: { code: { startsWith: `${TAG}_FILL_` } } });
      await prisma.deskDocumentCategory.updateMany({ where: { id: { in: [newId, ...savedCategories.filter((c) => c.isActive).map((c) => c.id)] } }, data: { isActive: true } });
    }

    console.log('The routes');
    const [tOps, tDvo, tVa, tAdmin] = await Promise.all([createSession(ops.id), createSession(dvo.id), createSession(va.id), createSession(admin.id)]);
    const req = (url: string, method: string, token: string | null, body?: unknown) => new NextRequest(`http://localhost${url}`, {
      method, headers: { ...(token ? { cookie: `session_token=${token}` } : {}), 'content-type': 'application/json' }, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    });
    const choices = await choicesGet(req('/api/desk/document-categories', 'GET', tVa));
    const choiceList = ((await choices.json()) as Json).categories;
    ok('the choices: for anyone who may attach files (a VA, the agency); 401 signed out', choices.status === 200 && choiceList.some((c: Json) => c.id === quotes.id && c.sensitivity === 'POLICY')
      && (await choicesGet(req('/api/desk/document-categories', 'GET', tAdmin))).status === 200 && (await choicesGet(req('/api/desk/document-categories', 'GET', null))).status === 401,
      [choices.status, choiceList?.length, (await choicesGet(req('/api/desk/document-categories', 'GET', tAdmin))).status]);
    const A_URL = '/api/desk/admin/document-categories';
    ok('the administration: 200 for the COO; 403 for the Director, a VA, the agency; 401 signed out', (await adminGet(req(A_URL, 'GET', tOps))).status === 200
      && (await adminGet(req(A_URL, 'GET', tDvo))).status === 403 && (await adminGet(req(A_URL, 'GET', tVa))).status === 403
      && (await adminGet(req(A_URL, 'GET', tAdmin))).status === 403 && (await adminGet(req(A_URL, 'GET', null))).status === 401);
    const posted = await adminPost(req(A_URL, 'POST', tOps, { id: newId, description: 'Carrier binders.' }));
    ok('saving through the route', posted.status === 200 && (await prisma.deskDocumentCategory.findUniqueOrThrow({ where: { id: newId } })).description === 'Carrier binders.');
    ok('a bad body: 400; the Director: 403', (await adminPost(req(A_URL, 'POST', tOps, '[]'))).status === 400 && (await adminPost(req(A_URL, 'POST', tOps, 'not json'))).status === 400
      && (await adminPost(req(A_URL, 'POST', tDvo, { name: `${TAG} Y`, sensitivity: 'GENERAL' }))).status === 403);
    ok('switching through the route', (await adminPatch(req(A_URL, 'PATCH', tOps, { id: newId, isActive: false }))).status === 200
      && !(await prisma.deskDocumentCategory.findUniqueOrThrow({ where: { id: newId } })).isActive && (await adminPatch(req(A_URL, 'PATCH', tDvo, { id: newId, isActive: true }))).status === 403);
    const denied = await prisma.deskAuditLog.findFirst({ where: { actorId: dvo.id, action: 'access.denied' } });
    ok('a refusal is audited', (denied?.metadata as Json)?.path === A_URL);

    console.log('The screens');
    const classifier = read('app/components/desk/documents/DocumentClassifier.tsx');
    ok('one classifier: a category, then its suggested sensitivity, which may be changed', classifier.includes('`${testId}-category`') && classifier.includes('`${testId}-sensitivity`')
      && classifier.includes('sensitivity: next ? next.sensitivity : \'\'') && classifier.includes("fetch('/api/desk/document-categories')"));
    ok('…it says the sensitivity decides who can open the file', classifier.includes('Who can open the file depends on its sensitivity.'));
    for (const [file, id] of [['app/components/desk/workspace/TaskWorkspace.tsx', 'desk-task-upload'], ['app/components/desk/tracker/AgencyRequest.tsx', 'desk-request-upload'], ['app/components/desk/requests/RequestForm.tsx', 'desk-request-file']] as const) {
      const src = read(file);
      ok(`${file.split('/').pop()}: uses it, and sends both`, src.includes('<DocumentClassifier') && src.includes(`testId="${id}"`) && src.includes('appendClassification('));
    }
    ok('the upload route reads the category', read('app/api/desk/tasks/[id]/documents/route.ts').includes("categoryId: form.get('categoryId') ?? undefined"));
    ok('the account page shows the category, and the sensitivity when it differs', read('app/components/desk/accounts/AccountDetail.tsx').includes('{d.categoryLabel}{d.sensitivityLabel !== d.categoryLabel'));
    const editor = read('app/components/desk/admin/DocumentCategoryEditor.tsx');
    ok('the editor: list, edit, switch off, add, reorder', ['desk-document-categories', 'desk-document-category-edit', 'desk-document-category-toggle', 'desk-document-category-add', 'desk-document-category-form-sensitivity'].every((t) => editor.includes(`"${t}"`)) && editor.includes('Move ${c.name} up'));
    ok('…it says only the sensitivity decides access, and files keep theirs', editor.includes('Who can open a file depends only on its sensitivity') && editor.includes('Files already attached keep their sensitivity.'));
    const page = read('app/(main)/super-admin/desk/document-categories/page.tsx');
    ok('the page checks access on the server', page.includes("deskPageAccess('ADMIN', '/super-admin/desk/document-categories')") && page.includes('<DocumentCategoryEditor'));
    const nav = Object.values(DESK_NAV).flat().find((i) => i.href === '/super-admin/desk/document-categories') as Json;
    ok('in the menu, for those with documents.grant', !!nav && JSON.stringify(nav).includes('documents.grant') && nav.module === 59, nav);
    ok('the seed creates them and files old documents', read('script/seed-desk.ts').includes('fileUncategorisedDocuments(prisma)') && read('lib/desk/defaults.ts').includes('ensureDocumentCategories('));
  } catch (err) {
    fail++;
    console.error(err);
  } finally {
    await wipe();
    if (LOCAL_DB && savedCategories) {
      // Put the eleven (and anything else that was there) back as they were.
      await prisma.deskDocumentCategory.deleteMany({ where: { id: { notIn: savedCategories.map((c) => c.id) } } });
      for (const { id, ...c } of savedCategories) await prisma.deskDocumentCategory.upsert({ where: { id }, create: { id, ...c }, update: c });
    }
    const leftUsers = await prisma.user.count({ where: { email: { startsWith: TAG } } });
    const leftTasks = await prisma.task.count({ where: { title: { startsWith: TAG } } });
    const leftDocs = await prisma.taskDocument.count({ where: { fileName: { startsWith: TAG } } });
    const leftCategories = await prisma.deskDocumentCategory.count({ where: { name: { startsWith: TAG } } });
    const leftAgencies = await prisma.agency.count({ where: { name: { startsWith: TAG } } });
    ok('nothing left behind', leftUsers + leftTasks + leftDocs + leftCategories + leftAgencies === 0, [leftUsers, leftTasks, leftDocs, leftCategories, leftAgencies]);
    if (savedCategories) {
      const now = await prisma.deskDocumentCategory.findMany();
      ok('the categories are as they were', now.length === savedCategories.length && savedCategories.every((s) => now.some((c) => c.id === s.id && c.isActive === s.isActive && c.name === s.name && c.sensitivity === s.sensitivity)));
    }
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
