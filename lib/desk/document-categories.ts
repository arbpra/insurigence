/**
 * Document categories (Module 59, client D3): what kind of document a file is,
 * separate from its sensitivity.
 *
 *  - The client's eleven are seeded: General, Policy, Financial, Personal,
 *    Quotes, Applications, Loss Runs, Certificates, Proposals, Underwriting,
 *    Agency Internal. Authorised administrators rename them, reorder them,
 *    switch them off, add more, and change the sensitivity each suggests.
 *  - **Sensitivity stays the access control.** A category only suggests one;
 *    the uploader decides it, and who may open a file still depends on its
 *    sensitivity alone (lib/desk/access.ts). Renaming a category or changing
 *    its suggestion never changes who sees a file already attached.
 *  - Every file gets a category when attached (no default). Files attached
 *    before categories are filed by the Desk seed, from their sensitivity
 *    (General → General, and so on).
 *  - Administering them needs `documents.grant` (sensitive-document
 *    administration), which the Director of Virtual Operations doesn't hold.
 *    Every change is audited, before and after.
 */
import { DocumentSensitivity, Prisma, type DeskDocumentCategory, type PrismaClient } from '@prisma/client';
import { DeskAccessError, isObjectId, type DeskScope, type GuardContext } from './access';
import { assertDeskPlatform } from './agency-setup';
import { recordAudit } from './audit';
import { SENSITIVITY_LABELS } from './need-to-know';

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

export const CATEGORY_NAME_MAX = 60;
export const CATEGORY_DESCRIPTION_MAX = 200;
export const CATEGORY_MAX = 40;
const ADMIN = ['documents.grant'] as const;
const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 };
const bad = (message: string) => new DeskAccessError(400, message);
const conflict = (message: string) => new DeskAccessError(409, message);
const notFound = () => new DeskAccessError(404, 'Not found');
const CHANGED_ELSEWHERE = 'Someone else just changed this. Reload and try again.';

/**
 * The client's eleven, with the sensitivity each suggests. The first four
 * match the four sensitivities, so documents attached before categories are
 * filed under the category of the same name.
 */
export const DEFAULT_DOCUMENT_CATEGORIES: readonly { code: string; name: string; description: string; sensitivity: DocumentSensitivity }[] = [
  { code: 'GENERAL', name: 'General', description: 'Forms, letters and emails.', sensitivity: 'GENERAL' },
  { code: 'POLICY', name: 'Policy', description: 'Policies, declarations pages and endorsements.', sensitivity: 'POLICY' },
  { code: 'FINANCIAL', name: 'Financial', description: 'Bank details, payments, tax returns or financial statements.', sensitivity: 'FINANCIAL' },
  { code: 'PERSONAL', name: 'Personal', description: "Social Security numbers, dates of birth, driver's licenses or medical details.", sensitivity: 'PERSONAL' },
  { code: 'QUOTES', name: 'Quotes', description: 'Carrier quotes and indications.', sensitivity: 'POLICY' },
  { code: 'APPLICATIONS', name: 'Applications', description: 'Completed applications and ACORD forms.', sensitivity: 'POLICY' },
  { code: 'LOSS_RUNS', name: 'Loss Runs', description: 'Loss runs and claims history.', sensitivity: 'POLICY' },
  { code: 'CERTIFICATES', name: 'Certificates', description: 'Certificates of insurance and evidence of coverage.', sensitivity: 'GENERAL' },
  { code: 'PROPOSALS', name: 'Proposals', description: 'Proposals and coverage comparisons for the insured.', sensitivity: 'POLICY' },
  { code: 'UNDERWRITING', name: 'Underwriting', description: 'Underwriting information, inspections and supplemental questions.', sensitivity: 'POLICY' },
  { code: 'AGENCY_INTERNAL', name: 'Agency Internal', description: "The agency's own working documents.", sensitivity: 'GENERAL' },
];

const isSensitivity = (v: unknown): v is DocumentSensitivity => typeof v === 'string' && (Object.values(DocumentSensitivity) as string[]).includes(v);
const ORDER = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];

/** Creates any of the eleven that are missing. Returns the codes created. A category switched off stays off. */
export async function ensureDocumentCategories(db: Db): Promise<string[]> {
  const existing = new Set((await db.deskDocumentCategory.findMany({ select: { code: true } })).map((c) => c.code));
  const created: string[] = [];
  for (const [i, c] of DEFAULT_DOCUMENT_CATEGORIES.entries()) {
    if (existing.has(c.code)) continue;
    try {
      await db.deskDocumentCategory.create({ data: { ...c, sortOrder: (i + 1) * 10, isSystem: true } });
      created.push(c.code);
    } catch (err) {
      // Another seed made it a moment ago.
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    }
  }
  return created;
}

/**
 * Files every document attached before categories under the category of its
 * sensitivity (General → General…). Run by the Desk seed; safe to repeat.
 * Returns how many were filed.
 */
