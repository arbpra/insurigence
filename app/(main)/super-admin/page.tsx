'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAdminAuth } from './layout';
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, Building2, FileText, ScanSearch, Send, UserCheck, UserPlus, Users,
  type LucideIcon,
} from 'lucide-react';
import LeadDetailsModal from '@/components/LeadDetailsModal';
import { EmptyState, Skeleton, badgeClass, cn, dotClass, surface, table, text, type Tone } from '@/components/ui';

interface KPIs {
  totalAgencies: number;
  activeAgencies: number;
  totalUsers: number;
  activeUsersLast7Days: number;
  newLeadsLast30Days: number;
  evaluationsLast30Days: number;
  quotedLeadsLast30Days: number;
  proposalsSentLast30Days: number;
  newLeadsThisWeek: number;
  newLeadsPrevWeek: number;
  awaitingReviewCount: number;
  agenciesOnboardedThisWeek: number;
  proposalsClosedThisWeek: number;
}

interface RecentLead {
  id: string;
  insuredName: string;
  status: string;
  lob: string;
  createdAt: string;
  agentName: string | null;
  coverageTags: string[];
  businessType: string | null;
  primaryContactEmail?: string | null;
  source?: string;
  marketClassification: string | null;
  marketConfidence: number | null;
  marketReasonCodes?: string[];
  archivedAt?: string | null;
  intakeSubmission?: { responses: Record<string, unknown> };
}

interface ActivityEvent {
  id: string;
  eventType: string;
  userName: string | null;
  entityName: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

const STATUS_CONFIG: Record<string, { label: string; tone: Tone }> = {
  NEW: { label: 'New', tone: 'blue' },
  WAITING_ON_INFO: { label: 'Evaluated', tone: 'violet' },
  READY_TO_MARKET: { label: 'Evaluated', tone: 'violet' },
  QUOTED: { label: 'Quoted', tone: 'amber' },
  PRESENTED: { label: 'Proposal Sent', tone: 'green' },
  BOUND: { label: 'Bound', tone: 'mint' },
  LOST: { label: 'Lost', tone: 'red' },
};

/** Icon, tile and corner glow for each KPI card. */
const CARD_LOOK: Record<string, { icon: LucideIcon; tile: string; glow: string }> = {
  'NEW LEADS': { icon: UserPlus, tile: 'bg-blue-50 text-blue-600 ring-blue-600/10', glow: 'bg-blue-400/20' },
  EVALUATED: { icon: ScanSearch, tile: 'bg-violet-50 text-violet-600 ring-violet-600/10', glow: 'bg-violet-400/20' },
  QUOTED: { icon: FileText, tile: 'bg-amber-50 text-amber-600 ring-amber-600/10', glow: 'bg-amber-400/20' },
  'PROPOSALS SENT': { icon: Send, tile: 'bg-brand-mint/15 text-brand-mint-text ring-brand-mint/25', glow: 'bg-brand-mint/25' },
  'TOTAL AGENCIES': { icon: Building2, tile: 'bg-brand-navy/[0.07] text-brand-navy ring-brand-navy/10', glow: 'bg-brand-navy/10' },
  'ACTIVE AGENCIES': { icon: Activity, tile: 'bg-emerald-50 text-emerald-600 ring-emerald-600/10', glow: 'bg-emerald-400/20' },
  'TOTAL USERS': { icon: Users, tile: 'bg-sky-50 text-sky-600 ring-sky-600/10', glow: 'bg-sky-400/20' },
  'ACTIVE USERS': { icon: UserCheck, tile: 'bg-rose-50 text-rose-600 ring-rose-600/10', glow: 'bg-rose-400/20' },
};

const ACTIVITY_LABEL: Record<string, string> = {
  INTAKE_SUBMITTED_INTERNAL: 'Internal intake submitted for',
  INTAKE_SUBMITTED_EXTERNAL: 'External intake submitted for',
  LEAD_EVALUATED: 'Risk evaluation run on',
  PROPOSAL_CREATED: 'Proposal created for',
  PROPOSAL_SHARED: 'Proposal sent to',
  PROPOSAL_VIEWED: 'Proposal viewed for',
  USER_LOGIN: 'New User Login',
  USER_CREATED: 'User created for',
  USER_UPDATED: 'User updated',
  USER_DEACTIVATED: 'User deactivated',
  AGENCY_CREATED: 'Agency created',
  AGENCY_UPDATED: 'Agency updated',
};

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good Morning';
  if (h < 17) return 'Good Afternoon';
  return 'Good Evening';
}

