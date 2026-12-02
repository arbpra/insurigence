/**
 * Runs once when the server starts (Next.js). Starts the Desk's alert check
 * on a timer when DESK_ALERT_CHECK_MINUTES is set (lib/desk/alert-schedule.ts),
 * followed by the remarketing credit run (Module 56).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { checkIntervalMinutes } = await import('./lib/desk/alert-schedule');
  const minutes = checkIntervalMinutes();
  if (!minutes) return;
  const [{ default: prisma }, { runAlertCheck }, { runCreditJob }] = await Promise.all([import('./lib/prisma'), import('./lib/desk/alerts'), import('./lib/desk/credit-admin')]);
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
    } finally {
      running = false;
    }
  };
  console.log(`[desk/alerts] checking every ${minutes} minutes`);
  setTimeout(tick, 60_000).unref?.();
  setInterval(tick, minutes * 60_000).unref?.();
}
