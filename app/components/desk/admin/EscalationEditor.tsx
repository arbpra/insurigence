'use client';

import { useCallback, useEffect, useState } from 'react';
import type { getEscalationSetup } from '@/lib/desk/escalation-admin';
import { stepMinutes, whenLabel } from '@/lib/desk/escalation-view';

type Setup = Awaited<ReturnType<typeof getEscalationSetup>>;
type Ladder = Setup['ladders'][number];
type Step = Ladder['steps'][number];
type Side = 'BEFORE' | 'MISSED' | 'AFTER';

const INPUT = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white';
const LABEL = 'block text-xs font-medium text-slate-600 mb-1';
const ACTION = 'text-xs font-medium text-slate-600 hover:text-slate-900 underline disabled:opacity-50';
const PRIMARY = { backgroundColor: 'var(--brand-primary, #05314c)' };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

interface Draft { id?: string; ladder: string; side: Side; hours: string; recipients: string[]; escalates: boolean }
const toDraft = (ladder: string, s: Step): Draft => ({
  id: s.id, ladder, side: s.minutes < 0 ? 'BEFORE' : s.minutes === 0 ? 'MISSED' : 'AFTER',
  hours: s.minutes === 0 ? '' : String(Math.round((Math.abs(s.minutes) / 60) * 100) / 100), recipients: s.recipients.map((r) => r.key), escalates: s.escalates,
});

/**
 * Module 60: the escalation ladders: when each step is sent, in business
 * hours from the request's due time, who it tells, and which step escalates.
 */
