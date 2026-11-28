'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ServiceCategory } from '@prisma/client';
import type { getPlans, PlanView } from '@/lib/desk/plan-admin';
import { SERVICE_CATEGORY_LABELS } from '@/lib/desk/billing';
import { PLAN_CATEGORIES, dollars, toCents, toWhole } from '@/lib/desk/plan-view';

type Setup = Awaited<ReturnType<typeof getPlans>>;
type Mode = 'none' | 'units' | 'unlimited';

const INPUT = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white';
const LABEL = 'block text-sm font-medium text-slate-700 mb-1';
const PRIMARY = { backgroundColor: 'var(--brand-primary, #05314c)' };
const CARD = 'bg-white border border-slate-200 rounded-xl p-5 mb-5';
const BUTTON = 'px-4 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-50';
const SECONDARY = 'px-4 py-2 rounded-lg text-sm font-medium border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50';

interface Form {
  code: string;
  name: string;
  price: string;
  startingAt: boolean;
  managedAccounts: string;
  allowances: Record<string, { mode: Mode; units: string }>;
  monthlyCredits: string;
  maxCreditBalance: string;
  fee: string;
  isActive: boolean;
  sortOrder: string;
}

const num = (v: number | null) => (v === null ? '' : String(v));
const money = (v: number | null) => (v === null ? '' : String(v / 100));

function formOf(p: PlanView | null): Form {
  const allowances: Form['allowances'] = {};
  for (const c of PLAN_CATEGORIES) {
    const row = p?.allowances.find((a) => a.category === c);
    allowances[c] = !row ? { mode: 'none', units: '' } : row.monthlyUnits === null ? { mode: 'unlimited', units: '' } : { mode: 'units', units: String(row.monthlyUnits) };
  }
  return {
    code: p?.code ?? '', name: p?.name ?? '', price: money(p?.monthlyPriceCents ?? null), startingAt: p?.priceIsStartingAt ?? false,
    managedAccounts: num(p?.managedAccounts ?? null), allowances, monthlyCredits: num(p?.monthlyCredits ?? null),
    maxCreditBalance: num(p?.maxCreditBalance ?? null), fee: money(p?.implementationFeeCents ?? null), isActive: p?.isActive ?? true,
    sortOrder: num(p?.sortOrder ?? null),
  };
}

