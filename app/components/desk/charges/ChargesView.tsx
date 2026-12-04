'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ApiError, api } from '@/components/desk/accounts/account-api';
import type { listCharges } from '@/lib/desk/charge-approval';
import { APPROVAL_LABELS, chargeAmountLine, TAB_LABELS } from '@/lib/desk/charge-view';
import { dollars } from '@/lib/desk/plan-view';
import { ChargeActions } from './ChargeActions';

type Charges = Awaited<ReturnType<typeof listCharges>>;
type Tab = keyof typeof TAB_LABELS;

const INPUT = 'border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white min-w-0';
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { dateStyle: 'medium' }) : '—');
const thisMonth = () => new Date().toISOString().slice(0, 7);

/**
 * Module 58: overage charges to approve (oldest first), flagged work, and the
 * month's approved and waived charges. Amounts only for those who see prices;
 * a Pod Leader sees the flags to verify in the pods they lead.
 */
export function ChargesView() {
  const [tab, setTab] = useState<Tab>('PENDING');
  const [period, setPeriod] = useState(thisMonth());
  const [data, setData] = useState<Charges | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const q = new URLSearchParams({ tab, ...(tab === 'APPROVED' || tab === 'WAIVED' ? { period } : {}) });
      setData(await api<Charges>(`/api/desk/charges?${q}`));
    } catch (err) {
      setData(null);
      setError(err instanceof ApiError ? err.message : 'Could not load the charges.');
    }
  }, [tab, period]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="grid gap-4" data-testid="desk-charges">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Charges</h1>
        <p className="text-sm text-slate-500 mt-1">
          Overage charges are recorded when work is completed and wait here for approval. Approved charges are eligible for invoicing; waived ones charge nothing.
          Flags from the pods, the Pod Leader&apos;s check and the Account Manager&apos;s review are shown to the approver, and none is required.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="tablist">
        {(Object.keys(TAB_LABELS) as Tab[]).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t}
            className={`px-3 py-1.5 text-sm rounded-lg border ${tab === t ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'}`}
            onClick={() => setTab(t)} data-testid={`desk-charges-tab-${t.toLowerCase()}`}>{TAB_LABELS[t]}</button>
        ))}
        {(tab === 'APPROVED' || tab === 'WAIVED') && (
          <input type="month" className={INPUT} value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} data-testid="desk-charges-period" aria-label="Month" />
        )}
      </div>
      {notice && <p className="text-sm text-emerald-700" role="status" data-testid="desk-charges-notice">{notice}</p>}
      {error && <p className="text-sm text-red-700" role="alert" data-testid="desk-charges-error">{error}</p>}
      {data && !data.items.length && <p className="text-sm text-slate-500" data-testid="desk-charges-empty">Nothing here.</p>}
      {data && data.items.length > 0 && (
        <ul className="grid gap-3" data-testid="desk-charges-list">
          {data.items.map((c) => (
            <li key={c.id} className="border border-slate-200 rounded-lg p-3 bg-white grid gap-2" data-testid="desk-charge-row">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-medium text-slate-900">
                  {c.opens ? <Link href={`/desk-ops/tasks/${c.id}`} className="hover:underline">#{c.reference} {c.title}</Link> : <>#{c.reference} {c.title}</>}
                </p>
                <p className="text-xs text-slate-500">{c.agency.name} · {c.typeLabel} · completed {day(c.completedAt)}{c.periodLabel ? ` · ${c.periodLabel}` : ''}</p>
              </div>
              <p className="text-sm text-slate-700" data-testid="desk-charge-status">
                {c.approval ? APPROVAL_LABELS[c.approval] : 'No charge (flagged work)'}
                {'cents' in c && c.approval ? ` · ${chargeAmountLine(c)}` : ''}
                {c.decidedBy ? ` · by ${c.decidedBy}, ${day(c.decidedAt)}` : ''}
              </p>
              {(c.flag || c.reviewedAt) && (
                <p className="text-xs text-slate-600" data-testid="desk-charge-steps">
                  {c.flag && <>Flagged by {c.flag.by}{c.flag.note ? `: “${c.flag.note}”` : ''}{c.verifiedAt ? ' · verified' : ' · not verified yet'}</>}
                  {c.flag && c.reviewedAt ? ' · ' : ''}
                  {c.reviewedAt && <>Reviewed by the Account Manager {day(c.reviewedAt)}</>}
                </p>
              )}
              {'monthReducedCents' in c && c.monthReducedCents !== null && c.approval === 'PENDING' && (c.can.approve || c.can.waive) && (
                <p className="text-xs text-slate-500" data-testid="desk-charge-limit">
                  Taken off this agency&apos;s charges for {c.periodLabel} so far: {dollars(c.monthReducedCents)}
                  {data.limit ? ` · your limit ${data.limit.limitCents === null ? 'none' : dollars(data.limit.limitCents)} a month` : ''}
                </p>
              )}
              <ChargeActions taskId={c.id} can={c.can} pricing={c.pricing} cents={'cents' in c ? c.cents : null}
                onDone={(_, message) => { setNotice(`#${c.reference}: ${message}`); void load(); }} />
            </li>
          ))}
        </ul>
      )}
      {data?.more && <p className="text-xs text-slate-500">Showing the first 200.</p>}
    </div>
  );
}
