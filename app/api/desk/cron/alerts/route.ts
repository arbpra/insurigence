import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { runAlertCheck } from '@/lib/desk/alerts';
import { cronSecret, isSchedulerRequest } from '@/lib/desk/alert-schedule';
import { runCreditJob } from '@/lib/desk/credit-admin';
import { runRenewalJob } from '@/lib/desk/renewals';
import { runRetentionJob } from '@/lib/desk/retention';

/**
 * The scheduler's door to the alert check (Module 41). No session: the
 * caller proves itself with "Authorization: Bearer <DESK_CRON_SECRET>"
 * (lib/desk/alert-schedule.ts). Answers with counts only.
 *
 * Module 56: the same run issues and expires remarketing credits and settles
 * completed work that was waiting for them. Module 63: then renewal work is
 * opened from policy expirations, for agencies that have it switched on.
 * Module 65: last, unfinished imports and removed documents past their
 * retention period are removed.
 */
export const dynamic = 'force-dynamic';

async function run(request: NextRequest) {
  if (!cronSecret()) return NextResponse.json({ error: 'The scheduled check is not set up (DESK_CRON_SECRET).' }, { status: 503 });
  if (!isSchedulerRequest(request.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const alerts = await runAlertCheck(prisma);
    // Its own record and its own failures: a credit problem never hides the alerts.
    const credits = await runCreditJob(prisma);
    const renewals = await runRenewalJob(prisma);
    const retention = await runRetentionJob(prisma);
    return NextResponse.json({ ...alerts, credits, retention, renewals });
  } catch (err) {
    console.error('[desk/cron/alerts]', err);
    return NextResponse.json({ error: 'The check failed.' }, { status: 500 });
  }
}

export const GET = run;
export const POST = run;
