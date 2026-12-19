/**
 * The Desk, Module 67: the test agency and its AMS export files.
 *
 * Seeds the test agency on a temporary domain of its own and checks the
 * agency, its people, the Desk team in every position with its reporting
 * lines, the book, the plan, overage settings and classifications; that each
 * person signs in to what they should; that both files import through the real
 * import pipeline as the agency's Owner / Admin, with the expected problems;
 * and that removal takes everything, the records added since Module 45 too.
 * Run with:  npx tsx script/verify-desk-test-agency.ts
 */
import 'dotenv/config';
import { readFileSync, existsSync } from 'fs';
import { prisma } from '../lib/prisma';
import { verifyPassword } from '../lib/auth';
import { isUndeliverableAddress } from '../lib/email/send';
import { resolveDeskScope } from '../lib/desk/access';
import { findDemo, removeDemo } from '../lib/desk/demo';
import { commitImport, getImportPreview } from '../lib/desk/import-commit';
import { getImportMapping, saveImportMapping, setImportHeaderRow, stageImport } from '../lib/desk/imports';
import { createTask } from '../lib/desk/tasks';
import type { DocumentStore } from '../lib/desk/task-documents';
import { NextRequest } from 'next/server';
import { createSession } from '../lib/auth';
import { addMissingCommercialGlForms } from '../lib/defaultIntakeForm';
import { POST as submitIntake } from '../app/api/intake/submit/route';
import { POST as createAgencyRoute } from '../app/api/super-admin/agencies/route';
import { getTaskDetail } from '../lib/desk/task-api';
import { HAWKSOFT_ROWS, EPIC_ROWS, TEST_AGENCY_DOMAIN, TEST_AGENCY_NAME, TEST_BOOK, TEST_FILE_FACTS, seedTestAgency, testAgencyFiles } from '../lib/desk/test-agency';

let pass = 0, fail = 0;
const ok = (n: string, c: boolean, detail?: unknown) => {
  c ? pass++ : fail++;
  console.log(`  ${c ? '✓' : '✗'} ${n}${!c && detail !== undefined ? `  → ${JSON.stringify(detail)}` : ''}`);
  if (!c && process.env.FAIL_FAST) throw new Error(`stopped at: ${n}`);
};
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const TAG = `m67test${Date.now()}`;
const DOMAIN = `${TAG}.invalid`;
const PASSWORD = 'Lakeshore-walkthrough-2027';
const DAY = 86_400_000;
const CTX = { ip: '10.0.0.67', userAgent: 'verify-test-agency' };
const read = (p: string) => readFileSync(p, 'utf8');
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

