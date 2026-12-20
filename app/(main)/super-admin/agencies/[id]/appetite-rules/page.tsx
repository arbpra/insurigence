'use client';

import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useAdminAuth } from '../../../layout';
import { Ban, CheckCircle, Factory, MapPin, Pencil, Plus, ShieldCheck, SlidersHorizontal, Trash2, TrendingUp, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/components/ui';
import { AdminHero, GgEmptyRow, GgLoading, GgNote, GgPill, HeroMark, PageWash, gg } from '@/components/admin/gg';

type ListField = 'allowedIndustries' | 'excludedIndustries' | 'allowedStates' | 'excludedStates';

interface Carrier {
  id: string;
  name: string;
  marketType: string;
}

interface AppetiteRule {
  id: string;
  carrierId: string;
  carrier: { id: string; name: string; marketType: string };
  lob: string;
  version: number;
  allowedIndustries: string[];
  excludedIndustries: string[];
  allowedStates: string[];
  excludedStates: string[];
  minRevenue: number | null;
  maxRevenue: number | null;
  minEmployees: number | null;
  maxEmployees: number | null;
  minYearsInBusiness: number | null;
  lossHistoryYears: number;
  maxLossCount: number | null;
  maxLossAmount: number | null;
  summary: string | null;
  isActive: boolean;
  isAgencyOverride: boolean;
  createdAt: string;
}

const US_STATES = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA',
  'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ',
  'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'
];

const COMMON_INDUSTRIES = [
  'Construction', 'Manufacturing', 'Retail', 'Restaurant', 'Healthcare',
  'Technology', 'Real Estate', 'Professional Services', 'Transportation',
  'Wholesale', 'Agriculture', 'Hospitality', 'Automotive', 'Education'
];

