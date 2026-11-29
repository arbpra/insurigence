'use client';

import { useCallback, useEffect, useState } from 'react';
import type { PriceBasis, TaskType } from '@prisma/client';
import type { getPrices, PriceView } from '@/lib/desk/price-admin';
import { TASK_TYPE_LABELS } from '@/lib/desk/service-levels';
import { dollars, toCents, toWhole } from '@/lib/desk/plan-view';
import { PRICE_BASIS_LABELS } from '@/lib/desk/pricing';

type List = Awaited<ReturnType<typeof getPrices>>;

const INPUT = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white';
const LABEL = 'block text-sm font-medium text-slate-700 mb-1';
const PRIMARY = { backgroundColor: 'var(--brand-primary, #05314c)' };
const CARD = 'bg-white border border-slate-200 rounded-xl p-5 mb-5';
const BUTTON = 'px-4 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-50';
const SECONDARY = 'px-4 py-2 rounded-lg text-sm font-medium border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50';
/** QA reviews are never charged, so they are never offered. */
const TYPES = (Object.keys(TASK_TYPE_LABELS) as TaskType[]).filter((t) => t !== 'QA_REVIEW');

interface Form {
  code: string;
  name: string;
  taskTypes: TaskType[];
  basis: PriceBasis;
  low: string;
  high: string;
  lowIsFrom: boolean;
  highIsFrom: boolean;
  rush: string;
  isActive: boolean;
  sortOrder: string;
  plans: Record<string, { low: string; high: string }>;
}

const money = (v: number | null) => (v === null ? '' : String(v / 100));

function formOf(p: PriceView | null, list: List): Form {
  const plans: Form['plans'] = {};
  for (const plan of list.plans) {
    const own = p?.planPrices.find((pp) => pp.planId === plan.id);
    plans[plan.id] = { low: money(own?.lowCents ?? null), high: money(own?.highCents ?? null) };
  }
  return {
    code: p?.code ?? '', name: p?.name ?? '', taskTypes: p?.taskTypes ?? [], basis: p?.basis ?? 'COMPLEXITY',
    low: money(p?.lowCents ?? null), high: money(p?.highCents ?? null), lowIsFrom: p?.lowIsFrom ?? false, highIsFrom: p?.highIsFrom ?? false,
    rush: String(p?.rushPercent ?? 50), isActive: p?.isActive ?? true, sortOrder: p ? String(p.sortOrder) : '', plans,
  };
}

function bodyOf(f: Form): { body?: Record<string, unknown>; error?: string } {
  const low = toCents(f.low);
  const high = toCents(f.high);
  const rush = toWhole(f.rush);
  const order = toWhole(f.sortOrder);
  const planPrices = Object.entries(f.plans).map(([planId, v]) => ({ planId, lowCents: toCents(v.low), highCents: toCents(v.high) }));
  if ([low, high, ...planPrices.flatMap((p) => [p.lowCents, p.highCents])].some((v) => Number.isNaN(v))) return { error: 'Enter prices in dollars, for example 15 or 17.50.' };
  if (rush === null || Number.isNaN(rush) || Number.isNaN(order)) return { error: 'The rush surcharge and the order are whole numbers.' };
  if (!f.taskTypes.length) return { error: 'Choose the request types this price is for.' };
  return {
    body: {
      name: f.name, taskTypes: f.taskTypes, basis: f.basis, lowCents: low, highCents: high, lowIsFrom: f.lowIsFrom, highIsFrom: f.highIsFrom,
      rushPercent: rush, isActive: f.isActive, planPrices: planPrices.filter((p) => p.lowCents !== null || p.highCents !== null),
      ...(order === null ? {} : { sortOrder: order }),
    },
  };
}

async function api<T>(url: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status });
  return { status: res.status, data };
}

const amount = (cents: number | null, from: boolean) => (cents === null ? 'No price' : `${from ? 'from ' : ''}${dollars(cents)}`);