export async function fileUncategorisedDocuments(db: Db): Promise<number> {
  const byCode = new Map((await db.deskDocumentCategory.findMany({ where: { code: { in: [...Object.values(DocumentSensitivity)] } }, select: { id: true, code: true } })).map((c) => [c.code, c.id]));
  let filed = 0;
  for (const s of Object.values(DocumentSensitivity)) {
    const categoryId = byCode.get(s);
    if (!categoryId) continue;
    const { count } = await db.taskDocument.updateMany({
      where: { sensitivity: s, OR: [{ categoryId: null }, { categoryId: { isSet: false } }] },
      data: { categoryId },
    });
    filed += count;
  }
  return filed;
}

export interface CategoryChoice { id: string; name: string; description: string | null; sensitivity: DocumentSensitivity; sensitivityLabel: string }
const choice = (c: DeskDocumentCategory): CategoryChoice => ({ id: c.id, name: c.name, description: c.description, sensitivity: c.sensitivity, sensitivityLabel: SENSITIVITY_LABELS[c.sensitivity] });

/** The categories offered when attaching a file, in order. Anyone who may attach files sees them. */
export async function documentCategoryChoices(db: Db): Promise<CategoryChoice[]> {
  return (await db.deskDocumentCategory.findMany({ where: { isActive: true }, orderBy: ORDER })).map(choice);
}

/** Every category's name, for showing files (switched-off ones included). */
export async function categoryNames(db: Db, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  if (!unique.length) return new Map();
  const rows = await db.deskDocumentCategory.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * The category and sensitivity of a file being attached. `categoryId` is
 * required; the sensitivity defaults to the category's suggestion. A form from
 * before categories sends only a sensitivity: its file goes under the
 * category of the same name.
 */
export async function classifyUpload(db: Db, input: { categoryId?: unknown; sensitivity?: unknown }): Promise<{ category: Pick<DeskDocumentCategory, 'id' | 'code' | 'name'>; sensitivity: DocumentSensitivity }> {
  const given = input.sensitivity === undefined || input.sensitivity === null || input.sensitivity === '' ? null : input.sensitivity;
  if (given !== null && !isSensitivity(given)) throw new DeskAccessError(400, 'Choose how sensitive this document is.', 'NO_SENSITIVITY');
  const id = input.categoryId === undefined || input.categoryId === null || input.categoryId === '' ? null : input.categoryId;
  let category: DeskDocumentCategory | null;
  if (id !== null) {
    category = isObjectId(id) ? await db.deskDocumentCategory.findUnique({ where: { id } }) : null;
    if (!category || !category.isActive) throw new DeskAccessError(400, 'Choose what kind of document this is.', 'NO_CATEGORY');
  } else {
    if (given === null) throw new DeskAccessError(400, 'Choose what kind of document this is.', 'NO_CATEGORY');
    category = await db.deskDocumentCategory.findFirst({ where: { code: given, isActive: true } });
    if (!category) throw new DeskAccessError(400, 'Choose what kind of document this is.', 'NO_CATEGORY');
  }
  return { category: { id: category.id, code: category.code, name: category.name }, sensitivity: (given as DocumentSensitivity | null) ?? category.sensitivity };
}

// ── Administration ──

async function inTransaction<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await db.$transaction(fn, TX_OPTIONS);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && (err.code === 'P2034' || err.code === 'P2002')) throw conflict(CHANGED_ELSEWHERE);
    throw err;
  }
}

/** Every category (on and off), with how many files each holds, and the sensitivities to suggest. */
export async function getCategorySetup(db: Db, scope: DeskScope) {
  assertDeskPlatform(scope, ADMIN);
  const [rows, counts] = await Promise.all([
    db.deskDocumentCategory.findMany({ orderBy: ORDER }),
    db.taskDocument.groupBy({ by: ['categoryId'], _count: { _all: true }, where: { OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }] } }),
  ]);
  const files = new Map(counts.map((c) => [c.categoryId, c._count._all]));
  return {
    sensitivities: (Object.keys(SENSITIVITY_LABELS) as DocumentSensitivity[]).map((s) => ({ value: s, label: SENSITIVITY_LABELS[s] })),
    categories: rows.map((c) => ({ ...choice(c), code: c.code, sortOrder: c.sortOrder, isActive: c.isActive, isSystem: c.isSystem, files: files.get(c.id) ?? 0 })),
  };
}

export interface CategoryInput { id?: unknown; name?: unknown; description?: unknown; sensitivity?: unknown; sortOrder?: unknown }
type Values = { name: string; description: string | null; sensitivity: DocumentSensitivity; sortOrder: number };
const describe = (c: Values) => ({ name: c.name, description: c.description, sensitivity: c.sensitivity, sortOrder: c.sortOrder });