(async () => {
  try {
    console.log('The files');
    const files = testAgencyFiles();
    const again = testAgencyFiles();
    ok('two files: a CSV and an Excel workbook', files.length === 2 && files[0].name.endsWith('.csv') && files[1].name.endsWith('.xlsx'));
    ok('the same every time', files.every((f, i) => same(f.bytes, again[i].bytes)));
    ok('the copies in samples/desk/ match the code', files.every((f) => existsSync(`samples/desk/${f.name}`) && same(new Uint8Array(readFileSync(`samples/desk/${f.name}`)), f.bytes)));
    const csv = new TextDecoder().decode(files[0].bytes);
    ok('the CSV: a header and one line per policy', csv.trim().split('\r\n').length === EPIC_ROWS.length + 1);
    ok('fictional addresses only (reserved .example domains)', EPIC_ROWS.every((r) => r[7].endsWith('.example')));

    console.log('Seeding');
    await ensureClean();
    ok('a short password is refused', await refuses(() => seedTestAgency(prisma, { password: 'short', domain: DOMAIN })));
    ok('…and creates nothing', (await findDemo(prisma, DOMAIN)).users.length === 0);
    const seeded = await seedTestAgency(prisma, { password: PASSWORD, domain: DOMAIN });
    ok('created: one agency, 24 accounts, 40 policies', seeded.agency.name === TEST_AGENCY_NAME && seeded.accounts === 24 && seeded.policies === 40 && TEST_BOOK.length === 24);
    const second = await seedTestAgency(prisma, { password: PASSWORD, domain: DOMAIN }).then(() => '', (e: Error) => e.message);
    ok('a second time is refused, saying why, and nothing more is created', second.includes('already exists') && (await findDemo(prisma, DOMAIN)).users.length === 13
      && (await prisma.agency.count({ where: { name: TEST_AGENCY_NAME, primaryEmail: { endsWith: DOMAIN } } })) === 1, second);
    const found = await findDemo(prisma, DOMAIN);
    ok('13 sign-ins: 9 Desk staff and 4 agency people, all on the domain', seeded.logins.length === 13 && found.users.length === 13 && found.agencies.length === 1);
    ok('no email can reach any of them', seeded.logins.every((l) => isUndeliverableAddress(l.email)));
    const users = await prisma.user.findMany({ where: { email: { endsWith: `@${DOMAIN}` } } });
    ok('each signs in with the password', (await Promise.all(users.map((u) => verifyPassword(PASSWORD, u.passwordHash ?? '')))).every(Boolean) && users.every((u) => u.isActive && !u.mustChangePassword));
    const by = (local: string) => users.find((u) => u.email === `${local}@${DOMAIN}`)!;
    const agencyId = seeded.agency.id;
    const agency = await prisma.agency.findUniqueOrThrow({ where: { id: agencyId } });
    ok('the agency is on The Desk, with Applied Epic', agency.deskEnabled && agency.amsSystem === 'APPLIED_EPIC');

    console.log('The Desk team');
    const holders = await prisma.deskPositionHolder.findMany({ where: { userId: { in: users.map((u) => u.id) } }, include: { position: { select: { code: true } } } });
    const codesOf = (local: string) => holders.filter((h) => h.userId === by(local).id).map((h) => h.position.code).sort().join();
    ok('one person in every position', codesOf('avery.coo') === 'COO' && codesOf('morgan.dao') === 'DIRECTOR_AGENCY_OPS' && codesOf('renee.sam') === 'SENIOR_AM' && codesOf('theo.am') === 'AM'
      && codesOf('jordan.dvo') === 'DIRECTOR_VIRTUAL_OPS' && codesOf('sofia.lead') === 'POD_LEADER,VA' && ['eli.va', 'maya.va', 'kai.va'].every((v) => codesOf(v) === 'VA'));
    const lines = await prisma.deskReportingLine.findMany({ where: { userId: { in: users.map((u) => u.id) } } });
    const managerOf = (local: string) => users.find((u) => u.id === lines.find((l) => l.userId === by(local).id)?.managerId)?.email.split('@')[0];
    ok('reporting lines as the client described them', managerOf('morgan.dao') === 'avery.coo' && managerOf('renee.sam') === 'morgan.dao' && managerOf('theo.am') === 'renee.sam'
      && managerOf('jordan.dvo') === 'avery.coo' && managerOf('sofia.lead') === 'jordan.dvo' && ['eli.va', 'maya.va', 'kai.va'].every((v) => managerOf(v) === 'sofia.lead') && !managerOf('avery.coo'));
    const scope = (local: string) => resolveDeskScope(prisma, by(local).id);
    const perms = async (local: string) => new Set((await scope(local) as Json).permissions as string[]);
    ok('charges: approved by the COO, the Director of Agency Operations and the Senior AM, not the AM or a VA',
      (await perms('avery.coo')).has('charges.approve') && (await perms('morgan.dao')).has('charges.approve') && (await perms('renee.sam')).has('charges.approve')
      && !(await perms('theo.am')).has('charges.approve') && !(await perms('eli.va')).has('charges.approve'));
    ok('the Director of Virtual Operations has no billing authority', !(await perms('jordan.dvo')).has('charges.approve') && !(await perms('jordan.dvo')).has('charges.price'));
    const assignment = await prisma.agencyDeskAssignment.findUniqueOrThrow({ where: { agencyId } });
    ok('the Account Manager looks after it, the Senior AM is the backup', assignment.primaryAmId === by('theo.am').id && assignment.backupAmId === by('renee.sam').id);
    const access = await prisma.agencyPodAccess.findMany({ where: { agencyId } });
    ok('the agency authorises the test team by name, never whole pods', access.length === 7 && access.every((a) => !!a.userId));

    console.log('The plan, settings and book');
    const plan = await prisma.agencyDeskPlan.findFirst({ where: { agencyId }, include: { plan: { select: { code: true } } } });
    ok('on the Growth plan', plan?.plan.code === 'GROWTH');
    const overage = await prisma.agencyOverageSettings.findUniqueOrThrow({ where: { agencyId } });
    ok('overages need approval; standard ones within $250 a request and $1,000 a month go through', overage.requireApproval && overage.autoStandard && overage.perRequestLimitCents === 25_000 && overage.monthlyLimitCents === 100_000);
    ok('…authorised by the Owner / Admin and the CSR', overage.authoriserIds.length === 2 && overage.authoriserIds.includes(by('claire.owner').id) && overage.authoriserIds.includes(by('pat.csr').id));
    const policies = await prisma.policy.findMany({ where: { agencyId }, select: { expirationDate: true, status: true } });
    const inDays = (d: Date | null) => (d ? Math.round((d.getTime() - Date.now()) / DAY) : NaN);
    ok('one policy already lapsed, marked expired', policies.filter((p) => p.status === 'EXPIRED').length === 1 && policies.filter((p) => inDays(p.expirationDate) < 0).length === 1);
    ok('policies expiring 45–60 days out (remarketing preparation)', policies.filter((p) => inDays(p.expirationDate) >= 45 && inDays(p.expirationDate) <= 60).length >= 3);
    ok('policies expiring around 120 days out (renewal outreach)', policies.filter((p) => inDays(p.expirationDate) >= 100 && inDays(p.expirationDate) <= 130).length >= 5);
    ok('the rest through the year', policies.filter((p) => inDays(p.expirationDate) > 180).length >= 8);
    const classes = await prisma.accountClassification.findMany({ where: { agencyId } });
    ok('every account classified, all three classes used', classes.length === 24 && new Set(classes.map((c) => c.serviceClass)).size === 3);
    ok('the producers have their accounts', await prisma.insuredAssignment.count({ where: { agencyId, userId: by('dana.producer').id } }) === 8
      && await prisma.insuredAssignment.count({ where: { agencyId, userId: by('ben.producer').id } }) === 8);
    ok('no requests yet: the walkthrough files them', await prisma.task.count({ where: { agencyId } }) === 0);

    console.log('Who sees what');
    const sOwner = await scope('claire.owner');
    const maple = await prisma.insuredAccount.findFirstOrThrow({ where: { agencyId, name: 'Maple Street Bakery' } });
    const req = await createTask(prisma, sOwner, { type: 'COI', title: `${TAG} certificate`, insuredId: maple.id });
    ok('the Owner / Admin files a request; it goes to Service / AMS', !!req.podId && (await prisma.pod.findUniqueOrThrow({ where: { id: req.podId! } })).code === 'SERVICE_AMS');
    const sees = async (local: string) => { try { await getTaskDetail(prisma, await scope(local), req.id); return true; } catch { return false; } };
    ok('seen by the Service VA, the Pod Leader, the AM, the Senior AM and both Directors', (await Promise.all(['eli.va', 'sofia.lead', 'theo.am', 'renee.sam', 'morgan.dao', 'jordan.dvo', 'avery.coo'].map(sees))).every(Boolean));
    ok('not by the Renewals or New business VA', !(await sees('maya.va')) && !(await sees('kai.va')));
    ok('the producer sees it on their account, not the other producer', await sees('dana.producer') && !(await sees('ben.producer')));
    ok('the CSR sees the whole book', await sees('pat.csr'));

    console.log('The Commercial GL intake form (UAT, 19 December)');
    const forms = await prisma.intakeForm.findMany({ where: { agencyId } });
    ok('the agency has its Commercial GL form: active, private', forms.length === 1 && forms[0].lob === 'COMMERCIAL_GL' && forms[0].isActive && !forms[0].isPublic && !!forms[0].publicToken);
    const post = async (handler: (r: NextRequest) => Promise<Response>, url: string, userId: string, body: Json) => {
      const token = await createSession(userId);
      return handler(new NextRequest(`http://local.test${url}`, { method: 'POST', headers: { cookie: `session_token=${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    };
    const intake = await post(submitIntake, '/api/intake/submit', by('claire.owner').id, {
      companyName: `${TAG} Lakeside Deli`, industry: 'Restaurant', contactName: 'Sam Rivers', contactEmail: `sam@${DOMAIN}`, yearsInBusiness: 4, annualRevenue: 800000,
    });
    const lead = await prisma.lead.findFirst({ where: { agencyId } });
    ok('the Owner / Admin submits it: accepted, and a lead is made', intake.status < 300 && !!lead && (await prisma.intakeSubmission.count({ where: { agencyId } })) === 1, { status: intake.status, body: await intake.clone().text() });
    // A quote with its document stored, as if they went on to quoting.
    await prisma.quoteOption.create({ data: { agencyId, leadId: lead!.id, documentKey: `${TAG}/quote.pdf`, documentName: 'quote.pdf' } as Json });

    console.log('Importing the Epic policy list (CSV)');
    const stage = (f: { name: string; bytes: Uint8Array }) => stageImport(prisma, sOwner, { fileName: f.name, bytes: f.bytes }, CTX);
    const mapAll = async (id: string) => {
      const m = await getImportMapping(prisma, sOwner, id, CTX);
      const mapping = Object.fromEntries(m.columns.filter((c) => c.field).map((c) => [c.field!, c.column]));
      return { columns: m.columns, saved: await saveImportMapping(prisma, sOwner, id, { mapping, version: m.version }, CTX) };
    };
    const before = { accounts: await prisma.insuredAccount.count({ where: { agencyId } }), policies: await prisma.policy.count({ where: { agencyId } }) };
    const e = await stage(files[0]);
    ok('staged: every row read, the first line the column names', e.rowCount === EPIC_ROWS.length && e.headerRow === 1, { rows: e.rowCount, header: e.headerRow });
    const em = await mapAll(e.id);
    ok('every column matched automatically', em.columns.every((c) => c.field), em.columns.filter((c) => !c.field).map((c) => c.column));
    const ep = await getImportPreview(prisma, sOwner, e.id, {}, CTX);
    const ec = ep.counts;
    ok('two rows with mistakes, named: a date that isn\'t real, a status The Desk doesn\'t know', ec.errors === TEST_FILE_FACTS.epic.errors
      && ep.problems.some((p) => p.kind === 'ERROR' && p.messages.join().includes('13/45/2028')) && ep.problems.some((p) => p.kind === 'ERROR' && p.messages.join().includes('Reinstated')), ep.problems);
    ok('the policy already in the book is a duplicate', ec.duplicates === TEST_FILE_FACTS.epic.duplicates && ec.accountsExisting === 1, ec);
    ok('new accounts and policies counted', ec.accountsNew === TEST_FILE_FACTS.epic.newAccounts && ec.policiesNew === TEST_FILE_FACTS.epic.newPolicies, ec);
    ok('the unknown producer is named', JSON.stringify(ep.unmatchedProducers).includes(TEST_FILE_FACTS.epic.unknownProducer), ep.unmatchedProducers);
    const eDone = await commitImport(prisma, sOwner, e.id, { version: ep.version, expected: { accountsNew: ec.accountsNew, policiesNew: ec.policiesNew } }, CTX) as Json;
    const mid = { accounts: await prisma.insuredAccount.count({ where: { agencyId } }), policies: await prisma.policy.count({ where: { agencyId } }) };
    ok('committed: the book grows by exactly that', mid.accounts - before.accounts === ec.accountsNew && mid.policies - before.policies === ec.policiesNew, { eDone, before, mid });
    const acme = await prisma.insuredAccount.findFirstOrThrow({ where: { agencyId, name: 'Acme Welding & Fabrication' } });
    ok('…producers matched by "Last, First"', await prisma.insuredAssignment.count({ where: { insuredId: acme.id, userId: by('dana.producer').id } }) === 1);
    ok('…the cancelled and quoted policies kept with their status', (await prisma.policy.findFirst({ where: { agencyId, policyNumber: 'BOP-912080' } }))?.status === 'CANCELLED'
      && (await prisma.policy.findFirst({ where: { agencyId, policyNumber: 'AM-912071' } }))?.status === 'PENDING');
    ok('…the new auto policy added to the bakery already in the book', (await prisma.policy.findFirst({ where: { agencyId, policyNumber: 'CA-912110' } }))?.insuredId === maple.id);

    console.log('Importing the HawkSoft client export (Excel)');
    const h = await stage(files[1]);
    let hb = h;
    if (h.headerRow !== TEST_FILE_FACTS.hawksoft.headerRow) hb = await setImportHeaderRow(prisma, sOwner, h.id, { headerRow: TEST_FILE_FACTS.hawksoft.headerRow, version: h.version }, CTX);
    ok('the title block above the column names is found', h.headerRow === TEST_FILE_FACTS.hawksoft.headerRow, { headerRow: h.headerRow, confident: h.headerConfident });
    ok('every policy row read', hb.rowCount === HAWKSOFT_ROWS.length, hb.rowCount);
    const hm = await mapAll(h.id);
    ok('every column matched automatically', hm.columns.every((c) => c.field), hm.columns.filter((c) => !c.field).map((c) => c.column));
    const hp = await getImportPreview(prisma, sOwner, h.id, {}, CTX);
    ok('no problems; spreadsheet dates and amounts read', hp.counts.errors === 0 && hp.counts.duplicates === 0 && hp.counts.accountsNew === TEST_FILE_FACTS.hawksoft.accounts && hp.counts.policiesNew === HAWKSOFT_ROWS.length, hp.counts);
    await commitImport(prisma, sOwner, h.id, { version: hp.version, expected: { accountsNew: hp.counts.accountsNew, policiesNew: hp.counts.policiesNew } }, CTX);
    const solar = await prisma.policy.findFirst({ where: { agencyId, policyNumber: 'WC-930011' } });
    ok('…a date and premium as the export holds them', solar?.expirationDate?.toISOString().slice(0, 10) === '2028-03-15' && solar.premiumCents === BigInt(2_940_000));
    ok('…the agent matched by "First Last"', await prisma.insuredAssignment.count({ where: { insuredId: solar!.insuredId, userId: by('ben.producer').id } }) === 1);

    console.log('Removing');
    // Records added since Module 45 are removed with it.
    await prisma.deskInboxItem.create({ data: { recipientId: by('theo.am').id, event: 'TASK_ASSIGNED', agencyId, headline: 'h', detail: 'd', link: '/x', linkLabel: 'Open' } });
    await prisma.deskNotificationPreference.create({ data: { userId: by('theo.am').id, event: 'TASK_ASSIGNED', email: false, inApp: true } });
    await prisma.agencyCalendar.create({ data: { agencyId, useDeskHolidays: true, workDays: [] } });
    await prisma.deskLegalHold.create({ data: { agencyId, taskId: null, reason: 'test', placedById: by('avery.coo').id, liftedAt: null } });
    await prisma.deskAgencyRetention.create({ data: { agencyId, auditLogYears: 3 } });
    await prisma.deskCoverage.create({ data: { absentUserId: by('theo.am').id, coverUserId: by('renee.sam').id, startsAt: new Date(), endsAt: new Date(Date.now() + DAY) } });
    // Files in storage: one attached, one removed but kept for restoring, one already purged.
    const doc = (key: string, extra: Json = {}) => prisma.taskDocument.create({
      data: { taskId: req.id, agencyId, storageKey: key, fileName: 'f.pdf', fileSize: 10, contentType: 'application/pdf', sensitivity: 'GENERAL', ...extra },
    });
    await doc(`${TAG}/attached`);
    await doc(`${TAG}/kept`, { deletedAt: new Date(), fileKept: true });
    await doc(`${TAG}/purged`, { deletedAt: new Date(), fileKept: false, purgedAt: new Date() });
    const removedKeys: string[] = [];
    const store = (opts: { on?: boolean; fail?: boolean } = {}): DocumentStore => ({
      configured: () => opts.on !== false,
      put: async () => undefined,
      link: async () => '',
      remove: async (key) => { if (opts.fail && key.endsWith('kept')) throw new Error('store down'); removedKeys.push(key); },
    });
    const offMsg = await removeDemo(prisma, DOMAIN, store({ on: false })).then(() => '', (e: Error) => e.message);
    ok('stored files and no storage here: refused, saying why, and nothing removed', offMsg.includes('3 stored files') && (await findDemo(prisma, DOMAIN)).users.length === 13, offMsg);
    const failMsg = await removeDemo(prisma, DOMAIN, store({ fail: true })).then(() => '', (e: Error) => e.message);
    ok('a file that can\'t be deleted: refused, nothing else removed', failMsg.includes('1 of 3') && (await findDemo(prisma, DOMAIN)).agencies.length === 1
      && (await prisma.taskDocument.count({ where: { agencyId } })) === 3, failMsg);
    removedKeys.length = 0;
    const podsBefore = await prisma.pod.count();
    const removed = await removeDemo(prisma, DOMAIN, store());
    ok('removed: the agency, 13 people, the request', removed.agencies === 1 && removed.users === 13 && removed.tasks === 1, removed);
    ok('…and its files deleted from storage first: the attached, the kept and the quote document, not the one already purged', removed.files === 3
      && removedKeys.sort().join() === [`${TAG}/attached`, `${TAG}/kept`, `${TAG}/quote.pdf`].join(), removedKeys);
    const left = await Promise.all([
      prisma.insuredAccount.count({ where: { agencyId } }), prisma.policy.count({ where: { agencyId } }), prisma.importBatch.count({ where: { agencyId } }),
      prisma.accountClassification.count({ where: { agencyId } }), prisma.agencyOverageSettings.count({ where: { agencyId } }), prisma.agencyPodAccess.count({ where: { agencyId } }),
      prisma.deskPositionHolder.count({ where: { userId: { in: users.map((u) => u.id) } } }), prisma.deskReportingLine.count({ where: { userId: { in: users.map((u) => u.id) } } }),
      prisma.podMember.count({ where: { userId: { in: users.map((u) => u.id) } } }), prisma.deskInboxItem.count({ where: { agencyId } }),
      prisma.deskNotificationPreference.count({ where: { userId: { in: users.map((u) => u.id) } } }), prisma.agencyCalendar.count({ where: { agencyId } }),
      prisma.deskLegalHold.count({ where: { agencyId } }), prisma.deskAgencyRetention.count({ where: { agencyId } }),
      prisma.deskCoverage.count({ where: { absentUserId: { in: users.map((u) => u.id) } } }), prisma.deskAuditLog.count({ where: { agencyId } }),
      prisma.intakeForm.count({ where: { agencyId } }), prisma.intakeSubmission.count({ where: { agencyId } }), prisma.lead.count({ where: { agencyId } }),
      prisma.quoteOption.count({ where: { agencyId } }), prisma.activityEvent.count({ where: { agencyId } }),
    ]);
    ok('nothing of it left: book, imports, settings, positions, lines, pods, notifications, calendar, holds, covers, log, intake form, intakes, leads, quotes', left.every((n) => n === 0), left);
    ok('the real pods stay', (await prisma.pod.count()) === podsBefore);

    console.log('Every agency gets the form');
    {
      const admin = await prisma.user.create({ data: { email: `${TAG}.super@${DOMAIN}`, firstName: 'Temp', lastName: 'Admin', role: 'SUPER_ADMIN', isActive: true, mustChangePassword: false } });
      const made: string[] = [];
      try {
        const res = await post(createAgencyRoute, '/api/super-admin/agencies', admin.id, { name: `${TAG} Super Admin agency` });
        const created = (await res.json() as Json).agency;
        if (created?.id) made.push(created.id);
        ok('an agency the Super Admin creates has the Commercial GL form at once', res.status === 201 && (await prisma.intakeForm.count({ where: { agencyId: created?.id, lob: 'COMMERCIAL_GL', isActive: true } })) === 1, res.status);
        const bare = await prisma.agency.create({ data: { name: `${TAG} without a form` } });
        const off = await prisma.agency.create({ data: { name: `${TAG} form switched off` } });
        made.push(bare.id, off.id);
        await prisma.intakeForm.create({ data: { agencyId: off.id, lob: 'COMMERCIAL_GL', name: 'Old form', definition: {}, isActive: false, publicToken: `${TAG}-off` } });
        const added = await addMissingCommercialGlForms(prisma, { agencyIds: made });
        ok('the deploy step adds it to an agency without one, and only that one', added.length === 1 && added[0] === bare.name
          && (await prisma.intakeForm.count({ where: { agencyId: bare.id, isActive: true } })) === 1, added);
        ok('…leaving a form the agency switched off as it is', (await prisma.intakeForm.count({ where: { agencyId: off.id } })) === 1 && !(await prisma.intakeForm.findFirstOrThrow({ where: { agencyId: off.id } })).isActive);
        ok('…and a second run adds nothing', (await addMissingCommercialGlForms(prisma, { agencyIds: made })).length === 0);
        ok('the deploy step runs it', read('script/seed-desk.ts').includes('addMissingCommercialGlForms(prisma)'));
      } finally {
        await prisma.intakeForm.deleteMany({ where: { agencyId: { in: made } } });
        await prisma.agency.deleteMany({ where: { id: { in: made } } });
        await prisma.session.deleteMany({ where: { userId: admin.id } });
        await prisma.user.delete({ where: { id: admin.id } });
      }
    }

    console.log('The wiring');
    const pkg = JSON.parse(read('package.json'));
    ok('one command: npm run db:seed:desk-test', pkg.scripts['db:seed:desk-test'] === 'tsx script/seed-desk-test-agency.ts');
    const script = read('script/seed-desk-test-agency.ts');
    ok('…with --remove, --reset and --files, on its own domain', ['--remove', '--reset', '--files', 'TEST_AGENCY_DOMAIN'].every((s) => script.includes(s)) && TEST_AGENCY_DOMAIN === 'desk-test.invalid');
    ok('…and no email while seeding', script.includes("process.env.DESK_EMAIL_NOTIFICATIONS = 'off'"));
  } catch (err) {
    console.error(err);
    fail++;
  } finally {
    try {
      await ensureClean();
      const left = await findDemo(prisma, DOMAIN);
      ok('nothing left behind', left.agencies.length === 0 && left.users.length === 0);
    } catch (err) {
      console.error('cleanup failed', err);
      fail++;
    }
    console.log(`\n${pass} passed, ${fail} failed`);
    await prisma.$disconnect();
    process.exit(fail ? 1 : 0);
  }
})();

async function ensureClean() {
  const f = await findDemo(prisma, DOMAIN);
  if (f.agencies.length || f.users.length) await removeDemo(prisma, DOMAIN);
}

async function refuses(fn: () => Promise<unknown>): Promise<boolean> {
  try { await fn(); return false; } catch { return true; }
}
