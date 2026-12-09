import { waitingContext } from '@/lib/desk/queue-view';

type Task = Parameters<typeof waitingContext>[0];

const POLICY_TONE = { normal: 'text-slate-500', soon: 'text-amber-700', expired: 'text-red-700' } as const;

/**
 * Module 62: beside a waiting status, how long the request has been open in
 * all, when its policy expires and when the next follow-up is due. Nothing
 * when it isn't waiting.
 */
export function WaitingContext({ task, now, className = '' }: { task: Task; now: Date; className?: string }) {
  const c = waitingContext(task, now);
  if (!c) return null;
  return (
    <span className={`inline-flex flex-wrap gap-x-3 gap-y-0.5 ${className}`} data-testid="desk-waiting-context">
      <span className="text-slate-500">{c.open}</span>
      {c.policy && <span className={POLICY_TONE[c.policyTone!]}>{c.policy}</span>}
      {c.followUp && <span className={c.followUp === 'Follow-up due now' ? 'text-amber-700 font-medium' : 'text-slate-500'}>{c.followUp}</span>}
    </span>
  );
}
