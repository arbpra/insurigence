'use client';

import { useEffect, useState } from 'react';
import { api } from '@/components/desk/accounts/account-api';
import type { ChargeView } from '@/lib/desk/charge-approval';
import { APPROVAL_LABELS, chargeAmountLine, limitLine, STEP_LABELS } from '@/lib/desk/charge-view';
import { dollars } from '@/lib/desk/plan-view';
import { ChargeActions } from './ChargeActions';

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Module 58: the charge on a completed request: where its approval stands,
 * the review steps, and what this person may do. Loaded on its own, so the
 * request page never waits for it. Nothing shows when there is nothing to do or see.
 */
export function ChargePanel({ taskId, completedAt }: { taskId: string; completedAt: string | null }) {
  const [charge, setCharge] = useState<ChargeView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api<{ charge: ChargeView | null }>(`/api/desk/tasks/${taskId}/charge`).then((r) => { if (live) setCharge(r.charge); }).catch(() => { if (live) setCharge(null); });
    return () => { live = false; };
  }, [taskId, completedAt]);

  if (!charge) return null;
  const anything = charge.approval || charge.steps.length || Object.entries(charge.can).some(([k, v]) => k !== 'seesAmounts' && v);
  if (!anything) return null;

  return (
    <section className="border border-slate-200 rounded-xl bg-white p-4 grid gap-2" data-testid="desk-task-charge-approval">
      <h2 className="text-sm font-semibold text-slate-900">Charge review</h2>
      {charge.approval && (
        <p className="text-sm text-slate-700" data-testid="desk-task-charge-status">
          {APPROVAL_LABELS[charge.approval]}
          {'cents' in charge ? ` · ${chargeAmountLine(charge)}` : ''}
          {charge.decidedBy && charge.decidedAt ? ` · by ${charge.decidedBy}, ${when(charge.decidedAt)}` : ''}
        </p>
      )}
      {!charge.approval && <p className="text-sm text-slate-600">No overage charge on this request. A flag asks for its billing to be reviewed.</p>}
      {charge.steps.length > 0 && (
        <ul className="text-xs text-slate-600 grid gap-1" data-testid="desk-task-charge-steps">
          {charge.steps.map((s) => (
            <li key={s.id}>
              {STEP_LABELS[s.kind]} · {s.by} · {when(s.at)}
              {'cents' in s && s.kind === 'APPROVED' && s.cents !== null && s.cents !== undefined ? ` · ${dollars(s.cents)}` : ''}
              {'reductionCents' in s && s.reductionCents ? ` (${dollars(s.reductionCents)} off)` : ''}
              {s.note ? `: “${s.note}”` : ''}
            </li>
          ))}
        </ul>
      )}
      {charge.limit && <p className="text-xs text-slate-500" data-testid="desk-task-charge-limit">{limitLine(charge.limit.limitCents, charge.limit.usedCents, charge.limit.periodLabel)}</p>}
      {notice && <p className="text-sm text-emerald-700" role="status">{notice}</p>}
      <ChargeActions taskId={taskId} can={charge.can} pricing={charge.pricing} cents={'cents' in charge ? charge.cents : null}
        onDone={(next, message) => { setCharge(next); setNotice(message); }} />
    </section>
  );
}
