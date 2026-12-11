'use client';

import { useCallback, useEffect, useState } from 'react';
import type { getRetentionSetup } from '@/lib/desk/retention';

type Setup = Awaited<ReturnType<typeof getRetentionSetup>>;

const INPUT = 'w-32 border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white';
const LABEL = 'block text-sm font-medium text-slate-700 mb-1';
const PRIMARY = { backgroundColor: 'var(--brand-primary, #05314c)' };
const CARD = 'bg-white border border-slate-200 rounded-xl p-5 mb-5';

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Module 65: how long unfinished imports and removed documents are kept. */
export function RetentionEditor() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [form, setForm] = useState({ importDraftDays: '', removedDocumentDays: '' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = useCallback((s: Setup) => {
    setSetup(s);
    setForm({ importDraftDays: String(s.importDraftDays), removedDocumentDays: String(s.removedDocumentDays) });
  }, []);
  useEffect(() => { api<Setup>('/api/desk/admin/retention').then(apply).catch((err) => setError(err.message)); }, [apply]);

  if (!setup) return error ? <p className="text-sm text-red-600" role="alert">{error}</p> : <p className="text-sm text-slate-500">Loading…</p>;

  const drafts = Number(form.importDraftDays), docs = Number(form.removedDocumentDays);
  const shorter = drafts < setup.importDraftDays || docs < setup.removedDocumentDays;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await api<{ changed: boolean; setup: Setup }>('/api/desk/admin/retention', {
        method: 'PUT',
        body: JSON.stringify({ version: setup.version ?? undefined, importDraftDays: drafts, removedDocumentDays: docs }),
      });
      apply(r.setup);
      setNotice(r.changed ? 'Saved. The next scheduled run uses the new periods, for everything already waiting too.' : 'No changes to save.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const days = { min: setup.limits.min, max: setup.limits.max, step: 1 };
  const last = setup.lastRun?.result as { importsExpired?: number; documentsPurged?: number } | null | undefined;

  return (
    <div data-testid="desk-retention">
      <h1 className="text-2xl font-bold tracking-tight mb-1" style={{ color: 'var(--brand-primary, #05314c)' }} data-testid="page-title">Retention</h1>
      <p className="text-sm text-slate-500 mb-5">How long the Desk keeps unfinished imports and removed documents before they are deleted for good.</p>

      {error && <p className="text-sm text-red-600 mb-4" role="alert" data-testid="desk-retention-error">{error}</p>}
      {notice && <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 mb-4" role="status" data-testid="desk-retention-notice">{notice}</p>}

      <form onSubmit={save} className={CARD} data-testid="desk-retention-form">
        <div className="grid sm:grid-cols-2 gap-6 mb-4">
          <div>
            <label className={LABEL} htmlFor="retDrafts">Unfinished imports</label>
            <div className="flex items-center gap-2">
              <input id="retDrafts" type="number" required {...days} className={INPUT} value={form.importDraftDays}
                onChange={(e) => setForm({ ...form, importDraftDays: e.target.value })} data-testid="desk-retention-drafts" />
              <span className="text-sm text-slate-600">days</span>
            </div>
            <p className="text-xs text-slate-500 mt-1">An import uploaded but never committed is removed, with its rows, this long after it was last changed. The agency sees the date on its Import page.</p>
          </div>
          <div>
            <label className={LABEL} htmlFor="retDocs">Removed documents</label>
            <div className="flex items-center gap-2">
              <input id="retDocs" type="number" required {...days} className={INPUT} value={form.removedDocumentDays}
                onChange={(e) => setForm({ ...form, removedDocumentDays: e.target.value })} data-testid="desk-retention-documents" />
              <span className="text-sm text-slate-600">days</span>
            </div>
            <p className="text-xs text-slate-500 mt-1">A removed document can be restored for this long, by an Account Manager or by whoever removed it while the request is open. Then its file is deleted; the history still shows it was attached and removed.</p>
          </div>
        </div>
        <p className="text-xs text-slate-500 mb-4">From {setup.limits.min} to {setup.limits.max} days each. Proposed by the client: {setup.defaults.importDraftDays} and {setup.defaults.removedDocumentDays} days.</p>
        {shorter && (
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4" data-testid="desk-retention-shorter">
            A shorter period applies to what is already waiting: anything older than the new period is deleted at the next scheduled run, and can&apos;t be restored after that.
          </p>
        )}
        <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-lg text-sm font-medium text-white disabled:opacity-60" style={PRIMARY} data-testid="desk-retention-save">Save</button>
      </form>

      <section className={CARD} data-testid="desk-retention-status">
        <h2 className="text-base font-semibold text-slate-800 mb-2">Waiting now</h2>
        <p className="text-sm text-slate-600">{plural(setup.waiting.draftImports, 'unfinished import')} and {plural(setup.waiting.removedDocuments, 'removed document')} still restorable, across every agency.</p>
        <p className="text-sm text-slate-600 mt-1" data-testid="desk-retention-last-run">
          {setup.lastRun
            ? <>Last run {when(setup.lastRun.at)}: {plural(last?.importsExpired ?? 0, 'import')} removed, {plural(last?.documentsPurged ?? 0, 'file')} deleted{setup.lastRun.failed ? ', with problems (see the server log)' : ''}.</>
            : 'The scheduled run hasn’t run yet. It runs with the alert check.'}
        </p>
      </section>
    </div>
  );
}
