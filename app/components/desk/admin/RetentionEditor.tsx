'use client';

import { useCallback, useEffect, useState } from 'react';
import type { getRetentionPage } from '@/lib/desk/retention-admin';

type Setup = Awaited<ReturnType<typeof getRetentionPage>>;
type Field = 'importDraftDays' | 'removedDocumentDays' | 'taskHistoryYears' | 'auditLogYears' | 'importHistoryYears';

const INPUT = 'w-28 border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white';
const WIDE = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white';
const LABEL = 'block text-sm font-medium text-slate-700 mb-1';
const PRIMARY = { backgroundColor: 'var(--brand-primary, #05314c)' };
const CARD = 'bg-white border border-slate-200 rounded-xl p-5 mb-5';
const BUTTON = 'px-5 py-2.5 rounded-lg text-sm font-medium text-white disabled:opacity-60';
const LINK = 'text-sm text-slate-600 underline disabled:opacity-60';

const FIELDS: { key: Field; id: string; label: string; unit: 'days' | 'years'; help: string }[] = [
  { key: 'importDraftDays', id: 'drafts', label: 'Unfinished imports', unit: 'days', help: 'An import uploaded but never committed is removed, with its rows, this long after it was last changed. The agency sees the date on its Import page.' },
  { key: 'removedDocumentDays', id: 'documents', label: 'Removed documents', unit: 'days', help: 'A removed document can be restored for this long, by an Account Manager or by whoever removed it while the request is open. Then its file is deleted; the history still shows it was attached and removed.' },
  { key: 'taskHistoryYears', id: 'requests', label: 'Closed requests', unit: 'years', help: 'A completed or cancelled request is deleted this long after its last activity, with its subtasks, history, notes, files and notifications. A request with an open or recent subtask waits for it.' },
  { key: 'auditLogYears', id: 'audit', label: 'Audit log', unit: 'years', help: 'Audit entries are deleted this long after they were written.' },
  { key: 'importHistoryYears', id: 'imports', label: 'Import history', unit: 'years', help: 'A committed or undone import is deleted, with its rows, this long after its last change. The accounts and policies it added stay.' },
];

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const unitOf = (key: Field) => FIELDS.find((f) => f.key === key)!.unit;
const blank = (): Record<Field, string> => ({ importDraftDays: '', removedDocumentDays: '', taskHistoryYears: '', auditLogYears: '', importHistoryYears: '' });