/** Module 55: the overage price list, below the plans. Only for positions that see prices. */
export function PriceManager() {
  const [list, setList] = useState<List | null>(null);
  const [hidden, setHidden] = useState(false);
  const [editing, setEditing] = useState<string | null>(null); // a price id, or 'new'
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => setList((await api<List>('/api/desk/admin/prices')).data), []);
  useEffect(() => {
    reload().catch((err: Error & { status?: number }) => (err.status === 403 ? setHidden(true) : setError(err.message)));
  }, [reload]);

  if (hidden) return null;
  if (!list) return <div className="px-6 pb-8 text-sm text-slate-500">{error || 'Loading prices…'}</div>;

  const open = (p: PriceView | null) => { setEditing(p?.id ?? 'new'); setForm(formOf(p, list)); setError(''); setNotice(''); };
  const update = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const toggleType = (t: TaskType) => setForm((f) => (f ? { ...f, taskTypes: f.taskTypes.includes(t) ? f.taskTypes.filter((x) => x !== t) : [...f.taskTypes, t] } : f));

  const save = async (price: PriceView | null) => {
    if (!form) return;
    const { body, error: invalid } = bodyOf(form);
    if (!body) return setError(invalid!);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data } = price
        ? await api<{ notices: string[]; list: List }>(`/api/desk/admin/prices/${price.id}`, { method: 'PATCH', body: JSON.stringify({ ...body, version: price.version }) })
        : await api<{ notices: string[]; list: List }>('/api/desk/admin/prices', { method: 'POST', body: JSON.stringify({ ...body, code: form.code }) });
      setList(data.list);
      setEditing(null);
      setNotice([price ? `${form.name} saved.` : `${form.name} created.`, ...data.notices].join(' '));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const editor = (price: PriceView | null) => {
    if (!form) return null;
    const labels = PRICE_BASIS_LABELS[form.basis];
    return (
      <div className="mt-4 border-t border-slate-100 pt-4" data-testid="desk-price-form">
        <div className="grid sm:grid-cols-2 gap-4 mb-4">
          {!price && (
            <div>
              <label className={LABEL} htmlFor="price-code">Code</label>
              <input id="price-code" className={INPUT} maxLength={40} placeholder="LOSS_RUNS" value={form.code} onChange={(e) => update({ code: e.target.value.toUpperCase() })} data-testid="desk-price-code" />
              <p className="text-xs text-slate-500 mt-1">Fixed once created.</p>
            </div>
          )}
          <div>
            <label className={LABEL} htmlFor="price-name">Name</label>
            <input id="price-name" className={INPUT} maxLength={80} value={form.name} onChange={(e) => update({ name: e.target.value })} data-testid="desk-price-name" />
          </div>
          <div>
            <label className={LABEL} htmlFor="price-basis">Depends on</label>
            <select id="price-basis" className={INPUT} value={form.basis} onChange={(e) => update({ basis: e.target.value as PriceBasis })} data-testid="desk-price-basis">
              {(Object.keys(PRICE_BASIS_LABELS) as PriceBasis[]).map((b) => <option key={b} value={b}>{PRICE_BASIS_LABELS[b].basis}</option>)}
            </select>
          </div>
          {(['low', 'high'] as const).map((tier) => (
            <div key={tier}>
              <label className={LABEL} htmlFor={`price-${tier}`}>{labels[tier]} ($)</label>
              <input id={`price-${tier}`} inputMode="decimal" className={INPUT} placeholder="No price" value={form[tier]} onChange={(e) => update({ [tier]: e.target.value })} data-testid={`desk-price-${tier}`} />
              <label className="flex items-center gap-2 text-xs text-slate-600 mt-2">
                <input type="checkbox" checked={tier === 'low' ? form.lowIsFrom : form.highIsFrom} onChange={(e) => update(tier === 'low' ? { lowIsFrom: e.target.checked } : { highIsFrom: e.target.checked })} />
                A &quot;from&quot; price: the least it costs, reviewed when the charge is approved
              </label>
            </div>
          ))}
          <div>
            <label className={LABEL} htmlFor="price-rush">Rush surcharge (%)</label>
            <input id="price-rush" inputMode="numeric" className={INPUT} value={form.rush} onChange={(e) => update({ rush: e.target.value })} data-testid="desk-price-rush" />
          </div>
          <div>
            <label className={LABEL} htmlFor="price-order">Order on the list</label>
            <input id="price-order" inputMode="numeric" className={INPUT} placeholder="At the end" value={form.sortOrder} onChange={(e) => update({ sortOrder: e.target.value })} />
          </div>
        </div>

        <h3 className="text-sm font-semibold text-slate-800 mb-1">Request types it prices</h3>
        <p className="text-xs text-slate-500 mb-2">A request type can be on one price in use at most. QA reviews are never charged.</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 mb-4">
          {TYPES.map((t) => (
            <label key={t} className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={form.taskTypes.includes(t)} onChange={() => toggleType(t)} data-testid={`desk-price-type-${t}`} />
              {TASK_TYPE_LABELS[t]}
            </label>
          ))}
        </div>

        <h3 className="text-sm font-semibold text-slate-800 mb-1">A plan&apos;s own prices</h3>
        <p className="text-xs text-slate-500 mb-2">Empty: the prices above.</p>
        <div className="grid gap-2 mb-4">
          {list.plans.map((plan) => (
            <div key={plan.id} className="grid grid-cols-3 gap-2 items-center">
              <span className="text-sm text-slate-700">{plan.name}</span>
              {(['low', 'high'] as const).map((tier) => (
                <input key={tier} inputMode="decimal" className={INPUT} placeholder={`${labels[tier]}: as above`} aria-label={`${plan.name}: ${labels[tier]}`}
                  value={form.plans[plan.id]?.[tier] ?? ''} onChange={(e) => update({ plans: { ...form.plans, [plan.id]: { ...form.plans[plan.id], [tier]: e.target.value } } })}
                  data-testid={`desk-price-plan-${plan.code}-${tier}`} />
              ))}
            </div>
          ))}
        </div>

        <label className="flex items-center gap-2 text-sm text-slate-700 mb-4">
          <input type="checkbox" checked={form.isActive} onChange={(e) => update({ isActive: e.target.checked })} data-testid="desk-price-active" />
          In use (charges already recorded keep their price either way)
        </label>
        <div className="flex gap-2">
          <button type="button" className={BUTTON} style={PRIMARY} disabled={busy} onClick={() => save(price)} data-testid="desk-price-save">{price ? 'Save price' : 'Create price'}</button>
          <button type="button" className={SECONDARY} disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
        </div>
      </div>
    );
  };

  return (
    <div className="px-6 pb-8 max-w-5xl" data-testid="desk-prices">
      <div className="flex items-start justify-between gap-4 mb-2">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Overage prices</h2>
          <p className="text-sm text-slate-500 mt-1">
            What work beyond a plan&apos;s allowance costs, recorded when it is completed. Complex / Custom work is priced individually.
            Subtasks, QA reviews and corrections of our own work are never charged.
          </p>
        </div>
        {list.canEdit && editing !== 'new' && <button type="button" className={BUTTON} style={PRIMARY} onClick={() => open(null)} data-testid="desk-price-new">New price</button>}
      </div>
      {!list.canEdit && <p className="text-xs text-slate-500 mb-4" data-testid="desk-prices-readonly">Your position can see the prices but not change them.</p>}
      {error && <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4" role="alert">{error}</p>}
      {notice && <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 mb-4" role="status">{notice}</p>}
      {!list.prices.length && editing !== 'new' && <p className="text-sm text-slate-500 mb-4">No prices yet: overages are recorded without a price until there are.</p>}

      {editing === 'new' && <div className={CARD}><h3 className="text-base font-semibold text-slate-800">New price</h3>{editor(null)}</div>}

      {list.prices.map((p) => {
        const labels = PRICE_BASIS_LABELS[p.basis];
        return (
          <div key={p.id} className={CARD} data-testid={`desk-price-${p.code}`}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-slate-800">
                  {p.name} <span className="text-xs font-normal text-slate-400">{p.code}</span>
                  {!p.isActive && <span className="ml-2 text-xs font-medium text-amber-700 bg-amber-50 rounded px-2 py-0.5">Not in use</span>}
                </h3>
                <p className="text-sm text-slate-600 mt-1">
                  {labels.low} {amount(p.lowCents, p.lowIsFrom)} · {labels.high} {amount(p.highCents, p.highIsFrom)} · rush +{p.rushPercent} %
                </p>
                <p className="text-xs text-slate-500 mt-1">For: {p.taskTypes.map((t) => TASK_TYPE_LABELS[t]).join(', ')}</p>
                {p.planPrices.map((pp) => (
                  <p key={pp.planId} className="text-xs text-slate-500">
                    {pp.planName}: {labels.low} {pp.lowCents === null ? 'as above' : dollars(pp.lowCents)} · {labels.high} {pp.highCents === null ? 'as above' : dollars(pp.highCents)}
                  </p>
                ))}
              </div>
              {list.canEdit && editing !== p.id && <button type="button" className={SECONDARY} onClick={() => open(p)} data-testid={`desk-price-edit-${p.code}`}>Edit</button>}
            </div>
            {editing === p.id && editor(p)}
          </div>
        );
      })}
    </div>
  );
}
