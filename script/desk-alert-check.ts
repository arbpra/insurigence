/**
 * Runs the Desk alert check once (Module 41), then the remarketing credit run
 * (Module 56), automatic renewal work (Module 63) and the retention run
 * (Module 65), for a host's own scheduler:
 *   npx tsx script/desk-alert-check.ts
 * Prints what it did (counts only). Exits 1 if anything failed.
 */
import { prisma } from '../lib/prisma';
import { runAlertCheck } from '../lib/desk/alerts';
import { runCreditJob } from '../lib/desk/credit-admin';
import { runRenewalJob } from '../lib/desk/renewals';
import { runRetentionJob } from '../lib/desk/retention';

(async () => {
  const r = await runAlertCheck(prisma);
  const credits = await runCreditJob(prisma);
  const renewals = await runRenewalJob(prisma);
  const retention = await runRetentionJob(prisma);
  return { ...r, credits, renewals, retention };
})()
  .then(async (r) => {
    console.log(JSON.stringify(r));
    await prisma.$disconnect();
    process.exit(r.failed || r.credits.failed || r.renewals.failed || r.retention.failed ? 1 : 0);
  })
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