/** The form as the API wants it; a field that isn't a number comes back as an error. */
function bodyOf(f: Form): { body?: Record<string, unknown>; error?: string } {
  const price = toCents(f.price);
  const fee = toCents(f.fee);
  const whole = { managedAccounts: toWhole(f.managedAccounts), monthlyCredits: toWhole(f.monthlyCredits), maxCreditBalance: toWhole(f.maxCreditBalance), sortOrder: toWhole(f.sortOrder) };
  if (Number.isNaN(price) || Number.isNaN(fee)) return { error: 'Enter amounts in dollars, for example 1500 or 1500.50.' };
  if (Object.values(whole).some(Number.isNaN)) return { error: 'Managed accounts, credits and the order are whole numbers.' };
  const allowances: { category: string; monthlyUnits: number | null }[] = [];
  for (const c of PLAN_CATEGORIES) {
    const a = f.allowances[c];
    if (a.mode === 'unlimited') allowances.push({ category: c, monthlyUnits: null });
    if (a.mode === 'units') {
      const units = toWhole(a.units);
      if (units === null || Number.isNaN(units)) return { error: `Enter the monthly ${SERVICE_CATEGORY_LABELS[c].toLowerCase()} as a whole number.` };
      allowances.push({ category: c, monthlyUnits: units });
    }
  }
  return {
    body: {
      name: f.name, monthlyPriceCents: price, priceIsStartingAt: f.startingAt, allowances, implementationFeeCents: fee, isActive: f.isActive,
      managedAccounts: whole.managedAccounts, monthlyCredits: whole.monthlyCredits, maxCreditBalance: whole.maxCreditBalance,
      ...(whole.sortOrder === null ? {} : { sortOrder: whole.sortOrder }),
    },
  };
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

const allowanceText = (p: PlanView, c: ServiceCategory) => {
  const row = p.allowances.find((a) => a.category === c);
  return !row ? 'Not set' : row.monthlyUnits === null ? 'Unlimited' : row.monthlyUnits.toLocaleString('en-US');
};
const orNotSet = (v: number | null) => (v === null ? 'Not set' : v.toLocaleString('en-US'));

/** Module 54: plans, prices, allowances, credits and the implementation fee. */
export function PlanManager() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // a plan id, or 'new'
  const [form, setForm] = useState<Form>(formOf(null));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => setSetup(await api<Setup>('/api/desk/admin/plans')), []);
  useEffect(() => { reload().catch((err) => setError(err.message)); }, [reload]);

  const open = (p: PlanView | null) => { setEditing(p?.id ?? 'new'); setForm(formOf(p)); setError(''); setNotice(''); };
  const update = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const setAllowance = (c: string, patch: Partial<{ mode: Mode; units: string }>) =>
    setForm((f) => ({ ...f, allowances: { ...f.allowances, [c]: { ...f.allowances[c], ...patch } } }));

  const save = async (plan: PlanView | null) => {
    const { body, error: invalid } = bodyOf(form);
    if (!body) return setError(invalid!);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = plan
        ? await api<{ notices: string[]; setup: Setup }>(`/api/desk/admin/plans/${plan.id}`, { method: 'PATCH', body: JSON.stringify({ ...body, version: plan.version }) })
        : await api<{ notices: string[]; setup: Setup }>('/api/desk/admin/plans', { method: 'POST', body: JSON.stringify({ ...body, code: form.code }) });
      setSetup(result.setup);
      setEditing(null);
      setNotice([plan ? `${form.name} saved.` : `${form.name} created.`, ...result.notices].join(' '));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  if (!setup) {
    return <div className="p-8 text-sm text-slate-500">{error || 'Loading plans…'}</div>;
  }

  const editor = (plan: PlanView | null) => (
    <div className="mt-4 border-t border-slate-100 pt-4" data-testid="desk-plan-form">
      <div className="grid sm:grid-cols-2 gap-4 mb-4">
        {!plan && (
          <div>
            <label className={LABEL} htmlFor="plan-code">Code</label>
            <input id="plan-code" className={INPUT} maxLength={30} placeholder="CUSTOM_ACME" value={form.code} onChange={(e) => update({ code: e.target.value.toUpperCase() })} data-testid="desk-plan-code" />
            <p className="text-xs text-slate-500 mt-1">Fixed once created.</p>
          </div>
        )}
        <div>
          <label className={LABEL} htmlFor="plan-name">Name</label>
          <input id="plan-name" className={INPUT} maxLength={80} value={form.name} onChange={(e) => update({ name: e.target.value })} data-testid="desk-plan-name" />
        </div>
        <div>
          <label className={LABEL} htmlFor="plan-price">{form.startingAt ? 'Monthly price from ($)' : 'Monthly price ($)'}</label>
          <input id="plan-price" inputMode="decimal" className={INPUT} value={form.price} onChange={(e) => update({ price: e.target.value })} data-testid="desk-plan-price" />
          <label className="flex items-center gap-2 text-xs text-slate-600 mt-2">
            <input type="checkbox" checked={form.startingAt} onChange={(e) => update({ startingAt: e.target.checked })} data-testid="desk-plan-starting-at" />
            Priced per agency: each agency&apos;s agreed price is entered in its setup
          </label>
        </div>
        <div>
          <label className={LABEL} htmlFor="plan-fee">One-time implementation fee ($)</label>
          <input id="plan-fee" inputMode="decimal" className={INPUT} placeholder="Not set" value={form.fee} onChange={(e) => update({ fee: e.target.value })} data-testid="desk-plan-fee" />
        </div>
        <div>
          <label className={LABEL} htmlFor="plan-accounts">Managed accounts included</label>
          <input id="plan-accounts" inputMode="numeric" className={INPUT} placeholder="Not set" value={form.managedAccounts} onChange={(e) => update({ managedAccounts: e.target.value })} data-testid="desk-plan-accounts" />
        </div>
        <div>
          <label className={LABEL} htmlFor="plan-order">Order on lists</label>
          <input id="plan-order" inputMode="numeric" className={INPUT} placeholder="At the end" value={form.sortOrder} onChange={(e) => update({ sortOrder: e.target.value })} data-testid="desk-plan-order" />
        </div>
      </div>

      <h3 className="text-sm font-semibold text-slate-800 mb-1">Monthly allowances</h3>
      <p className="text-xs text-slate-500 mb-3">Work beyond an allowance is overage. Until an allowance is set, completed work of that kind waits unclassified for billing.</p>
      <div className="grid sm:grid-cols-2 gap-3 mb-4">
        {PLAN_CATEGORIES.map((c) => (
          <div key={c} className="flex items-center gap-2">
            <span className="text-sm text-slate-700 w-32 shrink-0">{SERVICE_CATEGORY_LABELS[c]}</span>
            <select className={INPUT} value={form.allowances[c].mode} onChange={(e) => setAllowance(c, { mode: e.target.value as Mode })} data-testid={`desk-plan-allowance-${c}`}>
              <option value="none">Not set</option>
              <option value="units">A number a month</option>
              <option value="unlimited">Unlimited</option>
            </select>
            {form.allowances[c].mode === 'units' && (
              <input inputMode="numeric" className={`${INPUT} w-24`} aria-label={`${SERVICE_CATEGORY_LABELS[c]} a month`} value={form.allowances[c].units} onChange={(e) => setAllowance(c, { units: e.target.value })} data-testid={`desk-plan-units-${c}`} />
            )}
          </div>
        ))}
      </div>

      <h3 className="text-sm font-semibold text-slate-800 mb-1">Remarketing credits</h3>
      <p className="text-xs text-slate-500 mb-3">Remarketing uses credits: 1 for small commercial, generally 3 for middle-market. Credits expire 90 days after issue; none are issued above the maximum balance.</p>
      <div className="grid sm:grid-cols-2 gap-4 mb-4">
        <div>
          <label className={LABEL} htmlFor="plan-credits">Credits a month</label>
          <input id="plan-credits" inputMode="numeric" className={INPUT} placeholder="Not set" value={form.monthlyCredits} onChange={(e) => update({ monthlyCredits: e.target.value })} data-testid="desk-plan-credits" />
        </div>
        <div>
          <label className={LABEL} htmlFor="plan-cap">Maximum balance</label>
          <input id="plan-cap" inputMode="numeric" className={INPUT} placeholder="Not set" value={form.maxCreditBalance} onChange={(e) => update({ maxCreditBalance: e.target.value })} data-testid="desk-plan-cap" />
        </div>
      </div>

      <label className="flex items-center gap-2 text-sm text-slate-700 mb-4">
        <input type="checkbox" checked={form.isActive} onChange={(e) => update({ isActive: e.target.checked })} data-testid="desk-plan-active" />
        Offered to agencies (agencies already on it keep it either way)
      </label>

      <div className="flex gap-2">
        <button type="button" className={BUTTON} style={PRIMARY} disabled={busy} onClick={() => save(plan)} data-testid="desk-plan-save">{plan ? 'Save plan' : 'Create plan'}</button>
        <button type="button" className={SECONDARY} disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
      </div>
    </div>
  );

  return (
    <div className="p-6 max-w-5xl" data-testid="desk-plans">
      <div className="flex items-start justify-between gap-4 mb-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Plans</h1>
          <p className="text-sm text-slate-500 mt-1">What each plan includes each month and what it costs. An agency&apos;s own price, allowances, credits and fee are set in its Desk setup.</p>
        </div>
        {setup.canEdit && editing !== 'new' && (
          <button type="button" className={BUTTON} style={PRIMARY} onClick={() => open(null)} data-testid="desk-plan-new">New plan</button>
        )}
      </div>
      {!setup.canEdit && <p className="text-xs text-slate-500 mb-4" data-testid="desk-plans-readonly">Your position can see the plans but not change them.</p>}
      {!setup.showsPrices && <p className="text-xs text-slate-500 mb-4">Prices are hidden: your position doesn&apos;t include prices and contract amounts.</p>}
      {error && <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4" role="alert">{error}</p>}
      {notice && <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 mb-4" role="status">{notice}</p>}

      {editing === 'new' && (
        <div className={CARD}>
          <h2 className="text-base font-semibold text-slate-800">New plan</h2>
          <p className="text-xs text-slate-500">For example a custom plan agreed with one agency.</p>
          {editor(null)}
        </div>
      )}

      {setup.plans.map((p) => (
        <div key={p.id} className={CARD} data-testid={`desk-plan-${p.code}`}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-800">
                {p.name} <span className="text-xs font-normal text-slate-400">{p.code}</span>
                {!p.isActive && <span className="ml-2 text-xs font-medium text-amber-700 bg-amber-50 rounded px-2 py-0.5">No longer offered</span>}
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                {setup.showsPrices ? `${p.priceIsStartingAt ? 'From ' : ''}${dollars(p.monthlyPriceCents)} a month` : 'Price hidden'}
                {' · '}{p.agencies === 1 ? '1 agency' : `${p.agencies} agencies`}
              </p>
            </div>
            {setup.canEdit && editing !== p.id && (
              <button type="button" className={SECONDARY} onClick={() => open(p)} data-testid={`desk-plan-edit-${p.code}`}>Edit</button>
            )}
          </div>
          {editing === p.id ? editor(p) : (
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2 mt-4 text-sm">
              <div><dt className="text-xs text-slate-500">Managed accounts</dt><dd className="text-slate-800">{orNotSet(p.managedAccounts)}</dd></div>
              {PLAN_CATEGORIES.map((c) => (
                <div key={c}><dt className="text-xs text-slate-500">{SERVICE_CATEGORY_LABELS[c]} a month</dt><dd className="text-slate-800">{allowanceText(p, c)}</dd></div>
              ))}
              <div><dt className="text-xs text-slate-500">Remarketing credits a month</dt><dd className="text-slate-800">{orNotSet(p.monthlyCredits)}</dd></div>
              <div><dt className="text-xs text-slate-500">Maximum credit balance</dt><dd className="text-slate-800">{orNotSet(p.maxCreditBalance)}</dd></div>
              {setup.showsPrices && <div><dt className="text-xs text-slate-500">Implementation fee</dt><dd className="text-slate-800">{p.implementationFeeCents === null ? 'Not set' : `${dollars(p.implementationFeeCents)} one-time`}</dd></div>}
            </dl>
          )}
        </div>
      ))}
    </div>
  );
}