/** Modules 65–66: how long the Desk keeps things, agency exceptions and legal holds. */
export function RetentionEditor() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [form, setForm] = useState(blank());
  const [own, setOwn] = useState<{ agencyId: string; note: string; version?: string } & Record<Field, string>>({ agencyId: '', note: '', ...blank() });
  const [hold, setHold] = useState({ agencyId: '', reference: '', reason: '' });
  const [lifting, setLifting] = useState<{ id: string; note: string } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = useCallback((s: Setup) => {
    setSetup(s);
    setForm(Object.fromEntries(FIELDS.map((f) => [f.key, String(s[f.key])])) as Record<Field, string>);
  }, []);
  useEffect(() => { api<Setup>('/api/desk/admin/retention').then(apply).catch((err) => setError(err.message)); }, [apply]);

  if (!setup) return error ? <p className="text-sm text-red-600" role="alert">{error}</p> : <p className="text-sm text-slate-500">Loading…</p>;

  const shorter = FIELDS.some((f) => Number(form[f.key]) < setup[f.key]);

  const run = async <R extends { setup: Setup }>(fn: () => Promise<R>, done: string | ((r: R) => string)) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await fn();
      apply(r.setup);
      setNotice(typeof done === 'string' ? done : done(r));
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const body = { version: setup.version ?? undefined, ...Object.fromEntries(FIELDS.map((f) => [f.key, Number(form[f.key])])) };
    void run(() => api<{ changed: boolean; setup: Setup }>('/api/desk/admin/retention', { method: 'PUT', body: JSON.stringify(body) }),
      (r) => (r.changed ? 'Saved. The next scheduled run uses the new periods, for everything already kept too.' : 'No changes to save.'));
  };

  const editOwn = (agencyId: string) => {
    const e = setup.exceptions.find((x) => x.agencyId === agencyId);
    setOwn({
      agencyId, note: e?.note ?? '', version: e?.version,
      ...(Object.fromEntries(FIELDS.map((f) => [f.key, e && e[f.key] !== null ? String(e[f.key]) : ''])) as Record<Field, string>),
    });
  };
  const saveOwn = (e: React.FormEvent) => {
    e.preventDefault();
    const body = { version: own.version, note: own.note, ...Object.fromEntries(FIELDS.map((f) => [f.key, own[f.key] === '' ? null : Number(own[f.key])])) };
    void run(() => api<{ setup: Setup }>(`/api/desk/admin/retention/agencies/${own.agencyId}`, { method: 'PUT', body: JSON.stringify(body) }), 'Saved. The agency’s own periods apply from the next scheduled run.')
      .then((ok) => ok && setOwn({ agencyId: '', note: '', ...blank() }));
  };
  const removeOwn = (agencyId: string, name: string) => {
    if (!window.confirm(`Put ${name} back on the Desk’s periods?`)) return;
    void run(() => api<{ setup: Setup }>(`/api/desk/admin/retention/agencies/${agencyId}`, { method: 'DELETE' }), `${name} is back on the Desk’s periods.`);
  };

  const placeHold = (e: React.FormEvent) => {
    e.preventDefault();
    void run(() => api<{ setup: Setup }>('/api/desk/admin/retention/holds', { method: 'POST', body: JSON.stringify(hold) }), 'Hold placed. Nothing it covers is deleted until it is lifted.')
      .then((ok) => ok && setHold({ agencyId: '', reference: '', reason: '' }));
  };
  const liftHold = (e: React.FormEvent) => {
    e.preventDefault();
    if (!lifting) return;
    void run(() => api<{ setup: Setup }>(`/api/desk/admin/retention/holds/${lifting.id}`, { method: 'DELETE', body: JSON.stringify({ note: lifting.note }) }), 'Hold lifted. What it kept is deleted at the next scheduled run if it is past its period.')
      .then((ok) => ok && setLifting(null));
  };

  const last = setup.lastRun?.result as Partial<Record<'importsExpired' | 'documentsPurged' | 'requestsPurged' | 'importsPurged' | 'auditPurged' | 'notificationsPurged' | 'held', number>> | null | undefined;
  const period = (key: Field, value: number | null) => (value === null ? 'Desk' : `${value} ${unitOf(key) === 'years' ? (value === 1 ? 'year' : 'years') : 'days'}`);

  return (
    <div data-testid="desk-retention">
      <h1 className="text-2xl font-bold tracking-tight mb-1" style={{ color: 'var(--brand-primary, #05314c)' }} data-testid="page-title">Retention</h1>
      <p className="text-sm text-slate-500 mb-5">How long the Desk keeps things before they are deleted for good, the agencies that differ, and legal holds.</p>

      {error && <p className="text-sm text-red-600 mb-4" role="alert" data-testid="desk-retention-error">{error}</p>}
      {notice && <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 mb-4" role="status" data-testid="desk-retention-notice">{notice}</p>}

      <form onSubmit={save} className={CARD} data-testid="desk-retention-form">
        <h2 className="text-base font-semibold text-slate-800 mb-3">The Desk’s periods</h2>
        <div className="grid sm:grid-cols-2 gap-6 mb-4">
          {FIELDS.map((f) => {
            const limits = f.unit === 'years' ? setup.yearLimits : setup.limits;
            return (
              <div key={f.key}>
                <label className={LABEL} htmlFor={`ret-${f.key}`}>{f.label}</label>
                <div className="flex items-center gap-2">
                  <input id={`ret-${f.key}`} type="number" required min={limits.min} max={limits.max} step={1} className={INPUT} value={form[f.key]}
                    onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} data-testid={`desk-retention-${f.id}`} />
                  <span className="text-sm text-slate-600">{f.unit}</span>
                </div>
                <p className="text-xs text-slate-500 mt-1">{f.help}</p>
              </div>
            );
          })}
        </div>
        <p className="text-xs text-slate-500 mb-4">
          From {setup.limits.min} to {setup.limits.max} days, or {setup.yearLimits.min} to {setup.yearLimits.max} years. Proposed by the client: {setup.defaults.importDraftDays} days, {setup.defaults.removedDocumentDays} days, and {setup.defaults.taskHistoryYears} years for the rest.
        </p>
        {shorter && (
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4" data-testid="desk-retention-shorter">
            A shorter period applies to what is already kept: anything older than the new period is deleted at the next scheduled run, and can&apos;t be recovered after that.
          </p>
        )}
        <button type="submit" disabled={busy} className={BUTTON} style={PRIMARY} data-testid="desk-retention-save">Save</button>
      </form>

      <section className={CARD} data-testid="desk-retention-exceptions">
        <h2 className="text-base font-semibold text-slate-800 mb-1">Agencies with their own periods</h2>
        <p className="text-sm text-slate-500 mb-3">An agency can keep any of these longer or shorter than the Desk. A period left empty follows the Desk’s.</p>
        {setup.exceptions.length === 0
          ? <p className="text-sm text-slate-600 mb-4">None. Every agency follows the Desk’s periods.</p>
          : (
            <div className="overflow-x-auto mb-4">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-slate-500">
                  <th className="py-1 pr-3 font-medium">Agency</th>
                  {FIELDS.map((f) => <th key={f.key} className="py-1 pr-3 font-medium">{f.label}</th>)}
                  <th />
                </tr></thead>
                <tbody>
                  {setup.exceptions.map((x) => (
                    <tr key={x.agencyId} className="border-t border-slate-100" data-testid="desk-retention-exception">
                      <td className="py-2 pr-3">{x.agencyName}{x.note && <span className="block text-xs text-slate-500">{x.note}</span>}</td>
                      {FIELDS.map((f) => <td key={f.key} className="py-2 pr-3 text-slate-700">{period(f.key, x[f.key])}</td>)}
                      <td className="py-2 whitespace-nowrap">
                        <button type="button" className={LINK} disabled={busy} onClick={() => editOwn(x.agencyId)}>Change</button>{' '}
                        <button type="button" className={LINK} disabled={busy} onClick={() => removeOwn(x.agencyId, x.agencyName)}>Remove</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        <form onSubmit={saveOwn} className="border-t border-slate-100 pt-4" data-testid="desk-retention-exception-form">
          <label className={LABEL} htmlFor="ret-own-agency">Agency</label>
          <select id="ret-own-agency" required className={`${WIDE} mb-3 sm:w-80`} value={own.agencyId} onChange={(e) => editOwn(e.target.value)} data-testid="desk-retention-exception-agency">
            <option value="">Choose an agency…</option>
            {setup.agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          {own.agencyId && (
            <>
              <div className="grid sm:grid-cols-5 gap-3 mb-3">
                {FIELDS.map((f) => (
                  <div key={f.key}>
                    <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor={`ret-own-${f.key}`}>{f.label} ({f.unit})</label>
                    <input id={`ret-own-${f.key}`} type="number" min={(f.unit === 'years' ? setup.yearLimits : setup.limits).min} max={(f.unit === 'years' ? setup.yearLimits : setup.limits).max} step={1}
                      placeholder={`Desk: ${setup[f.key]}`} className={INPUT} value={own[f.key]} onChange={(e) => setOwn({ ...own, [f.key]: e.target.value })} data-testid={`desk-retention-exception-${f.id}`} />
                  </div>
                ))}
              </div>
              <label className={LABEL} htmlFor="ret-own-note">Why it differs (optional)</label>
              <input id="ret-own-note" maxLength={300} className={`${WIDE} mb-3`} value={own.note} onChange={(e) => setOwn({ ...own, note: e.target.value })} data-testid="desk-retention-exception-note" />
              <button type="submit" disabled={busy} className={BUTTON} style={PRIMARY} data-testid="desk-retention-exception-save">Save the agency’s periods</button>
            </>
          )}
        </form>
      </section>

      <section className={CARD} data-testid="desk-retention-holds">
        <h2 className="text-base font-semibold text-slate-800 mb-1">Legal holds</h2>
        <p className="text-sm text-slate-500 mb-3">While a hold is in place nothing it covers is deleted: on an agency, all of its requests, files, imports and log entries; on a request, the request and its subtasks. Agencies aren&apos;t told.</p>
        {setup.holds.length === 0
          ? <p className="text-sm text-slate-600 mb-4" data-testid="desk-retention-no-holds">No holds in place.</p>
          : (
            <ul className="divide-y divide-slate-100 mb-4">
              {setup.holds.map((h) => (
                <li key={h.id} className="py-2 text-sm" data-testid="desk-retention-hold">
                  <p className="font-medium text-slate-800">{h.agencyName}{h.reference !== null ? ` · request #${h.reference}` : ' · the whole agency'}</p>
                  <p className="text-slate-600">{h.reason}</p>
                  <p className="text-xs text-slate-500">Placed by {h.placedBy} on {day(h.placedAt)}</p>
                  {lifting?.id === h.id
                    ? (
                      <form onSubmit={liftHold} className="flex flex-wrap items-center gap-2 mt-2">
                        <input required maxLength={500} placeholder="Why it is lifted" className={`${WIDE} sm:w-96`} value={lifting.note} onChange={(e) => setLifting({ id: h.id, note: e.target.value })} data-testid="desk-retention-lift-note" />
                        <button type="submit" disabled={busy} className={BUTTON} style={PRIMARY} data-testid="desk-retention-lift-confirm">Lift the hold</button>
                        <button type="button" className={LINK} onClick={() => setLifting(null)}>Cancel</button>
                      </form>
                    )
                    : <button type="button" className={`${LINK} mt-1`} disabled={busy} onClick={() => setLifting({ id: h.id, note: '' })} data-testid="desk-retention-lift">Lift</button>}
                </li>
              ))}
            </ul>
          )}
        <form onSubmit={placeHold} className="border-t border-slate-100 pt-4 grid gap-3 sm:grid-cols-3" data-testid="desk-retention-hold-form">
          <div>
            <label className={LABEL} htmlFor="ret-hold-agency">Agency</label>
            <select id="ret-hold-agency" required className={WIDE} value={hold.agencyId} onChange={(e) => setHold({ ...hold, agencyId: e.target.value })} data-testid="desk-retention-hold-agency">
              <option value="">Choose an agency…</option>
              {setup.agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
          <div>
            <label className={LABEL} htmlFor="ret-hold-ref">Request number (optional)</label>
            <input id="ret-hold-ref" inputMode="numeric" placeholder="Empty: the whole agency" className={WIDE} value={hold.reference} onChange={(e) => setHold({ ...hold, reference: e.target.value })} data-testid="desk-retention-hold-reference" />
          </div>
          <div className="sm:col-span-3">
            <label className={LABEL} htmlFor="ret-hold-reason">Reason</label>
            <input id="ret-hold-reason" required maxLength={500} className={WIDE} value={hold.reason} onChange={(e) => setHold({ ...hold, reason: e.target.value })} data-testid="desk-retention-hold-reason" />
          </div>
          <div><button type="submit" disabled={busy} className={BUTTON} style={PRIMARY} data-testid="desk-retention-hold-save">Place the hold</button></div>
        </form>
        {setup.lifted.length > 0 && (
          <details className="mt-4 text-sm" data-testid="desk-retention-lifted">
            <summary className="cursor-pointer text-slate-600">Recently lifted ({setup.lifted.length})</summary>
            <ul className="divide-y divide-slate-100 mt-2">
              {setup.lifted.map((h) => (
                <li key={h.id} className="py-2">
                  <p className="text-slate-800">{h.agencyName}{h.reference !== null ? ` · request #${h.reference}` : ' · the whole agency'}</p>
                  <p className="text-xs text-slate-500">Placed by {h.placedBy} on {day(h.placedAt)} ({h.reason}); lifted by {h.liftedBy} on {day(h.liftedAt!)}: {h.liftNote}</p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className={CARD} data-testid="desk-retention-status">
        <h2 className="text-base font-semibold text-slate-800 mb-2">Waiting now</h2>
        <p className="text-sm text-slate-600">{plural(setup.waiting.draftImports, 'unfinished import')} and {plural(setup.waiting.removedDocuments, 'removed document')} still restorable, across every agency.</p>
        <p className="text-sm text-slate-600 mt-1" data-testid="desk-retention-last-run">
          {setup.lastRun
            ? <>Last run {when(setup.lastRun.at)}: {plural(last?.importsExpired ?? 0, 'unfinished import')} and {plural(last?.documentsPurged ?? 0, 'removed file')} deleted; {plural(last?.requestsPurged ?? 0, 'closed request')}, {plural(last?.importsPurged ?? 0, 'old import')}, {plural(last?.notificationsPurged ?? 0, 'notification')} and {plural(last?.auditPurged ?? 0, 'audit entry', 'audit entries')} deleted{last?.held ? `; ${plural(last.held, 'item')} kept by a hold` : ''}{setup.lastRun.failed ? ', with problems (see the server log)' : ''}.</>
            : 'The scheduled run hasn’t run yet. It runs with the alert check.'}
        </p>
      </section>
    </div>
  );
}