export function EscalationEditor() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);

  const load = useCallback(async () => { setSetup(await api<Setup>('/api/desk/admin/escalations')); }, []);
  useEffect(() => { load().catch((err) => setError(err.message)); }, [load]);

  const run = async (action: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const message = await action();
      await load();
      setNotice(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  if (!setup) return error ? <p className="text-sm text-red-600" role="alert">{error}</p> : <p className="text-sm text-slate-500">Loading…</p>;

  const minutes = draft ? stepMinutes(draft.hours, draft.side) : null;
  const save = (d: Draft) => run(async () => {
    if (minutes === null) throw new Error('Enter the business hours, for example 2 or 1.5.');
    await api('/api/desk/admin/escalations', {
      method: 'POST',
      body: JSON.stringify({ ...(d.id ? { id: d.id } : { ladder: d.ladder }), minutes, recipients: d.recipients, escalates: d.escalates }),
    });
    setDraft(null);
    return 'Step saved. It applies from the next check.';
  });
  const remove = (s: Step) => {
    if (!window.confirm(`Remove the step "${s.when}"?`)) return;
    run(async () => {
      await api('/api/desk/admin/escalations', { method: 'DELETE', body: JSON.stringify({ id: s.id }) });
      return 'Step removed.';
    });
  };
  const groups = [...new Set(setup.recipients.map((r) => r.group))];

  return (
    <div data-testid="desk-escalations">
      <h1 className="text-2xl font-bold tracking-tight mb-1" style={{ color: 'var(--brand-primary, #05314c)' }} data-testid="page-title">Escalation ladder</h1>
      <p className="text-sm text-slate-500 mb-5 max-w-3xl">
        A check every few minutes moves each open request up its ladder, in business hours from its internal due time, and emails the people each step names.
        Work waiting on the agency or a carrier is skipped while its clock is stopped. Each step is sent once per due date; the escalating step also marks the request escalated.
      </p>

      {error && <p className="text-sm text-red-600 mb-4" role="alert" data-testid="desk-escalations-error">{error}</p>}
      {notice && <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 mb-4" role="status" data-testid="desk-escalations-notice">{notice}</p>}

      <div className="grid gap-5">
        {setup.ladders.map((l) => (
          <section key={l.ladder} className="bg-white border border-slate-200 rounded-xl p-4" data-testid={`desk-escalation-ladder-${l.ladder.toLowerCase()}`}>
            <h2 className="text-base font-semibold text-slate-900">{l.label}</h2>
            <p className="text-xs text-slate-500 mb-3">{l.description}</p>
            {l.followsStandard && <p className="text-sm text-amber-700 mb-3">No steps: these requests follow the standard ladder.</p>}
            <ol className="grid gap-2 list-none p-0 mb-3">
              {l.steps.map((s) => (
                <li key={s.id} className="border border-slate-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2" data-testid="desk-escalation-step">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-800">
                      {s.when}
                      {s.escalates && <span className="ml-2 text-xs font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-800" data-testid="desk-escalation-step-escalates">Escalates</span>}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5" data-testid="desk-escalation-step-who">{s.recipients.map((r) => r.label).join(', ')}</p>
                  </div>
                  <span className="flex gap-3 shrink-0">
                    <button className={ACTION} disabled={busy} onClick={() => { setDraft(toDraft(l.ladder, s)); setNotice(''); }} data-testid="desk-escalation-step-edit">Edit</button>
                    <button className={ACTION} disabled={busy} onClick={() => remove(s)} data-testid="desk-escalation-step-remove">Remove</button>
                  </span>
                </li>
              ))}
            </ol>
            {draft?.ladder === l.ladder ? (
              <form className="border border-slate-200 rounded-lg p-3 bg-slate-50" onSubmit={(e) => { e.preventDefault(); save(draft); }} data-testid="desk-escalation-form">
                <h3 className="text-sm font-semibold text-slate-800 mb-2">{draft.id ? 'Edit step' : 'New step'}</h3>
                <div className="grid sm:grid-cols-2 gap-3 mb-3">
                  <div>
                    <label className={LABEL} htmlFor="esSide">When</label>
                    <select id="esSide" className={INPUT} value={draft.side} onChange={(e) => setDraft({ ...draft, side: e.target.value as Side })} data-testid="desk-escalation-form-side">
                      <option value="BEFORE">Before it&apos;s due</option>
                      <option value="MISSED">When it&apos;s missed</option>
                      <option value="AFTER">After it&apos;s overdue</option>
                    </select>
                  </div>
                  {draft.side !== 'MISSED' && (
                    <div>
                      <label className={LABEL} htmlFor="esHours">Business hours</label>
                      <input id="esHours" className={INPUT} inputMode="decimal" value={draft.hours} onChange={(e) => setDraft({ ...draft, hours: e.target.value })} data-testid="desk-escalation-form-hours" />
                      <p className="text-xs text-slate-500 mt-1">A business day is 8 business hours in the standard calendar.</p>
                    </div>
                  )}
                </div>
                <fieldset className="mb-3">
                  <legend className={LABEL}>Who it tells</legend>
                  {groups.map((g) => (
                    <div key={g} className="mb-2">
                      <p className="text-xs text-slate-500 mb-1">{g}</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {setup.recipients.filter((r) => r.group === g).map((r) => (
                          <label key={r.key} className="flex items-center gap-2 text-sm text-slate-700">
                            <input type="checkbox" checked={draft.recipients.includes(r.key)} data-testid={`desk-escalation-form-who-${r.key}`}
                              onChange={(e) => setDraft({ ...draft, recipients: e.target.checked ? [...draft.recipients, r.key] : draft.recipients.filter((k) => k !== r.key) })} />
                            {r.label}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </fieldset>
                <label className="flex items-center gap-2 text-sm text-slate-700 mb-3">
                  <input type="checkbox" checked={draft.escalates} disabled={draft.side === 'BEFORE'} onChange={(e) => setDraft({ ...draft, escalates: e.target.checked })} data-testid="desk-escalation-form-escalates" />
                  This step escalates the request (only one step per ladder)
                </label>
                {minutes !== null && <p className="text-xs text-slate-600 mb-2" data-testid="desk-escalation-form-preview">Sent: {whenLabel(minutes)}</p>}
                <div className="flex gap-3 items-center">
                  <button type="submit" disabled={busy || minutes === null || !draft.recipients.length} className="px-4 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-60" style={PRIMARY} data-testid="desk-escalation-save">Save step</button>
                  <button type="button" className={ACTION} onClick={() => setDraft(null)}>Cancel</button>
                </div>
              </form>
            ) : (
              <button className={ACTION} disabled={busy} onClick={() => { setDraft({ ladder: l.ladder, side: 'AFTER', hours: '', recipients: [], escalates: false }); setNotice(''); }} data-testid={`desk-escalation-add-${l.ladder.toLowerCase()}`}>Add a step</button>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
