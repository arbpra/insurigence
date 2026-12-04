'use client';

import { useState } from 'react';
import type { ChargePricing } from '@prisma/client';
import { ApiError, api } from '@/components/desk/accounts/account-api';
import type { ChargeAbilities, ChargeView } from '@/lib/desk/charge-approval';
import { approveBody, CHARGE_NOTE_LIMIT } from '@/lib/desk/charge-view';
import { dollars } from '@/lib/desk/plan-view';

const INPUT = 'border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white min-w-0';
const PRIMARY = 'px-3 py-1.5 text-sm rounded-lg font-medium bg-slate-900 text-white disabled:opacity-50';
const SECONDARY = 'px-3 py-1.5 text-sm rounded-lg font-medium border border-slate-300 bg-white text-slate-700 disabled:opacity-50';

type Mode = 'FLAG' | 'VERIFY' | 'REVIEW' | 'APPROVE' | 'WAIVE';

const PROMPTS: Record<Mode, { button: string; save: string; note: string; required: boolean }> = {
  FLAG: { button: 'Flag for billing review', save: 'Flag it', note: 'What should the review look at? (extra scope, complexity, rush…)', required: true },
  VERIFY: { button: 'Verify the flag', save: 'Verify', note: 'Note (optional)', required: false },
  REVIEW: { button: 'Mark reviewed', save: 'Save review', note: 'Your review, or the adjustment you ask for (optional)', required: false },
  APPROVE: { button: 'Approve', save: 'Approve', note: 'Why the amount changed (needed if it did)', required: false },
  WAIVE: { button: 'Waive', save: 'Waive it', note: 'Why it is waived', required: true },
};

/**
 * Module 58: the steps one person may take on a charge, for the request page
 * and the Charges list. The service checks everything again.
 */
export function ChargeActions({ taskId, can, pricing, cents, onDone }: {
  taskId: string;
  can: ChargeAbilities;
  pricing: ChargePricing | null;
  cents?: number | null;
  onDone: (charge: ChargeView | null, message: string) => void;
}) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const modes: Mode[] = (['FLAG', 'VERIFY', 'REVIEW', 'APPROVE', 'WAIVE'] as const).filter((m) => can[m.toLowerCase() as 'flag' | 'verify' | 'review' | 'approve' | 'waive']);
  if (!modes.length) return null;
  const listed = cents !== null && cents !== undefined;
  // A listed charge may be reduced by an approver; a charge without a fixed price needs the amount set.
  const showsAmount = mode === 'APPROVE' && (pricing === 'LISTED' ? true : can.setAmount);

  async function save() {
    if (!mode) return;
    setError(null);
    let body: Record<string, unknown>;
    if (mode === 'APPROVE') {
      if (!listed && !amount.trim()) { setError('Enter the amount to charge.'); return; }
      const made = approveBody(amount, note);
      if ('error' in made) { setError(made.error); return; }
      body = made.body;
    } else {
      if (PROMPTS[mode].required && !note.trim()) { setError(PROMPTS[mode].note.replace(/\?.*$/, '?')); return; }
      body = { action: mode, ...(note.trim() ? { note: note.trim() } : {}) };
    }
    setBusy(true);
    try {
      const r = await api<{ charge: ChargeView | null }>(`/api/desk/tasks/${taskId}/charge`, { method: 'POST', body: JSON.stringify(body) });
      const done = { FLAG: 'Flagged for a billing review.', VERIFY: 'Flag verified.', REVIEW: 'Review saved.', APPROVE: 'Charge approved.', WAIVE: 'Charge waived.' }[mode];
      setMode(null); setNote(''); setAmount('');
      onDone(r.charge, done);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-2" data-testid="desk-charge-actions">
      {!mode && (
        <div className="flex flex-wrap gap-2">
          {modes.map((m) => (
            <button key={m} type="button" className={m === 'APPROVE' ? PRIMARY : SECONDARY} onClick={() => { setMode(m); setError(null); }} data-testid={`desk-charge-${m.toLowerCase()}`}>
              {PROMPTS[m].button}{m === 'APPROVE' && listed && pricing === 'LISTED' ? ` at ${dollars(cents)}` : ''}
            </button>
          ))}
        </div>
      )}
      {mode && (
        <div className="grid gap-2 border border-slate-200 rounded-lg p-3 bg-slate-50" data-testid="desk-charge-form">
          {showsAmount && (
            <label className="text-sm text-slate-700">
              Amount to charge, in dollars{pricing === 'LISTED' ? ` (empty = ${dollars(cents)}; less to adjust it)` : pricing === 'MINIMUM' ? ` (empty = the "from" price, ${dollars(cents)})` : ''}
              <input className={`${INPUT} w-full mt-1`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="desk-charge-amount" />
            </label>
          )}
          <label className="text-sm text-slate-700">
            {PROMPTS[mode].note}
            <textarea className={`${INPUT} w-full mt-1`} rows={2} maxLength={CHARGE_NOTE_LIMIT} value={note} onChange={(e) => setNote(e.target.value)} data-testid="desk-charge-note" />
          </label>
          {error && <p className="text-sm text-red-700" role="alert" data-testid="desk-charge-error">{error}</p>}
          <div className="flex gap-2">
            <button type="button" className={PRIMARY} disabled={busy} onClick={save} data-testid="desk-charge-save">{busy ? 'Saving…' : PROMPTS[mode].save}</button>
            <button type="button" className={SECONDARY} disabled={busy} onClick={() => { setMode(null); setError(null); }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
