/**
 * Runs once when the server starts (Next.js). Starts the Desk's alert check
 * on a timer when DESK_ALERT_CHECK_MINUTES is set (lib/desk/alert-schedule.ts),
 * followed by the remarketing credit run (Module 56), automatic renewal
 * work (Module 63) and the retention run (Module 65), each in its own try.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { checkIntervalMinutes } = await import('./lib/desk/alert-schedule');
  const minutes = checkIntervalMinutes();
  if (!minutes) return;
  const [{ default: prisma }, { runAlertCheck }, { runCreditJob }, { runRenewalJob }, { runRetentionJob }] = await Promise.all([
    import('./lib/prisma'), import('./lib/desk/alerts'), import('./lib/desk/credit-admin'), import('./lib/desk/renewals'), import('./lib/desk/retention'),
  ]);
  let running = false;
  const tick = async () => {
    if (running) return; // the last one is still going
    running = true;
    try {
      const r = await runAlertCheck(prisma);
      if (r.dueSoon || r.overdue || r.escalated || r.failed) console.log('[desk/alerts]', JSON.stringify(r));
    } catch (err) {
      console.error('[desk/alerts] scheduled check failed', err);
    }
    try {
      // Module 56: issues and expires credits, and settles completed work waiting for them.
      const c = await runCreditJob(prisma);
      if (c.issued || c.expired || c.classified || c.failed) console.log('[desk/credits]', JSON.stringify(c));
    } catch (err) {
      console.error('[desk/credits] scheduled run failed', err);
    }
    try {
      // Module 63: renewal requests and remarketing preparation, for agencies that switched it on.
      const n = await runRenewalJob(prisma);
      if (n.renewals || n.preparations || n.failed) console.log('[desk/renewals]', JSON.stringify(n));
    } catch (err) {
      console.error('[desk/renewals] scheduled run failed', err);
    }
    try {
      // Module 65: unfinished imports and removed documents past their retention period.
      const k = await runRetentionJob(prisma);
      if (k.importsExpired || k.documentsPurged || k.failed) console.log('[desk/retention]', JSON.stringify(k));
    } catch (err) {
      console.error('[desk/retention] scheduled run failed', err);
    } finally {
      running = false;
    }
  };
  console.log(`[desk/alerts] checking every ${minutes} minutes`);
  setTimeout(tick, 60_000).unref?.();
  setInterval(tick, minutes * 60_000).unref?.();
}