function parse(input: CategoryInput, current?: Values): Values {
  const name = input.name === undefined && current ? current.name : input.name;
  if (typeof name !== 'string' || !name.trim()) throw bad('Enter a name for the category.');
  if (name.trim().length > CATEGORY_NAME_MAX) throw bad(`Keep the name to ${CATEGORY_NAME_MAX} characters.`);
  const rawDescription = input.description === undefined && current ? current.description : input.description;
  if (rawDescription !== null && rawDescription !== undefined && typeof rawDescription !== 'string') throw bad('The description must be text.');
  const description = typeof rawDescription === 'string' && rawDescription.trim() ? rawDescription.trim() : null;
  if (description && description.length > CATEGORY_DESCRIPTION_MAX) throw bad(`Keep the description to ${CATEGORY_DESCRIPTION_MAX} characters.`);
  const sensitivity = input.sensitivity === undefined && current ? current.sensitivity : input.sensitivity;
  if (!isSensitivity(sensitivity)) throw bad('Choose the sensitivity this category suggests.');
  const sortOrder = input.sortOrder === undefined ? current?.sortOrder ?? null : input.sortOrder;
  if (sortOrder !== null && (typeof sortOrder !== 'number' || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100_000)) throw bad('The order must be a whole number from 0 to 100,000.');
  return { name: name.trim().replace(/\s+/g, ' '), description, sensitivity, sortOrder: sortOrder ?? 0 };
}

const codeFor = (name: string) => `CUSTOM_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'CATEGORY'}`;

/** Adds a category, or edits one when `id` is given. Returns its id. */
export async function saveDocumentCategory(db: Db, scope: DeskScope, input: CategoryInput, ctx: GuardContext = {}): Promise<{ id: string }> {
  assertDeskPlatform(scope, ADMIN);
  const audit = (tx: Tx, id: string, metadata: Record<string, unknown>) => recordAudit(tx, {
    actor: { id: scope.userId, role: scope.role }, action: 'document_category.changed', entityType: 'DeskDocumentCategory', entityId: id,
    metadata, ip: ctx.ip, userAgent: ctx.userAgent,
  });
  const nameTaken = async (name: string, except?: string) =>
    (await db.deskDocumentCategory.findMany({ select: { id: true, name: true } })).some((c) => c.id !== except && c.name.toLowerCase() === name.toLowerCase());

  if (input.id !== undefined) {
    if (!isObjectId(input.id)) throw notFound();
    const id = input.id;
    const current = await db.deskDocumentCategory.findUnique({ where: { id } });
    if (!current) throw notFound();
    const values = parse(input, current);
    if (JSON.stringify(describe(values)) === JSON.stringify(describe(current))) return { id };
    if (await nameTaken(values.name, id)) throw conflict(`There is already a category called ${values.name}.`);
    await inTransaction(db, async (tx) => {
      // Only if nobody saved it since it was read.
      const { count } = await tx.deskDocumentCategory.updateMany({ where: { id, updatedAt: current.updatedAt }, data: { ...values, updatedById: scope.userId } });
      if (count !== 1) throw conflict(CHANGED_ELSEWHERE);
      await audit(tx, id, { code: current.code, from: describe(current), to: describe(values) });
    });
    return { id };
  }

  const values = parse({ ...input, sortOrder: input.sortOrder ?? undefined });
  if (await db.deskDocumentCategory.count() >= CATEGORY_MAX) throw conflict(`There can be up to ${CATEGORY_MAX} categories. Switch one off or rename it instead.`);
  if (await nameTaken(values.name)) throw conflict(`There is already a category called ${values.name}.`);
  if (input.sortOrder === undefined) {
    const last = await db.deskDocumentCategory.findFirst({ orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } });
    values.sortOrder = (last?.sortOrder ?? 0) + 10;
  }
  let code = codeFor(values.name);
  if (await db.deskDocumentCategory.findUnique({ where: { code }, select: { id: true } })) code = `${code}_${Date.now().toString(36).toUpperCase()}`;
  return inTransaction(db, async (tx) => {
    const created = await tx.deskDocumentCategory.create({ data: { ...values, code, updatedById: scope.userId } });
    await audit(tx, created.id, { code, from: null, to: describe(values) });
    return { id: created.id };
  });
}

/** Switches a category off (not offered for new files; files already in it keep it) or back on. */
export async function setDocumentCategoryActive(db: Db, scope: DeskScope, id: unknown, isActive: unknown, ctx: GuardContext = {}): Promise<void> {
  assertDeskPlatform(scope, ADMIN);
  if (!isObjectId(id)) throw notFound();
  if (typeof isActive !== 'boolean') throw bad('Choose on or off.');
  const current = await db.deskDocumentCategory.findUnique({ where: { id } });
  if (!current) throw notFound();
  if (current.isActive === isActive) return;
  if (!isActive && (await db.deskDocumentCategory.count({ where: { isActive: true } })) <= 1) throw conflict('At least one category must stay on, so files can be attached.');
  await inTransaction(db, async (tx) => {
    const { count } = await tx.deskDocumentCategory.updateMany({ where: { id, isActive: current.isActive }, data: { isActive, updatedById: scope.userId } });
    if (count !== 1) throw conflict(CHANGED_ELSEWHERE);
    await recordAudit(tx, {
      actor: { id: scope.userId, role: scope.role }, action: 'document_category.changed', entityType: 'DeskDocumentCategory', entityId: id,
      metadata: { code: current.code, name: current.name, from: { isActive: current.isActive }, to: { isActive } }, ip: ctx.ip, userAgent: ctx.userAgent,
    });
  });
}