export default function AppetiteRulesPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const agencyId = params.id as string;
  const filterCarrierId = searchParams.get('carrierId');
  const { authFetch } = useAdminAuth();

  const [rules, setRules] = useState<AppetiteRule[]>([]);
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [editingRule, setEditingRule] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const [formData, setFormData] = useState({
    carrierId: filterCarrierId || '',
    lob: 'COMMERCIAL_GL',
    allowedIndustries: [] as string[],
    excludedIndustries: [] as string[],
    allowedStates: [] as string[],
    excludedStates: [] as string[],
    minRevenue: '',
    maxRevenue: '',
    minEmployees: '',
    maxEmployees: '',
    minYearsInBusiness: '',
    maxLossCount: '',
    maxLossAmount: '',
    summary: '',
  });

  useEffect(() => {
    fetchData();
  }, [agencyId]);

  useEffect(() => {
    if (filterCarrierId) {
      setFormData(prev => ({ ...prev, carrierId: filterCarrierId }));
      setShowCreate(true);
    }
  }, [filterCarrierId]);

  const fetchData = async () => {
    try {
      const [rulesRes, carriersRes] = await Promise.all([
        authFetch(`/api/super-admin/agencies/${agencyId}/appetite-rules`),
        authFetch(`/api/super-admin/agencies/${agencyId}/carriers`),
      ]);
      if (rulesRes.ok && carriersRes.ok) {
        const rulesData = await rulesRes.json();
        const carriersData = await carriersRes.json();
        setRules(rulesData.rules);
        setCarriers(carriersData.carriers);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const resetForm = () => {
    setFormData({
      carrierId: filterCarrierId || '',
      lob: 'COMMERCIAL_GL',
      allowedIndustries: [],
      excludedIndustries: [],
      allowedStates: [],
      excludedStates: [],
      minRevenue: '',
      maxRevenue: '',
      minEmployees: '',
      maxEmployees: '',
      minYearsInBusiness: '',
      maxLossCount: '',
      maxLossAmount: '',
      summary: '',
    });
  };

  const createRule = async () => {
    if (!formData.carrierId) return;
    setIsCreating(true);
    try {
      const payload = {
        carrierId: formData.carrierId,
        lob: formData.lob,
        allowedIndustries: formData.allowedIndustries,
        excludedIndustries: formData.excludedIndustries,
        allowedStates: formData.allowedStates,
        excludedStates: formData.excludedStates,
        minRevenue: formData.minRevenue ? parseInt(formData.minRevenue) : null,
        maxRevenue: formData.maxRevenue ? parseInt(formData.maxRevenue) : null,
        minEmployees: formData.minEmployees ? parseInt(formData.minEmployees) : null,
        maxEmployees: formData.maxEmployees ? parseInt(formData.maxEmployees) : null,
        minYearsInBusiness: formData.minYearsInBusiness ? parseInt(formData.minYearsInBusiness) : null,
        maxLossCount: formData.maxLossCount ? parseInt(formData.maxLossCount) : null,
        maxLossAmount: formData.maxLossAmount ? parseInt(formData.maxLossAmount) : null,
        summary: formData.summary || null,
      };

      const res = await authFetch(`/api/super-admin/agencies/${agencyId}/appetite-rules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        resetForm();
        setShowCreate(false);
        fetchData();
      }
    } finally {
      setIsCreating(false);
    }
  };

  const toggleActive = async (ruleId: string, isActive: boolean) => {
    await authFetch(`/api/super-admin/agencies/${agencyId}/appetite-rules/${ruleId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !isActive }),
    });
    fetchData();
  };

  const deleteRule = async (ruleId: string) => {
    if (!confirm('Are you sure you want to delete this rule?')) return;
    await authFetch(`/api/super-admin/agencies/${agencyId}/appetite-rules/${ruleId}`, {
      method: 'DELETE',
    });
    fetchData();
  };

  const editRule = (rule: AppetiteRule) => {
    setEditingRule(rule.id);
    setFormData({
      carrierId: rule.carrierId,
      lob: rule.lob,
      allowedIndustries: rule.allowedIndustries,
      excludedIndustries: rule.excludedIndustries,
      allowedStates: rule.allowedStates,
      excludedStates: rule.excludedStates,
      minRevenue: rule.minRevenue?.toString() || '',
      maxRevenue: rule.maxRevenue?.toString() || '',
      minEmployees: rule.minEmployees?.toString() || '',
      maxEmployees: rule.maxEmployees?.toString() || '',
      minYearsInBusiness: rule.minYearsInBusiness?.toString() || '',
      maxLossCount: rule.maxLossCount?.toString() || '',
      maxLossAmount: rule.maxLossAmount?.toString() || '',
      summary: rule.summary || '',
    });
    setShowCreate(true);
  };

  const toggleArrayItem = (field: 'allowedIndustries' | 'excludedIndustries' | 'allowedStates' | 'excludedStates', item: string) => {
    setFormData(prev => {
      const arr = prev[field];
      if (arr.includes(item)) {
        return { ...prev, [field]: arr.filter(i => i !== item) };
      } else {
        return { ...prev, [field]: [...arr, item] };
      }
    });
  };

  const filteredRules = filterCarrierId 
    ? rules.filter(r => r.carrierId === filterCarrierId)
    : rules;

  if (isLoading) {
    return <GgLoading label="Loading appetite rules" />;
  }

  const selectedCarrier = carriers.find(c => c.id === formData.carrierId);

  /** A box of toggle chips; allowed picks are green, excluded picks are rose. */
  const chipBox = (field: ListField, items: { label: string; value: string }[], label: string, kind: 'allow' | 'exclude', scroll = false) => (
    <div>
      <p className="mb-2 text-xs font-semibold text-slate-600">{label}</p>
      <div className={cn('flex flex-wrap gap-1.5 rounded-2xl bg-slate-50/80 p-[12px] ring-1 ring-slate-200/70', scroll && 'max-h-40 overflow-y-auto')} role="group" aria-label={label}>
        {items.map(({ label: l, value }) => {
          const on = formData[field].includes(value);
          return (
            <button
              key={`${field}-${value}`}
              type="button"
              aria-pressed={on}
              onClick={() => toggleArrayItem(field, value)}
              className={cn('rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-colors',
                on
                  ? kind === 'allow' ? 'bg-brand-forest text-white ring-brand-forest' : 'bg-rose-600 text-white ring-rose-600'
                  : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-100 hover:text-slate-900')}
            >
              {l}
            </button>
          );
        })}
      </div>
    </div>
  );

  const numberField = (key: 'minRevenue' | 'maxRevenue' | 'minEmployees' | 'maxEmployees' | 'minYearsInBusiness' | 'maxLossCount' | 'maxLossAmount', label: string, placeholder: string) => (
    <div>
      <label htmlFor={`rule-${key}`} className={gg.label}>{label}</label>
      <input id={`rule-${key}`} type="number" value={formData[key]} onChange={(e) => setFormData({ ...formData, [key]: e.target.value })} placeholder={placeholder} className={gg.input} />
    </div>
  );

  const group = (icon: LucideIcon, title: string, children: React.ReactNode) => {
    const Icon = icon;
    return (
      <div className="border-t border-slate-100 pt-6">
        <h3 className="mb-[16px] flex items-center gap-2 text-[15px] font-semibold text-slate-900">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-50 text-brand-forest" aria-hidden="true"><Icon className="h-4 w-4" /></span>
          {title}
        </h3>
        {children}
      </div>
    );
  };

  const states = US_STATES.map((st) => ({ label: st, value: st }));
  const industries = COMMON_INDUSTRIES.map((ind) => ({ label: ind, value: ind.toLowerCase() }));

  return (
    <div className={gg.page}>
      <PageWash />
      <AdminHero
        crumbs={[
          { label: 'Super Admin', href: '/super-admin' },
          { label: 'Agencies', href: '/super-admin/agencies' },
          { label: 'Agency', href: `/super-admin/agencies/${agencyId}` },
          { label: 'Carriers', href: `/super-admin/agencies/${agencyId}/carriers`, testId: 'link-back' },
          { label: 'Appetite Rules' },
        ]}
        leading={<HeroMark icon={SlidersHorizontal} />}
        title="Appetite Rules"
        badges={filterCarrierId && selectedCarrier ? <GgPill tone="amber">{selectedCarrier.name}</GgPill> : undefined}
        subtitle={filterCarrierId && selectedCarrier ? <>Filtering by: {selectedCarrier.name}</> : 'What each carrier will write, used when leads are evaluated'}
        actions={
          <button
            type="button"
            onClick={() => { setShowCreate(!showCreate); if (showCreate) { resetForm(); setEditingRule(null); } }}
            className={showCreate ? gg.btn.secondary : gg.btn.primary}
            data-testid="button-create"
          >
            {showCreate ? <X className="h-4 w-4" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
            {showCreate ? 'Cancel' : 'Add Rule'}
          </button>
        }
      />

      <main className={cn(gg.wrap, 'space-y-8 pt-6 pb-12')}>
        {showCreate && (
          <section className={cn(gg.card, gg.cardBody, 'animate-in fade-in-0 slide-in-from-top-2 duration-200')}>
            <h2 className={cn(gg.h2, 'mb-6')}>{editingRule ? 'Edit Appetite Rule' : 'New Appetite Rule'}</h2>

            <div className="grid grid-cols-1 gap-[20px] pb-6 md:grid-cols-2">
              <div>
                <label htmlFor="rule-carrier" className={gg.label}>Carrier</label>
                <select id="rule-carrier" value={formData.carrierId} onChange={(e) => setFormData({ ...formData, carrierId: e.target.value })} className={gg.select} disabled={!!editingRule} data-testid="select-carrier">
                  <option value="">Select Carrier</option>
                  {carriers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} ({c.marketType === 'STANDARD' ? 'Standard' : 'E&S'})</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="rule-lob" className={gg.label}>Line of Business</label>
                <select id="rule-lob" value={formData.lob} onChange={(e) => setFormData({ ...formData, lob: e.target.value })} className={gg.select} disabled={!!editingRule} data-testid="select-lob">
                  <option value="COMMERCIAL_GL">Commercial GL</option>
                </select>
              </div>
            </div>

            <div className="space-y-6">
              {group(MapPin, 'Geographic Restrictions', (
                <div className="grid grid-cols-1 gap-[20px] lg:grid-cols-2">
                  {chipBox('allowedStates', states, 'Allowed States (leave empty for all)', 'allow', true)}
                  {chipBox('excludedStates', states, 'Excluded States', 'exclude', true)}
                </div>
              ))}

              {group(Factory, 'Industry Restrictions', (
                <div className="grid grid-cols-1 gap-[20px] lg:grid-cols-2">
                  {chipBox('allowedIndustries', industries, 'Allowed Industries (leave empty for all)', 'allow')}
                  {chipBox('excludedIndustries', industries, 'Excluded Industries', 'exclude')}
                </div>
              ))}

              {group(TrendingUp, 'Financial & Size Limits', (
                <div className="grid grid-cols-2 gap-[16px] lg:grid-cols-4">
                  {numberField('minRevenue', 'Min Revenue ($)', 'No min')}
                  {numberField('maxRevenue', 'Max Revenue ($)', 'No max')}
                  {numberField('minEmployees', 'Min Employees', 'No min')}
                  {numberField('maxEmployees', 'Max Employees', 'No max')}
                </div>
              ))}

              {group(ShieldCheck, 'Experience & Loss History', (
                <div className="grid grid-cols-1 gap-[16px] sm:grid-cols-3">
                  {numberField('minYearsInBusiness', 'Min Years in Business', 'No min')}
                  {numberField('maxLossCount', 'Max Loss Count (5yr)', 'No max')}
                  {numberField('maxLossAmount', 'Max Loss Amount ($, 5yr)', 'No max')}
                </div>
              ))}

              <div className="border-t border-slate-100 pt-6">
                <label htmlFor="rule-summary" className={gg.label}>Summary / Notes</label>
                <textarea id="rule-summary" value={formData.summary} onChange={(e) => setFormData({ ...formData, summary: e.target.value })} placeholder="Optional summary of this carrier's appetite..." rows={2} className={gg.textarea} />
              </div>
            </div>

            <div className="mt-8 flex justify-end gap-[12px] border-t border-slate-100 pt-6">
              <button type="button" onClick={() => { setShowCreate(false); resetForm(); setEditingRule(null); }} className={gg.btn.secondary}>Cancel</button>
              <button type="button" onClick={createRule} disabled={isCreating || !formData.carrierId} className={gg.btn.primary} data-testid="button-save">
                {isCreating ? 'Saving...' : editingRule ? 'Save New Version' : 'Create Rule'}
              </button>
            </div>
          </section>
        )}

        <section className={gg.card}>
          <div className={gg.cardHead}>
            <h2 className={cn(gg.h2, 'flex items-center gap-[12px]')}>
              <SlidersHorizontal className="h-6 w-6 text-amber-500" aria-hidden="true" />
              Rules <span className="font-sans text-base font-medium text-slate-400">({filteredRules.length})</span>
            </h2>
          </div>
          <div className={gg.table.wrap}>
            <table className={cn(gg.table.table, 'min-w-[760px]')}>
              <thead>
                <tr>
                  <th scope="col" className={gg.table.th}>Carrier</th>
                  <th scope="col" className={gg.table.th}>Version</th>
                  <th scope="col" className={gg.table.th}>Restrictions Summary</th>
                  <th scope="col" className={cn(gg.table.th, 'text-center')}>Status</th>
                  <th scope="col" className={cn(gg.table.th, 'text-right')}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredRules.length === 0 ? (
                  <GgEmptyRow colSpan={5} icon={SlidersHorizontal} title="No appetite rules yet" hint="Add your first rule above." />
                ) : (
                  filteredRules.map((rule) => (
                    <tr key={rule.id} className={cn(gg.table.row, !rule.isActive && 'opacity-60')} data-testid={`row-rule-${rule.id}`}>
                      <td className={gg.table.td}>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">{rule.carrier.name}</span>
                          {rule.carrier.marketType === 'STANDARD' ? <GgPill>Std</GgPill> : <GgPill tone="amber">E&S</GgPill>}
                        </div>
                      </td>
                      <td className={gg.table.td}>
                        <div className="flex flex-wrap items-center gap-1">
                          <GgPill tone="blue">v{rule.version}</GgPill>
                          {rule.isAgencyOverride && <GgPill tone="violet">Override</GgPill>}
                        </div>
                      </td>
                      <td className={gg.table.td}>
                        <div className="space-y-0.5 text-xs text-slate-600">
                          {rule.excludedStates.length > 0 && (
                            <div className="flex items-center gap-1.5"><Ban className="h-3 w-3 text-rose-500" aria-hidden="true" />Excludes: {rule.excludedStates.slice(0, 5).join(', ')}{rule.excludedStates.length > 5 ? '...' : ''}</div>
                          )}
                          {rule.allowedStates.length > 0 && (
                            <div className="flex items-center gap-1.5"><MapPin className="h-3 w-3 text-emerald-600" aria-hidden="true" />Only: {rule.allowedStates.slice(0, 5).join(', ')}{rule.allowedStates.length > 5 ? '...' : ''}</div>
                          )}
                          {rule.maxRevenue && <div>Max Rev: ${rule.maxRevenue.toLocaleString()}</div>}
                          {rule.maxLossCount && <div>Max Claims: {rule.maxLossCount}</div>}
                          {!rule.excludedStates.length && !rule.allowedStates.length && !rule.maxRevenue && !rule.maxLossCount && (
                            <div className="text-slate-400">No restrictions</div>
                          )}
                        </div>
                      </td>
                      <td className={cn(gg.table.td, 'text-center')}>
                        <button
                          type="button"
                          onClick={() => toggleActive(rule.id, rule.isActive)}
                          className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset transition-colors',
                            rule.isActive ? 'bg-emerald-50 text-brand-forest ring-emerald-600/15 hover:bg-emerald-100' : 'bg-slate-100 text-slate-600 ring-slate-500/15 hover:bg-slate-200')}
                          title={rule.isActive ? 'Click to deactivate' : 'Click to activate'}
                          data-testid={`button-toggle-${rule.id}`}
                        >
                          {rule.isActive && <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />}
                          {rule.isActive ? 'Active' : 'Inactive'}
                        </button>
                      </td>
                      <td className={cn(gg.table.td, 'text-right')}>
                        <div className="inline-flex items-center gap-1">
                          <button type="button" onClick={() => editRule(rule)} className={cn(gg.btn.link, 'text-slate-600 hover:bg-slate-100 hover:text-slate-900')} data-testid={`button-edit-${rule.id}`}>
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />Edit
                          </button>
                          <button type="button" onClick={() => deleteRule(rule.id)} className={gg.btn.danger} data-testid={`button-delete-${rule.id}`}>
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <GgNote title="How Appetite Rules Work">
          <ul className="mb-0 list-disc space-y-1.5 pl-[16px] marker:text-amber-500">
            <li>Rules are evaluated during lead assessment to match carriers</li>
            <li><strong className="text-slate-800">Allowed</strong> lists are whitelist (if set, must match) / <strong className="text-slate-800">Excluded</strong> lists are blacklist</li>
            <li>Creating a new rule for the same carrier/LOB creates a new <strong className="text-slate-800">version</strong></li>
            <li>Only the latest <strong className="text-slate-800">active</strong> version is used during evaluation</li>
            <li>Empty restrictions mean no limits on that criteria</li>
          </ul>
        </GgNote>
      </main>
    </div>
  );
}
