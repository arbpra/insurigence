'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useAdminAuth } from '../../../layout';
import { Briefcase, Check, Pencil, Plus, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { cn } from '@/components/ui';
import { AdminHero, GgEmptyRow, GgLoading, GgNote, GgPill, GgSwitch, HeroMark, PageWash, gg } from '@/components/admin/gg';

interface AppetiteRule {
  id: string;
  version: number;
  isActive: boolean;
}

interface Carrier {
  id: string;
  name: string;
  marketType: string;
  enabled: boolean;
  priorityRank: number;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  appetiteRules: AppetiteRule[];
  _count: { appetiteGuides: number };
}

export default function CarriersPage() {
  const params = useParams();
  const agencyId = params.id as string;
  const { authFetch } = useAdminAuth();

  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [newCarrier, setNewCarrier] = useState({ 
    name: '', 
    marketType: 'STANDARD',
    priorityRank: 100,
    notes: '',
  });
  const [isCreating, setIsCreating] = useState(false);
  const [editingCarrier, setEditingCarrier] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Partial<Carrier>>({});

  useEffect(() => {
    fetchCarriers();
  }, [agencyId]);

  const fetchCarriers = async () => {
    try {
      const res = await authFetch(`/api/super-admin/agencies/${agencyId}/carriers`);
      if (res.ok) {
        const data = await res.json();
        setCarriers(data.carriers);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const createCarrier = async () => {
    if (!newCarrier.name.trim()) return;
    setIsCreating(true);
    try {
      const res = await authFetch(`/api/super-admin/agencies/${agencyId}/carriers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newCarrier),
      });
      if (res.ok) {
        setNewCarrier({ name: '', marketType: 'STANDARD', priorityRank: 100, notes: '' });
        setShowCreate(false);
        fetchCarriers();
      }
    } finally {
      setIsCreating(false);
    }
  };

  const toggleEnabled = async (carrierId: string, enabled: boolean) => {
    await authFetch(`/api/super-admin/agencies/${agencyId}/carriers/${carrierId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !enabled }),
    });
    fetchCarriers();
  };

  const saveEdit = async () => {
    if (!editingCarrier) return;
    await authFetch(`/api/super-admin/agencies/${agencyId}/carriers/${editingCarrier}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(editForm),
    });
    setEditingCarrier(null);
    setEditForm({});
    fetchCarriers();
  };

  const deleteCarrier = async (carrierId: string) => {
    if (!confirm('Are you sure you want to delete this carrier? This will also delete all appetite rules and guides.')) return;
    await authFetch(`/api/super-admin/agencies/${agencyId}/carriers/${carrierId}`, {
      method: 'DELETE',
    });
    fetchCarriers();
  };

  const startEdit = (carrier: Carrier) => {
    setEditingCarrier(carrier.id);
    setEditForm({
      name: carrier.name,
      marketType: carrier.marketType,
      priorityRank: carrier.priorityRank,
      notes: carrier.notes || '',
    });
  };

  if (isLoading) {
    return <GgLoading label="Loading carriers" />;
  }

  const editInput = 'rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm shadow-xs focus:border-brand-forest focus:outline-none focus:ring-4 focus:ring-emerald-600/10';

  return (
    <div className={gg.page}>
      <PageWash />
      <AdminHero
        crumbs={[
          { label: 'Super Admin', href: '/super-admin' },
          { label: 'Agencies', href: '/super-admin/agencies' },
          { label: 'Agency', href: `/super-admin/agencies/${agencyId}`, testId: 'link-back' },
          { label: 'Carriers' },
        ]}
        leading={<HeroMark icon={Briefcase} />}
        title="Carrier Registry"
        subtitle="Manage carriers and their appetite rules for this agency"
        actions={
          <button type="button" onClick={() => setShowCreate(!showCreate)} className={gg.btn.primary} data-testid="button-create" aria-expanded={showCreate}>
            {showCreate ? <X className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
            {showCreate ? 'Close' : 'Add Carrier'}
          </button>
        }
      />

      <main className={cn(gg.wrap, 'space-y-8 pt-6 pb-12')}>
        {showCreate && (
          <section className={cn(gg.card, gg.cardBody, 'animate-in fade-in-0 slide-in-from-top-2 duration-200')}>
            <h2 className={cn(gg.h2, 'mb-6')}>New Carrier</h2>
            <div className="grid grid-cols-1 gap-[20px] md:grid-cols-2">
              <div>
                <label htmlFor="carrier-name" className={gg.label}>Name</label>
                <input id="carrier-name" type="text" value={newCarrier.name} onChange={(e) => setNewCarrier({ ...newCarrier, name: e.target.value })} placeholder="e.g., Hartford, Travelers, Markel" className={gg.input} data-testid="input-carrier-name" />
              </div>
              <div>
                <label htmlFor="carrier-market" className={gg.label}>Market Type</label>
                <select id="carrier-market" value={newCarrier.marketType} onChange={(e) => setNewCarrier({ ...newCarrier, marketType: e.target.value })} className={gg.select} data-testid="select-market-type">
                  <option value="STANDARD">Standard Market</option>
                  <option value="EXCESS_SURPLUS">E&S Market</option>
                </select>
              </div>
              <div>
                <label htmlFor="carrier-priority" className={gg.label}>Priority Rank</label>
                <input id="carrier-priority" type="number" value={newCarrier.priorityRank} onChange={(e) => setNewCarrier({ ...newCarrier, priorityRank: parseInt(e.target.value) || 100 })} min={1} className={gg.input} data-testid="input-priority" />
                <p className={gg.hint}>Lower number = higher priority</p>
              </div>
              <div>
                <label htmlFor="carrier-notes" className={gg.label}>Notes (optional)</label>
                <input id="carrier-notes" type="text" value={newCarrier.notes} onChange={(e) => setNewCarrier({ ...newCarrier, notes: e.target.value })} placeholder="Internal notes about this carrier" className={gg.input} data-testid="input-notes" />
              </div>
            </div>
            <div className="mt-8 flex justify-end gap-[12px] border-t border-slate-100 pt-6">
              <button type="button" onClick={() => setShowCreate(false)} className={gg.btn.secondary} data-testid="button-cancel">Cancel</button>
              <button type="button" onClick={createCarrier} disabled={isCreating || !newCarrier.name.trim()} className={gg.btn.primary} data-testid="button-save">
                {isCreating ? 'Adding...' : 'Add Carrier'}
              </button>
            </div>
          </section>
        )}

        <section className={gg.card}>
          <div className={gg.cardHead}>
            <h2 className={cn(gg.h2, 'flex items-center gap-[12px]')}>
              <Briefcase className="h-6 w-6 text-amber-500" aria-hidden="true" />
              Carriers <span className="font-sans text-base font-medium text-slate-400">({carriers.length})</span>
            </h2>
          </div>
          <div className={gg.table.wrap}>
            <table className={cn(gg.table.table, 'min-w-[820px]')}>
              <thead>
                <tr>
                  <th scope="col" className={gg.table.th}>Priority</th>
                  <th scope="col" className={gg.table.th}>Carrier</th>
                  <th scope="col" className={gg.table.th}>Market</th>
                  <th scope="col" className={cn(gg.table.th, 'text-center')}>Appetite Rules</th>
                  <th scope="col" className={cn(gg.table.th, 'text-center')}>Guides</th>
                  <th scope="col" className={cn(gg.table.th, 'text-center')}>Enabled</th>
                  <th scope="col" className={cn(gg.table.th, 'text-right')}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {carriers.length === 0 ? (
                  <GgEmptyRow colSpan={7} icon={Briefcase} title="No carriers yet" hint="Add your first carrier above." />
                ) : (
                  carriers.map((carrier) => (
                    <tr key={carrier.id} className={cn(gg.table.row, editingCarrier === carrier.id && 'bg-emerald-50/50')} data-testid={`row-carrier-${carrier.id}`}>
                      {editingCarrier === carrier.id ? (
                        <>
                          <td className={gg.table.td}>
                            <input type="number" aria-label="Priority rank" value={editForm.priorityRank || 100} onChange={(e) => setEditForm({ ...editForm, priorityRank: parseInt(e.target.value) || 100 })} className={cn(editInput, 'w-20')} min={1} />
                          </td>
                          <td className={gg.table.td}>
                            <input type="text" aria-label="Carrier name" value={editForm.name || ''} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className={cn(editInput, 'w-full')} />
                          </td>
                          <td className={gg.table.td}>
                            <select aria-label="Market type" value={editForm.marketType || 'STANDARD'} onChange={(e) => setEditForm({ ...editForm, marketType: e.target.value })} className={cn(editInput, 'ui-select appearance-none pr-8')}>
                              <option value="STANDARD">Standard</option>
                              <option value="EXCESS_SURPLUS">E&S</option>
                            </select>
                          </td>
                          <td className={cn(gg.table.td, 'text-center text-slate-400')}>-</td>
                          <td className={cn(gg.table.td, 'text-center text-slate-400')}>-</td>
                          <td className={cn(gg.table.td, 'text-center text-slate-400')}>-</td>
                          <td className={cn(gg.table.td, 'text-right')}>
                            <div className="inline-flex items-center gap-1">
                              <button type="button" onClick={saveEdit} className={gg.btn.link}><Check className="h-3.5 w-3.5" aria-hidden="true" />Save</button>
                              <button type="button" onClick={() => { setEditingCarrier(null); setEditForm({}); }} className={cn(gg.btn.link, 'text-slate-600 hover:bg-slate-100 hover:text-slate-900')}>Cancel</button>
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className={gg.table.td}>
                            <span className="inline-flex h-8 min-w-[2.5rem] items-center justify-center rounded-full bg-amber-50 px-2 text-xs font-bold tabular-nums text-amber-700 ring-1 ring-amber-600/15">#{carrier.priorityRank}</span>
                          </td>
                          <td className={gg.table.td}>
                            <span className="font-semibold text-slate-900">{carrier.name}</span>
                            {carrier.notes && <p className="mb-0 mt-0.5 text-xs text-slate-500">{carrier.notes}</p>}
                          </td>
                          <td className={gg.table.td}>
                            {carrier.marketType === 'STANDARD' ? <GgPill>Standard</GgPill> : <GgPill tone="amber">E&S</GgPill>}
                          </td>
                          <td className={cn(gg.table.td, 'text-center')}>
                            {carrier.appetiteRules.length > 0
                              ? <GgPill tone="blue">v{carrier.appetiteRules[0].version}</GgPill>
                              : <span className="text-xs text-slate-400">None</span>}
                          </td>
                          <td className={cn(gg.table.td, 'text-center tabular-nums text-slate-600')}>{carrier._count.appetiteGuides}</td>
                          <td className={cn(gg.table.td, 'text-center')}>
                            <GgSwitch size="sm" checked={carrier.enabled} onChange={() => toggleEnabled(carrier.id, carrier.enabled)} label={`${carrier.name} enabled`} testId={`button-toggle-${carrier.id}`} />
                          </td>
                          <td className={cn(gg.table.td, 'text-right')}>
                            <div className="inline-flex items-center gap-1">
                              <Link href={`/super-admin/agencies/${agencyId}/appetite-rules?carrierId=${carrier.id}`} className={cn(gg.btn.link, 'no-underline')} data-testid={`link-rules-${carrier.id}`}>
                                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />Rules
                              </Link>
                              <button type="button" onClick={() => startEdit(carrier)} className={cn(gg.btn.link, 'text-slate-600 hover:bg-slate-100 hover:text-slate-900')} data-testid={`button-edit-${carrier.id}`}>
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />Edit
                              </button>
                              <button type="button" onClick={() => deleteCarrier(carrier.id)} className={gg.btn.danger} data-testid={`button-delete-${carrier.id}`}>
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Delete
                              </button>
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <GgNote title="How Carrier Registry Works">
          <ul className="mb-0 space-y-1.5 pl-[16px] marker:text-amber-500 list-disc">
            <li>Only <strong className="text-slate-800">enabled</strong> carriers are considered during lead evaluation</li>
            <li><strong className="text-slate-800">Priority rank</strong> determines order when multiple carriers are equally fit</li>
            <li>Each carrier needs <strong className="text-slate-800">appetite rules</strong> configured to be evaluated</li>
            <li>Upload <strong className="text-slate-800">appetite guides</strong> (PDF/DOC) for reference during manual review</li>
          </ul>
        </GgNote>
      </main>
    </div>
  );
}
