'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useAdminAuth } from '../layout';
import { Building2, Plus, CheckCircle, PauseCircle, AlertCircle, Clock, ChevronRight } from 'lucide-react';
import {
  Button, EmptyState, Field, Input, Modal, SearchInput, Select, TableSkeleton,
  badgeClass, cn, field, surface, table, text, type Tone,
} from '@/components/ui';

interface Agency {
  id: string;
  name: string;
  logoUrl: string | null;
  brandPrimaryColor: string | null;
  subscriptionTier: 'SOLO' | 'GROWTH' | 'MULTI_LOCATION';
  riskTolerance: 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE';
  status: 'ACTIVE' | 'PAUSED';
  allowedMarkets: string[];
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

interface AgencyHealth {
  id: string;
  healthBadge: 'green' | 'yellow' | 'red';
  lastActivityAt: string | null;
  activeUsersLast7Days: number;
  intakesLast30Days: number;
}

const tierLabels: Record<string, string> = {
  SOLO: 'Solo',
  GROWTH: 'Growth',
  MULTI_LOCATION: 'Multi-Location',
};

const tierTones: Record<string, Tone> = {
  SOLO: 'neutral',
  GROWTH: 'mint',
  MULTI_LOCATION: 'navy',
};

function HealthBadge({ badge }: { badge: 'green' | 'yellow' | 'red' }) {
  const config: Record<typeof badge, { tone: Tone; icon: typeof CheckCircle; label: string }> = {
    green: { tone: 'green', icon: CheckCircle, label: 'Healthy' },
    yellow: { tone: 'amber', icon: AlertCircle, label: 'Attention' },
    red: { tone: 'red', icon: AlertCircle, label: 'At Risk' },
  };
  const { tone, icon: Icon, label } = config[badge];
  return (
    <span className={badgeClass(tone)}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {label}
    </span>
  );
}

export default function AgenciesPage() {
  const searchParams = useSearchParams();
  const showCreateParam = searchParams.get('create') === 'true';
  const { authFetch } = useAdminAuth();
  
  const [agencies, setAgencies] = useState<Agency[]>([]);
  const [agencyHealthMap, setAgencyHealthMap] = useState<Record<string, AgencyHealth>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(showCreateParam);
  const [newAgencyName, setNewAgencyName] = useState('');
  const [newAgencyTier, setNewAgencyTier] = useState<'SOLO' | 'GROWTH' | 'MULTI_LOCATION'>('SOLO');
  const [isCreating, setIsCreating] = useState(false);
  const [createdAgency, setCreatedAgency] = useState<Agency | null>(null);
  
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [healthFilter, setHealthFilter] = useState('');

  const fetchAgencies = async () => {
    try {
      const res = await authFetch('/api/super-admin/agencies');
      if (res.ok) {
        const data = await res.json();
        setAgencies(data.agencies);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const fetchHealth = async () => {
    const res = await authFetch('/api/super-admin/dashboard');
    if (res.ok) {
      const data = await res.json();
      const healthMap: Record<string, AgencyHealth> = {};
      for (const h of data.agencyHealth) {
        healthMap[h.id] = h;
      }
      setAgencyHealthMap(healthMap);
    }
  };

  useEffect(() => {
    fetchAgencies();
    fetchHealth();
  }, []);

  const createAgency = async () => {
    if (!newAgencyName.trim()) return;
    setIsCreating(true);
    try {
      const res = await authFetch('/api/super-admin/agencies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          name: newAgencyName,
          subscriptionTier: newAgencyTier,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setCreatedAgency(data.agency);
        setNewAgencyName('');
        setNewAgencyTier('SOLO');
        setShowCreate(false);
        fetchAgencies();
        fetchHealth();
      }
    } finally {
      setIsCreating(false);
    }
  };

  const filteredAgencies = agencies.filter((agency) => {
    if (searchTerm && !agency.name.toLowerCase().includes(searchTerm.toLowerCase())) {
      return false;
    }
    if (statusFilter && agency.status !== statusFilter) {
      return false;
    }
    if (tierFilter && agency.subscriptionTier !== tierFilter) {
      return false;
    }
    if (healthFilter) {
      const health = agencyHealthMap[agency.id];
      if (!health || health.healthBadge !== healthFilter) {
        return false;
      }
    }
    return true;
  });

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

  const filtersOn = !!(searchTerm || statusFilter || tierFilter || healthFilter);
  const clearFilters = () => { setSearchTerm(''); setStatusFilter(''); setTierFilter(''); setHealthFilter(''); };
  const filterSelect = cn(field.select, 'h-9 w-auto min-w-[9rem]');

  return (
    <div className="min-h-screen">
      <main className="max-w-7xl mx-auto px-[16px] sm:px-6 lg:px-8 py-8 lg:py-10">
        <nav aria-label="Breadcrumb" className="mb-[12px] text-sm text-slate-500">
          <Link href="/super-admin" className="hover:text-slate-900 hover:underline underline-offset-4" data-testid="link-back">Super Admin</Link>
          <ChevronRight className="mx-1.5 inline h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
          <span className="font-medium text-slate-700" aria-current="page">Agencies</span>
        </nav>
        <div className="mb-8 flex flex-col gap-[16px] sm:flex-row sm:items-end sm:justify-between">
          <div className="flex items-center gap-[16px]">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-navy text-white shadow-xs shadow-brand-navy/30" aria-hidden="true">
              <Building2 className="h-5 w-5" />
            </span>
            <div>
              <h1 className={text.h1}>Agencies</h1>
              <p className={cn(text.subtitle, 'mt-0.5')}>{isLoading ? 'Loading…' : `${agencies.length} total ${agencies.length === 1 ? 'agency' : 'agencies'}`}</p>
            </div>
          </div>
          <Button variant="accent" icon={<Plus />} onClick={() => setShowCreate(true)} testId="button-create-agency">
            Create Agency
          </Button>
        </div>

        {createdAgency && (
          <div className={cn(surface.success, 'mb-6 flex items-start gap-[12px] animate-in fade-in-0 slide-in-from-top-1 duration-200')} role="status">
            <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
            <div className="flex-1">
              <h3 className="font-semibold">Agency Created Successfully</h3>
              <p className="mt-0.5"><span className="font-medium">{createdAgency.name}</span> has been created.</p>
              <div className="mt-[12px] flex flex-wrap gap-2">
                <Button size="sm" href={`/super-admin/agencies/${createdAgency.id}`} testId="link-manage-agency">Manage Agency</Button>
                <Button size="sm" variant="ghost" onClick={() => setCreatedAgency(null)}>Dismiss</Button>
              </div>
            </div>
          </div>
        )}

        <div className={cn(surface.card, 'overflow-hidden')}>
          <div className="flex flex-wrap items-center gap-[12px] border-b border-slate-100 px-[16px] py-[16px] sm:px-5">
            <SearchInput
              value={searchTerm}
              onChange={setSearchTerm}
              placeholder="Search agencies…"
              label="Search agencies"
              className="h-9 sm:max-w-sm flex-1 min-w-[14rem] [&_input]:h-9"
              testId="input-search-agencies"
            />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={filterSelect} aria-label="Status" data-testid="select-status-filter">
              <option value="">All Status</option>
              <option value="ACTIVE">Active</option>
              <option value="PAUSED">Paused</option>
            </select>
            <select value={tierFilter} onChange={(e) => setTierFilter(e.target.value)} className={filterSelect} aria-label="Tier" data-testid="select-tier-filter">
              <option value="">All Tiers</option>
              <option value="SOLO">Solo</option>
              <option value="GROWTH">Growth</option>
              <option value="MULTI_LOCATION">Multi-Location</option>
            </select>
            <select value={healthFilter} onChange={(e) => setHealthFilter(e.target.value)} className={filterSelect} aria-label="Health" data-testid="select-health-filter">
              <option value="">All Health</option>
              <option value="green">Healthy</option>
              <option value="yellow">Needs Attention</option>
              <option value="red">At Risk</option>
            </select>
            {filtersOn && <Button size="sm" variant="ghost" onClick={clearFilters}>Clear filters</Button>}
            {!isLoading && <span className="ml-auto text-xs text-slate-500 tabular-nums">{filteredAgencies.length} shown</span>}
          </div>

          {isLoading ? (
            <div className="p-[16px]"><TableSkeleton rows={6} columns={6} label="Loading agencies" /></div>
          ) : filteredAgencies.length === 0 ? (
            <EmptyState
              icon={<Building2 />}
              title={agencies.length === 0 ? 'No agencies yet' : 'No agencies match your filters'}
              description={agencies.length === 0 ? 'Create your first agency to get started.' : 'Try a different search or clear the filters.'}
              action={agencies.length === 0
                ? <Button variant="accent" icon={<Plus />} onClick={() => setShowCreate(true)}>Create Agency</Button>
                : <Button variant="secondary" onClick={clearFilters}>Clear filters</Button>}
            />
          ) : (
            <div className={table.scroll}>
              <table className={table.table}>
                <thead className={table.head}>
                  <tr>
                    <th scope="col" className={table.th}>Agency</th>
                    <th scope="col" className={table.th}>Status</th>
                    <th scope="col" className={table.th}>Health</th>
                    <th scope="col" className={table.th}>Tier</th>
                    <th scope="col" className={cn(table.th, 'text-right')}>Leads</th>
                    <th scope="col" className={cn(table.th, 'text-right')}>Users</th>
                    <th scope="col" className={table.th}>Last Activity</th>
                    <th scope="col" className={cn(table.th, 'text-right')}><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAgencies.map((agency) => {
                    const health = agencyHealthMap[agency.id];
                    return (
                      <tr key={agency.id} className={cn(table.row, 'group')} data-testid={`row-agency-${agency.id}`}>
                        <td className={table.td}>
                          <div className="flex items-center gap-[12px]">
                            <span
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-semibold text-white shadow-xs"
                              style={{ backgroundColor: agency.brandPrimaryColor || '#0D2137' }}
                              aria-hidden="true"
                            >
                              {agency.name.charAt(0).toUpperCase()}
                            </span>
                            <Link href={`/super-admin/agencies/${agency.id}`} className="font-medium text-slate-900 hover:text-brand-navy hover:underline underline-offset-4">
                              {agency.name}
                            </Link>
                          </div>
                        </td>
                        <td className={table.td}>
                          <span className={badgeClass(agency.status === 'ACTIVE' ? 'green' : 'amber')}>
                            {agency.status === 'ACTIVE' ? <CheckCircle className="h-3 w-3" aria-hidden="true" /> : <PauseCircle className="h-3 w-3" aria-hidden="true" />}
                            {agency.status === 'ACTIVE' ? 'Active' : 'Paused'}
                          </span>
                        </td>
                        <td className={table.td}>
                          {health ? <HealthBadge badge={health.healthBadge} /> : <span className="text-xs text-slate-400">—</span>}
                        </td>
                        <td className={table.td}>
                          <span className={badgeClass(tierTones[agency.subscriptionTier] ?? 'neutral')}>{tierLabels[agency.subscriptionTier]}</span>
                        </td>
                        <td className={cn(table.td, 'text-right font-medium text-slate-900')}>{agency._count.leads}</td>
                        <td className={cn(table.td, 'text-right font-medium text-slate-900')}>{agency._count.users}</td>
                        <td className={cn(table.td, 'whitespace-nowrap text-slate-500')}>
                          <span className="inline-flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                            {health ? formatTimeAgo(health.lastActivityAt) : '—'}
                          </span>
                        </td>
                        <td className={cn(table.td, 'text-right')}>
                          <Link
                            href={`/super-admin/agencies/${agency.id}`}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm font-medium text-brand-mint-text hover:bg-brand-mint/10"
                            data-testid={`link-edit-${agency.id}`}
                          >
                            Manage <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>

      <Modal
        open={showCreate}
        onOpenChange={setShowCreate}
        title="New Agency"
        description="The agency gets the standard Commercial GL intake form straight away."
        footer={(
          <>
            <Button variant="secondary" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button onClick={createAgency} loading={isCreating} disabled={!newAgencyName.trim()} testId="button-save-agency">
              {isCreating ? 'Creating...' : 'Create Agency'}
            </Button>
          </>
        )}
      >
        <form
          className="grid grid-cols-1 gap-[16px] sm:grid-cols-3"
          onSubmit={(e) => { e.preventDefault(); createAgency(); }}
        >
          <Field label="Agency Name" className="sm:col-span-2">
            {({ id }) => (
              <Input id={id} type="text" value={newAgencyName} onChange={(e) => setNewAgencyName(e.target.value)} placeholder="Enter agency name" autoFocus data-testid="input-agency-name" />
            )}
          </Field>
          <Field label="Subscription Tier">
            {({ id }) => (
              <Select id={id} value={newAgencyTier} onChange={(e) => setNewAgencyTier(e.target.value as typeof newAgencyTier)} data-testid="select-agency-tier">
                <option value="SOLO">Solo</option>
                <option value="GROWTH">Growth</option>
                <option value="MULTI_LOCATION">Multi-Location</option>
              </Select>
            )}
          </Field>
        </form>
      </Modal>
    </div>
  );
}
