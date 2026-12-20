'use client';

import { roleLabel } from '@/lib/roles';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useAdminAuth } from '../../layout';
import {
  Briefcase, CheckCircle, PauseCircle, AlertTriangle, AlertCircle, Activity,
  LayoutDashboard, Palette, Users, Clock, Settings, FileText, ScanSearch, CalendarDays,
  Send, UserPlus, Save, SlidersHorizontal, Inbox,
} from 'lucide-react';
import { cn } from '@/components/ui';
import { AdminHero, GgLoading, GgPill, GgStat, GgSwitch, GgTabs, GgEmptyRow, HeroMark, PageWash, gg } from '@/components/admin/gg';

interface Agency {
  id: string;
  name: string;
  logoUrl: string | null;
  brandPrimaryColor: string | null;
  proposalFooterText: string | null;
  subscriptionTier: 'SOLO' | 'GROWTH' | 'MULTI_LOCATION';
  riskTolerance: 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE';
  status: 'ACTIVE' | 'PAUSED';
  allowedMarkets: string[];
  placementNotes: string | null;
  esRecommendationsEnabled: boolean;
  createdAt: string;
  _count: {
    leads: number;
    carriers: number;
    appetiteRules: number;
    intakeForms: number;
    proposals: number;
    users: number;
  };
}

interface Metrics {
  evaluatedLeads: number;
  thisMonthLeads: number;
}

interface AgencyUser {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  role: string;
  isActive: boolean;
  lastLoginAt: string | null;
}

interface AgencyHealth {
  healthBadge: 'green' | 'yellow' | 'red';
  lastActivityAt: string | null;
  activeUsersLast7Days: number;
  intakesLast30Days: number;
  evaluationsLast30Days: number;
  proposalsLast30Days: number;
}

const tierLabels: Record<string, string> = {
  SOLO: 'Solo',
  GROWTH: 'Growth',
  MULTI_LOCATION: 'Multi-Location',
};

const toleranceLabels: Record<string, string> = {
  CONSERVATIVE: 'Conservative',
  BALANCED: 'Balanced',
  AGGRESSIVE: 'Aggressive',
};

type TabType = 'overview' | 'settings' | 'branding' | 'users';

function HealthBadge({ badge }: { badge: 'green' | 'yellow' | 'red' }) {
  const config = {
    green: { tone: 'green' as const, icon: CheckCircle, label: 'Healthy' },
    yellow: { tone: 'amber' as const, icon: AlertCircle, label: 'Attention' },
    red: { tone: 'rose' as const, icon: AlertCircle, label: 'At Risk' },
  };
  const { tone, icon, label } = config[badge];
  return <GgPill tone={tone} icon={icon}>{label}</GgPill>;
}