function formatPageDate() {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function formatSubmitted(dateStr: string) {
  return new Date(dateStr).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  const hrs = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} minutes ago`;
  if (hrs < 24) return `${hrs} hours ago`;
  if (days === 1) return 'Yesterday';
  return `${days} days ago`;
}

export default function SuperAdminHome() {
  const { authFetch, user } = useAdminAuth();
  const [kpis, setKpis] = useState<KPIs | null>(null);
  const [recentLeads, setRecentLeads] = useState<RecentLead[]>([]);
  const [recentActivity, setRecentActivity] = useState<ActivityEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedLead, setSelectedLead] = useState<RecentLead | null>(null);
  const [view, setView] = useState<'active' | 'archived'>('active');

  const loadDashboard = () => {
    authFetch(`/api/super-admin/dashboard${view === 'archived' ? '?archived=true' : ''}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          setKpis(data.kpis);
          setRecentLeads(data.recentLeads || []);
          setRecentActivity(data.recentActivity || []);
        }
      })
      .finally(() => setIsLoading(false));
  };

  useEffect(() => {
    loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authFetch, view]);

  const firstName = user?.firstName || 'Admin';

  const weeklyChange = kpis
    ? kpis.newLeadsPrevWeek === 0
      ? kpis.newLeadsThisWeek > 0 ? 100 : 0
      : Math.round(((kpis.newLeadsThisWeek - kpis.newLeadsPrevWeek) / kpis.newLeadsPrevWeek) * 100)
    : 0;

  const statCards = [
    {
      label: 'NEW LEADS',
      value: kpis?.newLeadsLast30Days ?? 0,
      subtext: `${weeklyChange >= 0 ? '↑' : '↓'} ${Math.abs(weeklyChange)}% this week`,
      subtextClass: weeklyChange >= 0 ? 'text-emerald-600' : 'text-red-600',
    },
    {
      label: 'EVALUATED',
      value: kpis?.evaluationsLast30Days ?? 0,
      subtext: `${kpis?.awaitingReviewCount ?? 0} awaiting review`,
      subtextClass: 'text-slate-500',
    },
    {
      label: 'QUOTED',
      value: kpis?.quotedLeadsLast30Days ?? 0,
      subtext: '',
      subtextClass: 'text-slate-500',
    },
    {
      label: 'PROPOSALS SENT',
      value: kpis?.proposalsSentLast30Days ?? 0,
      subtext: `${kpis?.proposalsClosedThisWeek ?? 0} closed this week`,
      subtextClass: 'text-slate-500',
    },
    {
      label: 'TOTAL AGENCIES',
      value: kpis?.totalAgencies ?? 0,
      subtext: `${kpis?.agenciesOnboardedThisWeek ?? 0} onboarded this week`,
      subtextClass: 'text-brand-mint-text',
    },
    {
      label: 'ACTIVE AGENCIES',
      value: kpis?.activeAgencies ?? 0,
      subtext: 'Active in last 7 days',
      subtextClass: 'text-slate-500',
    },
    {
      label: 'TOTAL USERS',
      value: kpis?.totalUsers ?? 0,
      subtext: 'Across all agencies',
      subtextClass: 'text-slate-500',
    },
    {
      label: 'ACTIVE USERS',
      value: kpis?.activeUsersLast7Days ?? 0,
      subtext: 'Logged in last 7 days',
      subtextClass: 'text-slate-500',
    },
  ];

  const label = (l: string) => l.charAt(0) + l.slice(1).toLowerCase();
  const testKey = (l: string) => l.toLowerCase().replace(/[^a-z0-9]/g, '-');

  return (
    <div className="min-h-screen">
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-10 space-y-8">
        {/* ── Greeting ── */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className={text.small}>{formatPageDate()}</p>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <h1 className={text.h1}>{getGreeting()}, {firstName}</h1>
              <span className={badgeClass('navy')}><span className={dotClass('mint')} />Super Admin</span>
            </div>
            <p className={cn(text.subtitle, 'mt-1')}>Activity across every agency on Insurigence, over the last 30 days.</p>
          </div>
        </div>

        {/* ── Stat cards, in two groups ── */}
        {[
          { title: 'Pipeline', note: 'Last 30 days', cards: statCards.slice(0, 4) },
          { title: 'Platform', note: 'All agencies', cards: statCards.slice(4) },
        ].map((group) => (
          <section key={group.title} aria-labelledby={`kpi-group-${group.title}`}>
            <div className="mb-3 flex items-baseline gap-2">
              <h2 id={`kpi-group-${group.title}`} className="text-sm font-semibold text-slate-900">{group.title}</h2>
              <span className="text-xs text-slate-400">{group.note}</span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {group.cards.map((card) => {
                const look = CARD_LOOK[card.label];
                const Icon = look.icon;
                const isTrend = card.label === 'NEW LEADS';
                return (
                  <div
                    key={card.label}
                    className="group relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-card transition-[box-shadow,transform,border-color] duration-200 ease-out-soft hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-card-hover motion-reduce:transform-none"
                    data-testid={`kpi-${testKey(card.label)}`}
                  >
                    <span className={cn('pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full blur-2xl opacity-70 transition-opacity duration-300 group-hover:opacity-100', look.glow)} aria-hidden="true" />
                    <div className="relative flex items-start justify-between gap-3">
                      <p className="pt-1 text-[13px] font-medium text-slate-500">{label(card.label)}</p>
                      <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset', look.tile)} aria-hidden="true">
                        <Icon className="h-[1.125rem] w-[1.125rem]" />
                      </span>
                    </div>
                    <div className="relative mt-3 text-[2rem] font-semibold leading-none tracking-tight tabular-nums text-slate-900" data-testid={`value-${testKey(card.label)}`}>
                      {isLoading ? <Skeleton className="h-8 w-16" /> : card.value.toLocaleString('en-US')}
                    </div>
                    <div className="relative mt-3 flex min-h-[1.375rem] items-center gap-2 text-xs">
                      {isLoading ? <Skeleton className="h-3 w-28" /> : isTrend ? (
                        <>
                          <span className={cn('inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-semibold ring-1 ring-inset',
                            weeklyChange >= 0 ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/15' : 'bg-rose-50 text-rose-700 ring-rose-600/15')}>
                            {weeklyChange >= 0 ? <ArrowUpRight className="h-3 w-3" aria-hidden="true" /> : <ArrowDownRight className="h-3 w-3" aria-hidden="true" />}
                            {Math.abs(weeklyChange)}%
                          </span>
                          <span className="text-slate-500">this week vs last</span>
                        </>
                      ) : card.subtext ? (
                        <span className={cn('font-medium', card.subtextClass)}>{card.subtext}</span>
                      ) : (
                        <span className="text-slate-400">In the last 30 days</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        {/* ── Bottom panels ── */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Recent Leads */}
          <section className={cn(surface.card, 'overflow-hidden lg:col-span-2')}>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className={text.h2}>{view === 'archived' ? 'Archived Leads' : 'Recent Leads'}</h2>
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium" role="group" aria-label="Which leads">
                  {(['active', 'archived'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setView(v)}
                      aria-pressed={view === v}
                      className={cn('rounded-md px-3 py-1', view === v ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800')}
                      data-testid={`view-${v}`}
                    >
                      {v === 'active' ? 'Active' : 'Archived'}
                    </button>
                  ))}
                </div>
              </div>
              <Link href="/super-admin/agencies" className="inline-flex items-center gap-1 text-sm font-medium text-brand-navy hover:underline underline-offset-4">
                View all <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
            {isLoading ? (
              <div className="space-y-4 p-6" role="status" aria-label="Loading leads">
                {[0, 1, 2, 3, 4].map((i) => <div key={i} className="flex gap-6"><Skeleton className="h-3.5 w-1/3" /><Skeleton className="h-3.5 w-1/6" /><Skeleton className="h-3.5 w-1/5" /></div>)}
              </div>
            ) : recentLeads.length === 0 ? (
              <EmptyState compact title="No leads found" description={view === 'archived' ? 'Archived leads will appear here.' : 'New leads from every agency will appear here.'} />
            ) : (
              <div className={table.scroll}>
                <table className={table.table}>
                  <thead className={table.head}>
                    <tr>
                      {['Business', 'Type', 'Coverage', 'Submitted', 'Agent', 'Status'].map((h) => (
                        <th key={h} scope="col" className={table.th}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {recentLeads.map((lead) => {
                      const st = STATUS_CONFIG[lead.status] || { label: lead.status, tone: 'neutral' as Tone };
                      return (
                        <tr key={lead.id} className={table.row}>
                          <td className={table.td}>
                            <button
                              type="button"
                              onClick={() => setSelectedLead(lead)}
                              className="text-left font-medium text-slate-900 hover:text-brand-navy hover:underline underline-offset-4"
                              data-testid={`button-lead-details-${lead.id}`}
                            >
                              {lead.insuredName}
                            </button>
                          </td>
                          <td className={cn(table.td, 'text-slate-500')}>{lead.businessType || '—'}</td>
                          <td className={table.td}>
                            <div className="flex flex-wrap gap-1">
                              {(lead.coverageTags?.length ? lead.coverageTags : ['GL']).map((tag) => (
                                <span key={tag} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">{tag}</span>
                              ))}
                            </div>
                          </td>
                          <td className={cn(table.td, 'whitespace-nowrap text-slate-500')}>{formatSubmitted(lead.createdAt)}</td>
                          <td className={cn(table.td, 'text-slate-500')}>{lead.agentName || '—'}</td>
                          <td className={table.td}>
                            <span className={badgeClass(st.tone)}><span className={dotClass(st.tone)} />{st.label}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Recent Activity */}
          <section className={cn(surface.card, 'overflow-hidden')}>
            <div className="border-b border-slate-100 px-5 py-4 sm:px-6">
              <h2 className={text.h2}>Recent Activity</h2>
            </div>
            <div className="max-h-[540px] overflow-y-auto">
              {isLoading ? (
                <div className="space-y-5 p-6" role="status" aria-label="Loading activity">
                  {[0, 1, 2, 3].map((i) => <div key={i} className="flex gap-3"><Skeleton className="h-8 w-8 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3 w-2/3" /><Skeleton className="h-3.5 w-1/2" /></div></div>)}
                </div>
              ) : recentActivity.length === 0 ? (
                <EmptyState compact title="No recent activity" description="Sign-ins, intakes and proposals will show here." />
              ) : (
                <ol className="relative px-5 py-3 sm:px-6">
                  {recentActivity.slice(0, 12).map((event, i, all) => (
                    <li key={event.id} className="relative flex gap-3 py-3">
                      {i < all.length - 1 && <span className="absolute left-[0.9375rem] top-11 bottom-0 w-px bg-slate-200" aria-hidden="true" />}
                      <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-mint/15 ring-4 ring-white" aria-hidden="true">
                        <span className="h-2 w-2 rounded-full bg-brand-mint-text" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs leading-snug text-slate-500">
                          {ACTIVITY_LABEL[event.eventType] || event.eventType.replace(/_/g, ' ')}
                        </p>
                        <p className="mt-0.5 truncate text-sm font-semibold leading-snug text-slate-900">
                          {event.entityName ||
                            (event.metadata?.insuredName as string) ||
                            (event.metadata?.agencyName as string) ||
                            'Unknown'}
                        </p>
                        <p className="mt-1 text-xs text-slate-400">
                          {timeAgo(event.createdAt)}
                          {event.userName ? ` · ${event.userName}` : ''}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </section>
        </div>
      </main>

      {selectedLead && (
        <LeadDetailsModal
          lead={selectedLead}
          onClose={() => setSelectedLead(null)}
          onChanged={() => {
            setSelectedLead(null);
            loadDashboard();
          }}
        />
      )}
    </div>
  );
}
