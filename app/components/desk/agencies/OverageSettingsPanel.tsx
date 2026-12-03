'use client';

import { useCallback, useEffect, useState } from 'react';
import type { OverageSettingsView } from '@/lib/desk/overage-authorisation';
import { dollars } from '@/lib/desk/plan-view';
import { overageBody, overageForm, overageSummary, type OverageSettingsForm } from '@/lib/desk/overage-view';
import { ApiError, api } from '@/components/desk/accounts/account-api';

const CARD = 'bg-white border border-slate-200 rounded-xl p-4 sm:p-5';
const INPUT = 'border border-slate-300 rounded-lg px-2 py-1.5 text-sm bg-white w-36 disabled:opacity-60';
const ACCENT = 'var(--brand-primary, #05314c)';

/**
 * Module 57: the agency's overage authorisation settings. On the agency's
 * Team page (its Owner / Admin) and on the agency's Desk page (staff). The
 * API decides who sees and who changes them; nothing shows to anyone else.
 */
export function OverageSettingsPanel({ agencyId, audience }: { agencyId: string; audience: 'agency' | 'staff' }) {
  const [view, setView] = useState<OverageSettingsView | null>(null);
  const [form, setForm] = useState<OverageSettingsForm | null>(null);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const show = (v: OverageSettingsView) => { setView(v); setForm(overageForm(v.settings)); };
  const load = useCallback(async () => {
    try {
      show(await api<OverageSettingsView>(`/api/desk/agencies/${agencyId}/overage`));
      setError('');
    } catch (err) {
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) setHidden(true);
      else setError(err instanceof Error ? err.message : 'Could not load the overage settings.');
    }
  }, [agencyId]);
  useEffect(() => { void load(); }, [load]);

  if (hidden) return null;
  if (!view || !form) {
    return <section className={CARD} data-testid="desk-overage-settings"><p className="text-sm text-slate-500">{error || 'Loading overage settings…'}</p></section>;
  }

  const editable = view.canEdit;
  const set = (patch: Partial<OverageSettingsForm>) => { setForm({ ...form, ...patch }); setNotice(''); };
  const save = async () => {
    const built = overageBody(form, view.version);
    if ('error' in built) { setError(built.error); return; }
    setBusy(true);
    try {
      show(await api<OverageSettingsView>(`/api/desk/agencies/${agencyId}/overage`, { method: 'PUT', body: JSON.stringify(built.body) }));
      setError('');
      setNotice('Saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };
  const named = view.people.filter((p) => !p.always);

  return (
    <section className={CARD} data-testid="desk-overage-settings">
      <h2 className="text-base font-semibold text-slate-900 mb-1">Overage authorisation</h2>
      <p className="text-sm text-slate-600 mb-3" data-testid="desk-overage-summary">{overageSummary(view.settings)}</p>
      {view.waiting > 0 && (
        <p className="text-sm text-amber-800 mb-3" data-testid="desk-overage-waiting">
          {view.waiting === 1 ? '1 request is' : `${view.waiting} requests are`} waiting for authorisation.
        </p>
      )}
      {view.month.authorisedCents !== null && view.settings.requireApproval && (
        <p className="text-sm text-slate-600 mb-3" data-testid="desk-overage-month">Authorised this month: {dollars(view.month.authorisedCents)}</p>
      )}

      <fieldset disabled={!editable || busy} className="grid gap-3 text-sm">
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={form.requireApproval} onChange={(e) => set({ requireApproval: e.target.checked })} data-testid="desk-overage-require" />
          <span>Require approval before work beyond the plan begins</span>
        </label>
        {form.requireApproval && (
          <>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={form.autoStandard} onChange={(e) => set({ autoStandard: e.target.checked })} data-testid="desk-overage-auto" />
              <span>Authorise standard overages (at a listed price) automatically</span>
            </label>
            {form.autoStandard && (
              <div className="flex flex-wrap gap-4 pl-6">
                <label className="grid gap-1">
                  <span className="text-slate-600">Up to, per request ($)</span>
                  <input className={INPUT} inputMode="decimal" value={form.perRequest} placeholder="No limit" onChange={(e) => set({ perRequest: e.target.value })} data-testid="desk-overage-per-request" />
                </label>
                <label className="grid gap-1">
                  <span className="text-slate-600">Up to, per month ($)</span>
                  <input className={INPUT} inputMode="decimal" value={form.monthly} placeholder="No limit" onChange={(e) => set({ monthly: e.target.value })} data-testid="desk-overage-monthly" />
                </label>
              </div>
            )}
            <div>
              <p className="text-slate-600 mb-1">Who may authorise</p>
              <p className="text-xs text-slate-500 mb-2">Owner / Admin users always can{audience === 'agency' ? '' : ` (${view.people.filter((p) => p.always).map((p) => p.name).join(', ') || 'none active'})`}.</p>
              {named.length === 0 ? <p className="text-xs text-slate-500">No other users to name.</p> : (
                <ul className="grid gap-1 list-none p-0" data-testid="desk-overage-authorisers">
                  {named.map((p) => (
                    <li key={p.id}>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox" checked={form.authoriserIds.includes(p.id)} data-testid="desk-overage-authoriser"
                          onChange={(e) => set({ authoriserIds: e.target.checked ? [...form.authoriserIds, p.id] : form.authoriserIds.filter((id) => id !== p.id) })}
                        />
                        <span>{p.name}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </fieldset>

      {editable ? (
        <div className="flex items-center gap-3 mt-4">
          <button type="button" onClick={save} disabled={busy} className="px-3 py-1.5 rounded-lg text-sm text-white disabled:opacity-60" style={{ background: ACCENT }} data-testid="desk-overage-save">
            {busy ? 'Saving…' : 'Save'}
          </button>
          {notice && <span className="text-sm text-emerald-700" role="status">{notice}</span>}
        </div>
      ) : (
        <p className="text-xs text-slate-500 mt-3">{audience === 'agency' ? 'Only an Owner / Admin can change these.' : 'The agency’s Owner / Admin, or Desk agency setup, change these.'}</p>
      )}
      {error && <p className="text-sm text-red-700 mt-2" role="alert" data-testid="desk-overage-error">{error}</p>}
    </section>
  );
}