export default function AgencyDetailPage() {
  const params = useParams();
  const agencyId = params.id as string;
  const { authFetch } = useAdminAuth();

  const [agency, setAgency] = useState<Agency | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [health, setHealth] = useState<AgencyHealth | null>(null);
  const [users, setUsers] = useState<AgencyUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>('overview');
  const [form, setForm] = useState({
    name: '',
    subscriptionTier: 'SOLO' as 'SOLO' | 'PRO' | 'ENTERPRISE',
    riskTolerance: 'BALANCED' as 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE',
    status: 'ACTIVE' as 'ACTIVE' | 'PAUSED',
    allowedMarkets: ['standard'] as string[],
    placementNotes: '',
    esRecommendationsEnabled: true,
    logoUrl: '',
    brandPrimaryColor: '',
    proposalFooterText: '',
  });

  useEffect(() => {
    fetchAgency();
    fetchHealth();
    fetchUsers();
  }, [agencyId]);

  const fetchAgency = async () => {
    try {
      const res = await authFetch(`/api/super-admin/agencies/${agencyId}`);
      if (res.ok) {
        const data = await res.json();
        setAgency(data.agency);
        setMetrics(data.metrics);
        setForm({
          name: data.agency.name || '',
          subscriptionTier: data.agency.subscriptionTier || 'SOLO',
          riskTolerance: data.agency.riskTolerance || 'BALANCED',
          status: data.agency.status || 'ACTIVE',
          allowedMarkets: data.agency.allowedMarkets || ['standard'],
          placementNotes: data.agency.placementNotes || '',
          esRecommendationsEnabled: data.agency.esRecommendationsEnabled !== false,
          logoUrl: data.agency.logoUrl || '',
          brandPrimaryColor: data.agency.brandPrimaryColor || '',
          proposalFooterText: data.agency.proposalFooterText || '',
        });
      }
    } finally {
      setIsLoading(false);
    }
  };

  const fetchHealth = async () => {
    const res = await authFetch('/api/super-admin/dashboard');
    if (res.ok) {
      const data = await res.json();
      const agencyHealth = data.agencyHealth.find((h: AgencyHealth & { id: string }) => h.id === agencyId);
      if (agencyHealth) {
        setHealth(agencyHealth);
      }
    }
  };

  const fetchUsers = async () => {
    const res = await authFetch(`/api/super-admin/users?agencyId=${agencyId}`);
    if (res.ok) {
      const data = await res.json();
      setUsers(data.users);
    }
  };

  const saveAgency = async () => {
    setIsSaving(true);
    try {
      const res = await authFetch(`/api/super-admin/agencies/${agencyId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (res.ok) {
        const data = await res.json();
        setAgency({ ...agency!, ...data.agency });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const toggleMarket = (market: string) => {
    if (form.allowedMarkets.includes(market)) {
      if (form.allowedMarkets.length > 1) {
        setForm({ ...form, allowedMarkets: form.allowedMarkets.filter(m => m !== market) });
      }
    } else {
      setForm({ ...form, allowedMarkets: [...form.allowedMarkets, market] });
    }
  };

  const formatTimeAgo = (dateStr: string | null) => {
    if (!dateStr) return 'Never';
    const date = new Date(dateStr);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffDays = Math.floor(diffMs / 86400000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString();
  };

  if (isLoading) {
    return <GgLoading label="Loading agency" />;
  }

  if (!agency) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center px-[16px]">
        <div className={cn(gg.card, 'max-w-md p-8 text-center')}>
          <span className="mx-auto mb-[16px] flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-500" aria-hidden="true">
            <AlertTriangle className="h-7 w-7" />
          </span>
          <h1 className="mb-2 font-display text-2xl font-bold text-slate-900">Agency Not Found</h1>
          <Link href="/super-admin/agencies" className={gg.btn.secondary}>
            Back to Agencies
          </Link>
        </div>
      </div>
    );
  }

  const tabs = [
    { id: 'overview' as const, label: 'Overview', icon: LayoutDashboard, testId: 'tab-overview' },
    { id: 'settings' as const, label: 'Settings', icon: Settings, testId: 'tab-settings' },
    { id: 'branding' as const, label: 'Branding', icon: Palette, testId: 'tab-branding' },
    { id: 'users' as const, label: 'Users', icon: Users, testId: 'tab-users' },
  ];

  const setupLinks = [
    { href: `/super-admin/agencies/${agencyId}/carriers`, label: 'Carriers', value: agency._count.carriers, icon: Briefcase, tone: 'blue' as const, testId: 'link-carriers', note: 'Markets this agency places with' },
    { href: `/super-admin/agencies/${agencyId}/appetite-rules`, label: 'Appetite Rules', value: agency._count.appetiteRules, icon: SlidersHorizontal, tone: 'green' as const, testId: 'link-rules', note: 'What each carrier will write' },
    { href: `/super-admin/agencies/${agencyId}/intake-forms`, label: 'Intake Forms', value: agency._count.intakeForms, icon: FileText, tone: 'amber' as const, testId: 'link-forms', note: 'Forms insureds and staff fill in' },
  ];

  const saveBar = (testId: string) => (
    <div className="mt-8 flex justify-end border-t border-slate-100 pt-6">
      <button type="button" onClick={saveAgency} disabled={isSaving} className={gg.btn.primary} data-testid={testId}>
        {isSaving
          ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />
          : <Save className="h-4 w-4" aria-hidden="true" />}
        {isSaving ? 'Saving...' : 'Save Changes'}
      </button>
    </div>
  );

  return (
    <div className={gg.page}>
      <PageWash />
      <AdminHero
        crumbs={[
          { label: 'Super Admin', href: '/super-admin' },
          { label: 'Agencies', href: '/super-admin/agencies', testId: 'link-back' },
          { label: agency.name },
        ]}
        leading={<HeroMark color={agency.brandPrimaryColor || undefined}>{agency.name.charAt(0).toUpperCase()}</HeroMark>}
        title={agency.name}
        badges={
          <>
            {agency.status === 'ACTIVE'
              ? <GgPill icon={CheckCircle}>Active</GgPill>
              : <GgPill tone="amber" icon={PauseCircle}>Paused</GgPill>}
            {health && <HealthBadge badge={health.healthBadge} />}
          </>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-[12px] gap-y-1 text-sm text-slate-500">
            <span>{tierLabels[agency.subscriptionTier] || agency.subscriptionTier} plan</span>
            <span className="h-1 w-1 rounded-full bg-slate-300" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4 text-slate-400" aria-hidden="true" />Joined {new Date(agency.createdAt).toLocaleDateString()}</span>
            <span className="h-1 w-1 rounded-full bg-slate-300" aria-hidden="true" />
            <span className="font-mono text-xs text-slate-400">ID: {agency.id.slice(0, 8)}...</span>
          </span>
        }
      />

      <main className={cn(gg.wrap, 'space-y-8 pt-6 pb-12')}>
        <GgTabs tabs={tabs} value={activeTab} onChange={setActiveTab} label="Agency sections" />

        {activeTab === 'overview' && (
          <div className="space-y-8">
            <div className="grid grid-cols-2 gap-[16px] lg:grid-cols-5">
              <GgStat compact wave={false} label="Total Leads" value={agency._count.leads} icon={Inbox} tone="blue" testId="stat-total-leads" />
              <GgStat compact wave={false} label="Evaluated" value={metrics?.evaluatedLeads || 0} icon={ScanSearch} tone="violet" testId="stat-evaluated" />
              <GgStat compact wave={false} label="This Month" value={metrics?.thisMonthLeads || 0} icon={CalendarDays} tone="green" testId="stat-this-month" />
              <GgStat compact wave={false} label="Proposals" value={agency._count.proposals} icon={Send} tone="cyan" testId="stat-proposals" />
              <GgStat compact wave={false} label="Users" value={agency._count.users} icon={Users} tone="rose" testId="stat-users" />
            </div>

            {health && (
              <section className={gg.card}>
                <div className={gg.cardHead}>
                  <h2 className={cn(gg.h2, 'flex items-center gap-[12px]')}>
                    <Activity className="h-6 w-6 text-amber-500" aria-hidden="true" />
                    Activity
                  </h2>
                  <span className="text-sm text-slate-500">Last 30 days</span>
                </div>
                <dl className="mb-0 grid grid-cols-2 gap-px overflow-hidden rounded-b-3xl border-t border-slate-100 bg-slate-100 md:grid-cols-4">
                  {[
                    { k: 'Active Users (7d)', v: health.activeUsersLast7Days },
                    { k: 'Intakes', v: health.intakesLast30Days },
                    { k: 'Evaluations', v: health.evaluationsLast30Days, accent: true },
                    { k: 'Last Activity', v: <span className="inline-flex items-center gap-1.5"><Clock className="h-5 w-5 text-slate-400" aria-hidden="true" />{formatTimeAgo(health.lastActivityAt)}</span> },
                  ].map(({ k, v, accent }) => (
                    <div key={k} className="bg-white px-6 py-[20px]">
                      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{k}</dt>
                      <dd className={cn('mb-0 mt-1.5 font-display text-2xl font-bold tabular-nums', accent ? 'text-brand-forest' : 'text-slate-900')}>{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            <section>
              <div className="mb-[16px] flex items-baseline gap-[12px]">
                <h2 className={gg.h2}>Placement setup</h2>
                <span className="border-l border-slate-300 pl-3 text-sm text-slate-500">Open to manage</span>
              </div>
              <div className="grid grid-cols-1 gap-[20px] md:grid-cols-3">
                {setupLinks.map((l) => (
                  <GgStat key={l.testId} href={l.href} label={l.label} value={l.value} icon={l.icon} tone={l.tone} testId={l.testId} note={l.note} />
                ))}
              </div>
            </section>

            <section className={gg.card}>
              <div className={gg.cardHead}><h2 className={gg.h2}>Agency Details</h2></div>
              <dl className="mb-0 grid grid-cols-2 gap-x-6 gap-y-[20px] px-6 pb-7 sm:px-7 md:grid-cols-4">
                {[
                  { k: 'Subscription Tier', v: tierLabels[agency.subscriptionTier] },
                  { k: 'Risk Tolerance', v: toleranceLabels[agency.riskTolerance] },
                  { k: 'Allowed Markets', v: agency.allowedMarkets.join(', ') },
                  { k: 'Created', v: new Date(agency.createdAt).toLocaleDateString() },
                ].map(({ k, v }) => (
                  <div key={k}>
                    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{k}</dt>
                    <dd className="mb-0 mt-1 text-[15px] font-semibold text-slate-900">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
        )}

        {activeTab === 'settings' && (
          <section className={cn(gg.card, gg.cardBody)}>
            <h2 className={cn(gg.h2, 'mb-6')}>Agency settings</h2>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div>
                <label htmlFor="agency-name" className={gg.label}>Agency Name</label>
                <input id="agency-name" type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={gg.input} data-testid="input-name" />
              </div>
              <div>
                <label htmlFor="agency-status" className={gg.label}>Status</label>
                <select id="agency-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as 'ACTIVE' | 'PAUSED' })} className={gg.select} data-testid="select-status">
                  <option value="ACTIVE">Active</option>
                  <option value="PAUSED">Paused</option>
                </select>
              </div>
              <div>
                <label htmlFor="agency-tier" className={gg.label}>Subscription Tier</label>
                <select id="agency-tier" value={form.subscriptionTier} onChange={(e) => setForm({ ...form, subscriptionTier: e.target.value as typeof form.subscriptionTier })} className={gg.select} data-testid="select-tier">
                  <option value="SOLO">Solo</option>
                  <option value="GROWTH">Growth</option>
                  <option value="MULTI_LOCATION">Multi-Location</option>
                </select>
              </div>
              <div>
                <label htmlFor="agency-tolerance" className={gg.label}>Risk Tolerance</label>
                <select id="agency-tolerance" value={form.riskTolerance} onChange={(e) => setForm({ ...form, riskTolerance: e.target.value as typeof form.riskTolerance })} className={gg.select} data-testid="select-tolerance">
                  <option value="CONSERVATIVE">Conservative</option>
                  <option value="BALANCED">Balanced</option>
                  <option value="AGGRESSIVE">Aggressive</option>
                </select>
              </div>
            </div>

            <fieldset className="mt-8">
              <legend className={gg.label}>Allowed Markets</legend>
              <div className="flex flex-wrap gap-[12px]">
                {[
                  { id: 'standard', label: 'Standard Market', testId: 'checkbox-standard' },
                  { id: 'es', label: 'E&S Market', testId: 'checkbox-es' },
                ].map((m) => {
                  const on = form.allowedMarkets.includes(m.id);
                  return (
                    <label key={m.id} className={cn('flex cursor-pointer items-center gap-2.5 rounded-xl px-[16px] py-2.5 text-sm font-medium ring-1 transition-colors',
                      on ? 'bg-emerald-50 text-brand-forest ring-emerald-300' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50')}>
                      <input type="checkbox" checked={on} onChange={() => toggleMarket(m.id)} className={gg.check} data-testid={m.testId} />
                      {m.label}
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="mt-8 flex items-start justify-between gap-[16px] rounded-2xl bg-slate-50/80 px-[20px] py-[16px] ring-1 ring-slate-200/70">
              <div>
                <p className={gg.h3}>Enable E&S Recommendations</p>
                <p className={gg.hint}>When enabled, E&S carriers will be included in market recommendations.</p>
              </div>
              <GgSwitch
                checked={form.esRecommendationsEnabled}
                onChange={(v) => setForm({ ...form, esRecommendationsEnabled: v })}
                label="Enable E&S Recommendations"
                testId="checkbox-es-recommendations"
              />
            </div>

            <div className="mt-8">
              <label htmlFor="agency-notes" className={gg.label}>Internal Placement Notes</label>
              <textarea
                id="agency-notes"
                value={form.placementNotes}
                onChange={(e) => setForm({ ...form, placementNotes: e.target.value })}
                placeholder="Add internal notes about placement preferences, preferred carriers, or special instructions..."
                rows={4}
                className={gg.textarea}
                data-testid="textarea-notes"
              />
            </div>
            {saveBar('button-save')}
          </section>
        )}

        {activeTab === 'branding' && (
          <section className={cn(gg.card, gg.cardBody)}>
            <h2 className={cn(gg.h2, 'mb-6')}>Branding</h2>
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_280px]">
              <div className="space-y-6">
                <div>
                  <label htmlFor="agency-logo" className={gg.label}>Logo URL</label>
                  <input id="agency-logo" type="text" value={form.logoUrl} onChange={(e) => setForm({ ...form, logoUrl: e.target.value })} placeholder="https://example.com/logo.png" className={gg.input} data-testid="input-logo" />
                </div>
                <div>
                  <label htmlFor="agency-color" className={gg.label}>Brand Primary Color</label>
                  <div className="flex gap-[12px]">
                    <input id="agency-color" type="text" value={form.brandPrimaryColor} onChange={(e) => setForm({ ...form, brandPrimaryColor: e.target.value })} placeholder="#0D2137" className={cn(gg.input, 'flex-1')} data-testid="input-color" />
                    {form.brandPrimaryColor && (
                      <span className="h-[42px] w-[42px] shrink-0 rounded-xl ring-1 ring-slate-200" style={{ backgroundColor: form.brandPrimaryColor }} aria-hidden="true" />
                    )}
                  </div>
                </div>
                <div>
                  <label htmlFor="agency-footer" className={gg.label}>Proposal Footer Text</label>
                  <textarea id="agency-footer" value={form.proposalFooterText} onChange={(e) => setForm({ ...form, proposalFooterText: e.target.value })} placeholder="Contact us at info@agency.com for questions." rows={3} className={gg.textarea} data-testid="input-footer" />
                </div>
              </div>
              <div>
                <p className={cn(gg.section, 'mb-[12px]')}>Proposal preview</p>
                <div className="overflow-hidden rounded-2xl bg-white ring-1 ring-slate-200 shadow-card">
                  <div className="h-2" style={{ backgroundColor: form.brandPrimaryColor || '#0F5B3E' }} aria-hidden="true" />
                  <div className="p-[20px]">
                    <div className="flex items-center gap-[12px]">
                      <span className="flex h-9 w-9 items-center justify-center rounded-lg text-sm font-bold text-white" style={{ backgroundColor: form.brandPrimaryColor || '#0F5B3E' }} aria-hidden="true">
                        {(form.name || agency.name).charAt(0).toUpperCase()}
                      </span>
                      <span className="truncate text-sm font-semibold text-slate-900">{form.name || agency.name}</span>
                    </div>
                    <div className="mt-[16px] space-y-2" aria-hidden="true">
                      <div className="h-2 w-full rounded bg-slate-100" />
                      <div className="h-2 w-4/5 rounded bg-slate-100" />
                      <div className="h-2 w-3/5 rounded bg-slate-100" />
                    </div>
                    <p className="mb-0 mt-[16px] border-t border-slate-100 pt-[12px] text-[11px] leading-4 text-slate-500">{form.proposalFooterText || 'Your footer text appears here.'}</p>
                  </div>
                </div>
              </div>
            </div>
            {saveBar('button-save-branding')}
          </section>
        )}

        {activeTab === 'users' && (
          <section className={gg.card}>
            <div className={gg.cardHead}>
              <h2 className={cn(gg.h2, 'flex items-center gap-[12px]')}>
                <Users className="h-6 w-6 fill-amber-400 text-amber-500" aria-hidden="true" />
                Agency Users <span className="font-sans text-base font-medium text-slate-400">({users.length})</span>
              </h2>
              <Link href={`/super-admin/users?agencyId=${agencyId}&create=true`} className={gg.btn.primary} data-testid="button-add-user">
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                Add User
              </Link>
            </div>
            <div className={gg.table.wrap}>
              <table className={cn(gg.table.table, 'min-w-[560px]')}>
                <thead>
                  <tr>
                    {['User', 'Role', 'Status', 'Last Login'].map((h) => <th key={h} scope="col" className={gg.table.th}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {users.length === 0 ? (
                    <GgEmptyRow colSpan={4} icon={Users} title="No users in this agency" hint="Add the agency's first user to get them started." />
                  ) : (
                    users.map((user) => {
                      const name = user.firstName || user.lastName ? `${user.firstName || ''} ${user.lastName || ''}`.trim() : 'Unnamed User';
                      const initials = (user.firstName?.[0] || '') + (user.lastName?.[0] || '') || (user.email?.[0] || '?');
                      return (
                        <tr key={user.id} className={gg.table.row} data-testid={`row-user-${user.id}`}>
                          <td className={gg.table.td}>
                            <div className="flex items-center gap-[12px]">
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-semibold uppercase text-brand-forest ring-1 ring-emerald-600/10" aria-hidden="true">{initials}</span>
                              <div className="min-w-0">
                                <p className="mb-0 truncate font-medium text-slate-900">{name}</p>
                                <p className="mb-0 truncate text-xs text-slate-500">{user.email || 'No email'}</p>
                              </div>
                            </div>
                          </td>
                          <td className={gg.table.td}>
                            <GgPill tone={user.role === 'ADMIN' ? 'blue' : 'slate'}>{roleLabel(user.role)}</GgPill>
                          </td>
                          <td className={gg.table.td}>
                            {user.isActive ? <GgPill icon={CheckCircle}>Active</GgPill> : <GgPill tone="rose">Inactive</GgPill>}
                          </td>
                          <td className={cn(gg.table.td, 'text-slate-500')}>
                            {user.lastLoginAt ? formatTimeAgo(user.lastLoginAt) : 'Never'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
