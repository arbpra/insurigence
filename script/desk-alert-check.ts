/**
 * Runs the Desk alert check once (Module 41), then the remarketing credit run
 * (Module 56), for a host's own scheduler:
 *   npx tsx script/desk-alert-check.ts
 * Prints what it did (counts only). Exits 1 if anything failed.
 */
import { prisma } from '../lib/prisma';
import { runAlertCheck } from '../lib/desk/alerts';
import { runCreditJob } from '../lib/desk/credit-admin';

(async () => {
  const r = await runAlertCheck(prisma);
  const credits = await runCreditJob(prisma);
  return { ...r, credits };
})()
  .then(async (r) => {
    console.log(JSON.stringify(r));
    await prisma.$disconnect();
    process.exit(r.failed || r.credits.failed ? 1 : 0);
  })
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
