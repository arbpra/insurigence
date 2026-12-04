'use client';

import { useCallback, useEffect, useState } from 'react';
import type { getCategorySetup } from '@/lib/desk/document-categories';

type Setup = Awaited<ReturnType<typeof getCategorySetup>>;
type Category = Setup['categories'][number];

const INPUT = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white';
const LABEL = 'block text-xs font-medium text-slate-600 mb-1';
const ACTION = 'text-xs font-medium text-slate-600 hover:text-slate-900 underline disabled:opacity-50';
const PRIMARY = { backgroundColor: 'var(--brand-primary, #05314c)' };
const NAME_MAX = 60;
const DESCRIPTION_MAX = 200;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

interface Draft { id?: string; name: string; description: string; sensitivity: string }
const emptyDraft = (): Draft => ({ name: '', description: '', sensitivity: '' });
const toDraft = (c: Category): Draft => ({ id: c.id, name: c.name, description: c.description ?? '', sensitivity: c.sensitivity });

/**
 * Module 59: document categories (what kind of document a file is). Each
 * suggests a sensitivity; only the sensitivity decides who can open a file.
 */
export function DocumentCategoryEditor() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);

  const load = useCallback(async () => { setSetup(await api<Setup>('/api/desk/admin/document-categories')); }, []);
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

  const save = (d: Draft) => run(async () => {
    await api('/api/desk/admin/document-categories', {
      method: 'POST',
      body: JSON.stringify({ ...(d.id ? { id: d.id } : {}), name: d.name, description: d.description || null, sensitivity: d.sensitivity }),
    });
    setDraft(null);
    return d.id ? 'Category saved.' : `${d.name.trim()} added.`;
  });

  // Swaps the order of two neighbours.
  const move = (c: Category, by: -1 | 1) => {
    const list = setup.categories;
    const i = list.findIndex((x) => x.id === c.id);
    const other = list[i + by];
    if (!other) return;
    run(async () => {
      const a = other.sortOrder === c.sortOrder ? c.sortOrder + by : other.sortOrder;
      await api('/api/desk/admin/document-categories', { method: 'POST', body: JSON.stringify({ id: c.id, sortOrder: Math.max(0, a) }) });
      await api('/api/desk/admin/document-categories', { method: 'POST', body: JSON.stringify({ id: other.id, sortOrder: Math.max(0, c.sortOrder) }) });
      return 'Order saved.';
    });
  };

  const toggle = (c: Category) => {
    if (c.isActive && !window.confirm(`Switch off ${c.name}? It won't be offered for new files. The ${c.files} file${c.files === 1 ? '' : 's'} already in it keep it.`)) return;
    run(async () => {
      await api('/api/desk/admin/document-categories', { method: 'PATCH', body: JSON.stringify({ id: c.id, isActive: !c.isActive }) });
      return c.isActive ? `${c.name} switched off.` : `${c.name} switched on.`;
    });
  };

  return (
    <div data-testid="desk-document-categories">
      <h1 className="text-2xl font-bold tracking-tight mb-1" style={{ color: 'var(--brand-primary, #05314c)' }} data-testid="page-title">Document categories</h1>
      <p className="text-sm text-slate-500 mb-5 max-w-3xl">
        Everyone attaching a file chooses what kind of document it is. Each category suggests a sensitivity, which the person attaching it can change.
        Who can open a file depends only on its sensitivity: Financial and Personal stay closed to those without the permission, whatever the category.
      </p>

      {error && <p className="text-sm text-red-600 mb-4" role="alert" data-testid="desk-document-categories-error">{error}</p>}
      {notice && <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 mb-4" role="status" data-testid="desk-document-categories-notice">{notice}</p>}

      <ul className="grid gap-2 list-none p-0 mb-4">
        {setup.categories.map((c, i) => (
          <li key={c.id} className={`bg-white border border-slate-200 rounded-xl p-3 ${c.isActive ? '' : 'opacity-70'}`} data-testid="desk-document-category" data-active={c.isActive}>
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-800">
                  {c.name}
                  {!c.isActive && <span className="ml-2 text-xs font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">Off</span>}
                </h2>
                {c.description && <p className="text-xs text-slate-500 mt-0.5 break-words">{c.description}</p>}
                <p className="text-xs text-slate-500 mt-0.5" data-testid="desk-document-category-sensitivity">
                  Suggests: {c.sensitivityLabel} · {c.files} file{c.files === 1 ? '' : 's'}
                </p>
              </div>
              <span className="flex flex-wrap gap-3 shrink-0">
                <button className={ACTION} disabled={busy || i === 0} onClick={() => move(c, -1)} aria-label={`Move ${c.name} up`}>Up</button>
                <button className={ACTION} disabled={busy || i === setup.categories.length - 1} onClick={() => move(c, 1)} aria-label={`Move ${c.name} down`}>Down</button>
                <button className={ACTION} disabled={busy} onClick={() => { setDraft(toDraft(c)); setNotice(''); }} data-testid="desk-document-category-edit">Edit</button>
                <button className={ACTION} disabled={busy} onClick={() => toggle(c)} data-testid="desk-document-category-toggle">{c.isActive ? 'Switch off' : 'Switch on'}</button>
              </span>
            </div>
          </li>
        ))}
      </ul>

      {draft ? (
        <form className="bg-white border border-slate-200 rounded-xl p-4" onSubmit={(e) => { e.preventDefault(); save(draft); }} data-testid="desk-document-category-form">
          <h2 className="text-sm font-semibold text-slate-800 mb-3">{draft.id ? 'Edit category' : 'New category'}</h2>
          <div className="grid sm:grid-cols-2 gap-3 mb-3">
            <div>
              <label className={LABEL} htmlFor="dcName">Name</label>
              <input id="dcName" className={INPUT} required maxLength={NAME_MAX} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} data-testid="desk-document-category-form-name" />
            </div>
            <div>
              <label className={LABEL} htmlFor="dcSensitivity">Suggested sensitivity</label>
              <select id="dcSensitivity" className={INPUT} required value={draft.sensitivity} onChange={(e) => setDraft({ ...draft, sensitivity: e.target.value })} data-testid="desk-document-category-form-sensitivity">
                <option value="">Choose…</option>
                {setup.sensitivities.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className={LABEL} htmlFor="dcDescription">What goes in it (shown when attaching)</label>
              <input id="dcDescription" className={INPUT} maxLength={DESCRIPTION_MAX} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} data-testid="desk-document-category-form-description" />
            </div>
          </div>
          <p className="text-xs text-slate-500 mb-3">Changing the suggestion affects files attached from now on. Files already attached keep their sensitivity.</p>
          <div className="flex gap-3 items-center">
            <button type="submit" disabled={busy || !draft.name.trim() || !draft.sensitivity} className="px-4 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-60" style={PRIMARY} data-testid="desk-document-category-save">Save category</button>
            <button type="button" className={ACTION} onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </form>
      ) : (
        <button className="px-4 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-60" style={PRIMARY} disabled={busy} onClick={() => { setDraft(emptyDraft()); setNotice(''); }} data-testid="desk-document-category-add">Add category</button>
      )}
    </div>
  );
}
