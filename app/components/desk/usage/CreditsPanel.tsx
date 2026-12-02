'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ApiError, api } from '@/components/desk/accounts/account-api';
import type { AgencyCredits } from '@/lib/desk/credit-admin';

const INPUT = 'border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white min-w-0';
const SECONDARY = 'px-3 py-1.5 text-sm rounded-lg font-medium border border-slate-300 bg-white text-slate-700 disabled:opacity-50';
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { dateStyle: 'medium' });

const KIND_LABELS: Record<string, string> = {
  ISSUED: 'Issued', ADDED: 'Added', REMOVED: 'Removed', RESERVED: 'Reserved', RELEASED: 'Released', USED: 'Used', UNUSED: 'Reserved again (reopened)', EXPIRED: 'Expired',
};

/** Module 56: an agency's remarketing credits on its Usage line. Adjusting needs `credits.adjust`. */
export function CreditsPanel({ agencyId, initial }: { agencyId: string; initial: AgencyCredits }) {
  const [credits, setCredits] = useState(initial);
  const [form, setForm] = useState({ units: '', reason: '', remove: false });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  if (!credits.hasPlan) return <p className="text-sm text-slate-500" data-testid="desk-credits">Remarketing credits: no Desk plan yet.</p>;
  if (!credits.configured) return <p className="text-sm text-slate-500" data-testid="desk-credits">Remarketing credits: not set up on the agency&rsquo;s plan yet.</p>;

  const n = Number(form.units);
  const valid = /^\d+$/.test(form.units.trim()) && n >= 1 && n <= 100 && !!form.reason.trim();

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const r = await api<{ credits: AgencyCredits; notices: string[] }>(`/api/desk/usage/${agencyId}/credits`, {
        method: 'POST', body: JSON.stringify({ units: form.remove ? -n : n, reason: form.reason.trim() }),
      });
      setCredits(r.credits);
      setForm({ units: '', reason: '', remove: false });
      setMessage({ text: ['Saved.', ...r.notices].join(' '), error: false });
    } catch (err) {
      setMessage({ text: err instanceof ApiError ? err.message : 'Something went wrong. Try again.', error: true });
    } finally {
      setBusy(false);
    }
  }

  const t = credits.totals;
  return (
    <div className="grid gap-2 border-t border-slate-200 pt-2" data-testid="desk-credits">
      <p className="text-sm text-slate-700" data-testid="desk-credits-summary">
        <span className="font-medium">Remarketing credits:</span> {t.available} available, {t.reserved} reserved
        {' '}({credits.balance} of a maximum {credits.cap ?? 'not set'}; {credits.monthly} a month, each lasting 90 days).
        {' '}Since the start: {t.issued} issued, {t.used} used, {t.expired} expired{t.adjusted ? `, ${t.adjusted > 0 ? '+' : ''}${t.adjusted} adjusted` : ''}.
      </p>
      {credits.lots.length > 0 && (
        <table className="w-full text-xs" data-testid="desk-credits-lots">
          <thead className="text-left text-slate-500"><tr><th className="py-1">Credits</th><th>Expires</th><th className="text-right">Issued</th><th className="text-right">Available</th><th className="text-right">Reserved</th><th className="text-right">Used</th><th className="text-right">Expired</th></tr></thead>
          <tbody>
            {credits.lots.map((l) => (
              <tr key={l.id} className="border-t border-slate-200">
                <td className="py-1">{l.period ? `Issued for ${l.period}` : `Added ${day(l.issuedAt)}`}{l.kind === 'MONTHLY' && l.issued < l.entitled ? ` (${l.entitled - l.issued} held back: at the maximum)` : ''}</td>
                <td className={l.expiredNow ? 'text-slate-400' : ''}>{day(l.expiresAt)}</td>
                <td className="text-right tabular-nums">{l.issued}{l.removed ? ` (−${l.removed})` : ''}</td>
                <td className="text-right tabular-nums">{l.available}</td><td className="text-right tabular-nums">{l.reserved}</td>
                <td className="text-right tabular-nums">{l.used}</td><td className="text-right tabular-nums">{l.expired}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {credits.history.length > 0 && (
        <details>
          <summary className="text-xs text-slate-600 cursor-pointer">History (latest {credits.history.length})</summary>
          <ul className="text-xs text-slate-600 mt-1 grid gap-0.5" data-testid="desk-credits-history">
            {credits.history.map((e) => (
              <li key={e.id}>
                {day(e.at)} · {KIND_LABELS[e.kind] ?? e.kind} {e.units}{e.lot ? ` (${e.lot === 'Adjustment' ? 'added credits' : e.lot})` : ''}
                {e.task && <> · {e.task.reference ? <Link className="hover:underline" href={`/desk-ops/tasks/${e.task.id}`}>#{e.task.reference}</Link> : 'a removed request'}</>}
                {e.by ? ` · ${e.by}` : ''}{e.reason ? `: ${e.reason}` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
      {credits.canAdjust && (
        <div className="flex flex-wrap items-end gap-2" data-testid="desk-credits-adjust">
          <select aria-label="Add or remove" className={INPUT} value={form.remove ? 'remove' : 'add'} onChange={(e) => setForm({ ...form, remove: e.target.value === 'remove' })} data-testid="desk-credits-direction">
            <option value="add">Add</option><option value="remove">Remove available</option>
          </select>
          <input aria-label="Credits" type="number" min={1} max={100} className={`${INPUT} w-24`} placeholder="Credits" value={form.units} onChange={(e) => setForm({ ...form, units: e.target.value })} data-testid="desk-credits-units" />
          <input aria-label="Reason" maxLength={500} className={`${INPUT} flex-1`} placeholder="Why? Kept in the credit history." value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} data-testid="desk-credits-reason" />
          <button type="button" className={SECONDARY} disabled={busy || !valid} onClick={() => void save()} data-testid="desk-credits-save">Save</button>
        </div>
      )}
      {message && <p className={`text-xs ${message.error ? 'text-red-700' : 'text-slate-600'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    </div>
  );
}
