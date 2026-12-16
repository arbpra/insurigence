/**
 * The Desk test agency (Module 67): Lakeshore Insurance Group (test), its
 * people and book, and a test Desk team in every position, for the pre-launch
 * walkthrough.
 *
 *   npm run db:seed:desk-test                     create it (refuses if it exists)
 *   npm run db:seed:desk-test -- --remove         remove it
 *   npm run db:seed:desk-test -- --reset          remove, then create again
 *   npm run db:seed:desk-test -- --files <folder> write the two AMS export files there (no database)
 *
 * Every test person signs in with one password: DESK_TEST_PASSWORD if set (at
 * least 12 characters), otherwise a random one printed at the end. Emails use
 * the reserved .invalid domain, so no email is ever sent. Remove it before real
 * agencies use The Desk on the same database (lib/desk/test-agency.ts explains why).
 */
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { prisma } from '../lib/prisma';
import { demoPassword, findDemo, removeDemo } from '../lib/desk/demo';
import { seedTestAgency, TEST_AGENCY_DOMAIN, testAgencyFiles } from '../lib/desk/test-agency';

(async () => {
  const args = process.argv.slice(2);
  const filesAt = args.indexOf('--files');
  if (filesAt >= 0) {
    const dir = args[filesAt + 1];
    if (!dir) throw new Error('Say which folder: --files <folder>');
    mkdirSync(dir, { recursive: true });
    for (const f of testAgencyFiles()) {
      writeFileSync(join(dir, f.name), f.bytes);
      console.log(`Written: ${join(dir, f.name)}`);
    }
    return;
  }
  const remove = args.includes('--remove'), reset = args.includes('--reset');
  if (remove || reset) {
    const r = await removeDemo(prisma, TEST_AGENCY_DOMAIN);
    console.log(`Test agency removed: ${r.agencies} agencies, ${r.users} people, ${r.tasks} requests, ${r.files} stored files deleted.`);
    if (remove) return;
  }
  const existing = await findDemo(prisma, TEST_AGENCY_DOMAIN);
  if (existing.agencies.length || existing.users.length) {
    console.log('The test agency is already there. Use --reset to start it again, or --remove to take it out.');
    process.exitCode = 1;
    return;
  }
  const password = process.env.DESK_TEST_PASSWORD?.trim() || demoPassword();
  process.env.DESK_EMAIL_NOTIFICATIONS = 'off';
  const { logins, agency, accounts, policies } = await seedTestAgency(prisma, { password });
  console.log(`Test agency created: ${agency.name}, ${accounts} accounts, ${policies} policies.\n`);
  console.log('Sign in with any of these, all with the same password:\n');
  for (const l of logins) console.log(`  ${l.view.padEnd(32)} ${l.who.padEnd(18)} ${l.email}`);
  console.log(`\n  Password: ${process.env.DESK_TEST_PASSWORD?.trim() ? '(DESK_TEST_PASSWORD)' : password}`);
  console.log(`\nThe AMS export files to import are in samples/desk/. All test records use the ${TEST_AGENCY_DOMAIN} domain. Remove with --remove.`);
})()
  .catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
