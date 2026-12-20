'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAdminAuth } from './layout';
import {
  Activity, ArrowDown, ArrowRight, ArrowUp, BarChart3, Building2, CalendarDays, CircleCheck, FilePlus2, FileText,
  Layers, LogIn, ScanFace, ScanSearch, Send, ShieldCheck, Sprout, UserRoundCheck, Users, UsersRound, Zap,
  type LucideIcon,
} from 'lucide-react';
import LeadDetailsModal from '@/components/LeadDetailsModal';
import { EmptyState, Skeleton, badgeClass, cn, dotClass, type Tone } from '@/components/ui';
import { CardWave, HeroIllustration, Ribbons } from '@/components/admin/OverviewArt';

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

/** Icon and colours for each KPI card: icon disc, soft card tint and bottom wave. */
const CARD_LOOK: Record<string, { icon: LucideIcon; disc: string; tint: string; wave: string }> = {
  'NEW LEADS': { icon: Sprout, disc: 'bg-emerald-100/80 text-emerald-600', tint: 'from-white via-white to-emerald-50', wave: 'text-emerald-200' },
  EVALUATED: { icon: ScanFace, disc: 'bg-violet-100/80 text-violet-600', tint: 'from-white via-white to-violet-50', wave: 'text-violet-200' },
  QUOTED: { icon: FileText, disc: 'bg-amber-100/90 text-amber-600', tint: 'from-white via-white to-amber-50', wave: 'text-amber-200' },
  'PROPOSALS SENT': { icon: Send, disc: 'bg-cyan-100/80 text-cyan-600', tint: 'from-white via-white to-cyan-50', wave: 'text-cyan-200' },
  'TOTAL AGENCIES': { icon: Building2, disc: 'bg-emerald-100/80 text-emerald-700', tint: 'from-white to-emerald-50/70', wave: 'text-emerald-100' },
  'ACTIVE AGENCIES': { icon: Activity, disc: 'bg-teal-100/80 text-teal-600', tint: 'from-white to-teal-50/70', wave: 'text-teal-100' },
  'TOTAL USERS': { icon: UsersRound, disc: 'bg-blue-100/80 text-blue-600', tint: 'from-white to-blue-50/70', wave: 'text-blue-100' },
  'ACTIVE USERS': { icon: UserRoundCheck, disc: 'bg-rose-100/80 text-rose-600', tint: 'from-white to-rose-50/70', wave: 'text-rose-100' },
};

/** Timeline icon for each kind of activity. */
function activityIcon(type: string): LucideIcon | null {
  if (type === 'USER_LOGIN') return LogIn;
  if (type.startsWith('USER_')) return Users;
  if (type.startsWith('INTAKE_')) return FilePlus2;
  if (type.startsWith('PROPOSAL_')) return Send;
  if (type.startsWith('AGENCY_')) return Building2;
  if (type === 'LEAD_EVALUATED') return ScanSearch;
  return null;
}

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

  const groups = [
    { title: 'Pipeline', note: 'Last 30 days', icon: BarChart3, iconClass: 'text-amber-500', cards: statCards.slice(0, 4), big: true },
    { title: 'Platform', note: 'All agencies', icon: Layers, iconClass: 'text-emerald-600', cards: statCards.slice(4), big: false },
  ];

  return (
    <div className="relative min-h-screen overflow-hidden">
      {/* Soft wash behind the page */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[radial-gradient(60%_80%_at_85%_0%,rgb(233_196_106/0.22),transparent_70%),radial-gradient(50%_70%_at_10%_10%,rgb(46_138_94/0.10),transparent_70%)]" aria-hidden="true" />

      {/* ── Hero ── */}
      <section className="relative">
        <div className="relative max-w-7xl mx-auto px-[16px] sm:px-6 lg:px-8 pt-8 pb-14 lg:pt-10 lg:pb-20">
          <div className="flex items-center justify-between gap-6">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[15px] text-slate-500">
                <CalendarDays className="h-[18px] w-[18px] text-slate-400" aria-hidden="true" />
                {formatPageDate()}
              </p>
              <div className="mt-[12px] flex flex-wrap items-center gap-x-4 gap-y-2">
                <h1 className="font-display text-4xl font-bold leading-[1.1] tracking-tight text-slate-900 sm:text-5xl">
                  {getGreeting()}, <span className="text-brand-gold">{firstName}</span>
                </h1>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-[12px] py-1 text-xs font-semibold text-brand-forest ring-1 ring-inset ring-emerald-600/15">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Super Admin
                </span>
              </div>
              <p className="mt-[16px] text-base text-slate-600">Activity across every agency on Insurigence, over the last 30 days.</p>
            </div>
            <HeroIllustration className="hidden md:block h-40 w-auto shrink-0 lg:h-48" />
          </div>
        </div>
        <Ribbons className="pointer-events-none absolute inset-x-0 bottom-0 h-16 w-full lg:h-20" />
      </section>

      <main className="relative max-w-7xl mx-auto px-[16px] sm:px-6 lg:px-8 pt-6 pb-10 space-y-10">
        {/* ── Stat cards, in two groups ── */}
        {groups.map((group) => {
          const GroupIcon = group.icon;
          return (
            <section key={group.title} aria-labelledby={`kpi-group-${group.title}`}>
              <div className="mb-[16px] flex items-center justify-between gap-[12px]">
                <div className="flex items-baseline gap-[12px]">
                  <GroupIcon className={cn('h-6 w-6 self-center', group.iconClass)} aria-hidden="true" />
                  <h2 id={`kpi-group-${group.title}`} className="font-display text-2xl font-bold tracking-tight text-slate-900">{group.title}</h2>
                  <span className="whitespace-nowrap border-l border-slate-300 pl-3 text-sm text-slate-500">{group.note}</span>
                </div>
                {group.title === 'Pipeline' && (
                  <Link
                    href="/super-admin/activity"
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-[16px] py-2 text-sm font-medium text-slate-800 shadow-card ring-1 ring-slate-200/80 transition-[box-shadow,color] hover:text-brand-forest hover:shadow-card-hover"
                  >
                    View Details <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                )}
              </div>
              <div className="grid grid-cols-1 gap-[20px] sm:grid-cols-2 xl:grid-cols-4">
                {group.cards.map((card) => {
                  const look = CARD_LOOK[card.label];
                  const Icon = look.icon;
                  const isTrend = card.label === 'NEW LEADS';
                  const isOnboarded = card.label === 'TOTAL AGENCIES';
                  return (
                    <div
                      key={card.label}
                      className={cn(
                        'group relative overflow-hidden rounded-3xl border border-white bg-gradient-to-b p-[20px] shadow-[0_1px_2px_rgb(15_40_30/0.04),0_10px_30px_-12px_rgb(15_40_30/0.16)] ring-1 ring-slate-200/60',
                        'transition-[box-shadow,transform] duration-300 ease-out-soft hover:-translate-y-1 hover:shadow-[0_2px_4px_rgb(15_40_30/0.05),0_20px_40px_-14px_rgb(15_40_30/0.24)] motion-reduce:transform-none',
                        group.big ? 'pb-12' : 'pb-6',
                        look.tint,
                      )}
                      data-testid={`kpi-${testKey(card.label)}`}
                    >
                      {group.big && <CardWave className={cn('pointer-events-none absolute inset-x-0 bottom-0 h-14 w-full transition-transform duration-500 ease-out-soft group-hover:scale-y-110 origin-bottom', look.wave)} />}
                      <div className="relative flex items-center gap-[12px]">
                        <span className={cn('flex h-12 w-12 shrink-0 items-center justify-center rounded-full shadow-[inset_0_1px_0_rgb(255_255_255/0.8)]', look.disc)} aria-hidden="true">
                          <Icon className="h-6 w-6" />
                        </span>
                        <p className="text-[15px] font-semibold text-slate-800">{label(card.label)}</p>
                      </div>
                      <div className="relative mt-[16px] font-display text-[2.5rem] font-bold leading-none tabular-nums text-slate-900" data-testid={`value-${testKey(card.label)}`}>
                        {isLoading ? <Skeleton className="h-9 w-16" /> : card.value.toLocaleString('en-US')}
                      </div>
                      <div className="relative mt-[12px] flex min-h-[1.5rem] items-center gap-2 text-[13px]">
                        {isLoading ? <Skeleton className="h-3 w-28" /> : isTrend ? (
                          <>
                            <span className={cn('inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold',
                              weeklyChange >= 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700')}>
                              {weeklyChange >= 0 ? <ArrowUp className="h-3 w-3" aria-hidden="true" /> : <ArrowDown className="h-3 w-3" aria-hidden="true" />}
                              {Math.abs(weeklyChange)}%
                            </span>
                            <span className="text-slate-500">this week vs last</span>
                          </>
                        ) : isOnboarded ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                            <CircleCheck className="h-4 w-4 fill-emerald-600 text-white" aria-hidden="true" />{card.subtext}
                          </span>
                        ) : card.subtext ? (
                          <span className="text-slate-500">{card.subtext}</span>
                        ) : (
                          <span className="text-slate-500">In the last 30 days</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}

        {/* ── Bottom panels ── */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Recent Leads */}
          <section className="overflow-hidden rounded-3xl bg-white shadow-[0_1px_2px_rgb(15_40_30/0.04),0_14px_36px_-16px_rgb(15_40_30/0.18)] ring-1 ring-slate-200/60 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-[12px] px-[20px] pt-6 pb-[16px] sm:px-7">
              <div className="flex flex-wrap items-center gap-[16px]">
                <h2 className="flex items-center gap-[12px] font-display text-2xl font-bold tracking-tight text-slate-900">
                  <Users className="h-7 w-7 fill-amber-400 text-amber-500" aria-hidden="true" />
                  {view === 'archived' ? 'Archived Leads' : 'Recent Leads'}
                </h2>
                <div className="inline-flex gap-1 rounded-full bg-slate-100/80 p-1 text-sm font-medium" role="group" aria-label="Which leads">
                  {(['active', 'archived'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setView(v)}
                      aria-pressed={view === v}
                      className={cn('rounded-full px-[20px] py-1.5 transition-[background-color,color,box-shadow] duration-200',
                        view === v ? 'bg-brand-forest text-white shadow-[0_6px_14px_-6px_rgb(15_91_62/0.6)]' : 'text-slate-600 hover:text-slate-900')}
                      data-testid={`view-${v}`}
                    >
                      {v === 'active' ? 'Active' : 'Archived'}
                    </button>
                  ))}
                </div>
              </div>
              <Link href="/super-admin/agencies" className="group/va inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800 hover:text-brand-forest">
                View all <ArrowRight className="h-4 w-4 transition-transform group-hover/va:translate-x-0.5" aria-hidden="true" />
              </Link>
            </div>
            {isLoading ? (
              <div className="space-y-4 px-7 pb-7 pt-2" role="status" aria-label="Loading leads">
                {[0, 1, 2, 3, 4].map((i) => <div key={i} className="flex gap-6"><Skeleton className="h-3.5 w-1/3" /><Skeleton className="h-3.5 w-1/6" /><Skeleton className="h-3.5 w-1/5" /></div>)}
              </div>
            ) : recentLeads.length === 0 ? (
              <EmptyState compact title="No leads found" description={view === 'archived' ? 'Archived leads will appear here.' : 'New leads from every agency will appear here.'} />
            ) : (
              <div className="overflow-x-auto px-[12px] pb-[16px] sm:px-5">
                <table className="w-full min-w-[640px] border-separate border-spacing-0 text-sm">
                  <thead>
                    <tr>
                      {['Business', 'Type', 'Coverage', 'Submitted', 'Agent', 'Status'].map((h, i, all) => (
                        <th key={h} scope="col" className={cn('bg-slate-50 px-[12px] py-[12px] text-left text-xs font-semibold uppercase tracking-wide text-slate-600',
                          i === 0 && 'rounded-l-xl', i === all.length - 1 && 'rounded-r-xl')}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {recentLeads.map((lead) => {
                      const st = STATUS_CONFIG[lead.status] || { label: lead.status, tone: 'neutral' as Tone };
                      const td = 'border-b border-slate-100 px-[12px] py-3.5 align-middle group-last/row:border-b-0';
                      return (
                        <tr key={lead.id} className="group/row transition-colors hover:bg-emerald-50/40">
                          <td className={td}>
                            <button
                              type="button"
                              onClick={() => setSelectedLead(lead)}
                              className="text-left font-medium text-slate-900 hover:text-brand-forest hover:underline underline-offset-4"
                              data-testid={`button-lead-details-${lead.id}`}
                            >
                              {lead.insuredName}
                            </button>
                          </td>
                          <td className={cn(td, 'text-slate-600')}>{lead.businessType || '—'}</td>
                          <td className={td}>
                            <div className="flex flex-wrap gap-1">
                              {(lead.coverageTags?.length ? lead.coverageTags : ['GL']).map((tag) => (
                                <span key={tag} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">{tag}</span>
                              ))}
                            </div>
                          </td>
                          <td className={cn(td, 'whitespace-nowrap text-slate-600')}>{formatSubmitted(lead.createdAt)}</td>
                          <td className={cn(td, 'text-slate-600')}>{lead.agentName || '—'}</td>
                          <td className={td}>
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
          <section className="overflow-hidden rounded-3xl bg-white shadow-[0_1px_2px_rgb(15_40_30/0.04),0_14px_36px_-16px_rgb(15_40_30/0.18)] ring-1 ring-slate-200/60">
            <div className="mx-[20px] border-b border-slate-100 pt-6 pb-[16px] sm:mx-7">
              <h2 className="flex items-center gap-[12px] font-display text-2xl font-bold tracking-tight text-slate-900">
                <Zap className="h-6 w-6 fill-amber-400 text-amber-500" aria-hidden="true" />
                Recent Activity
              </h2>
            </div>
            <div className="max-h-[560px] overflow-y-auto">
              {isLoading ? (
                <div className="space-y-5 p-6" role="status" aria-label="Loading activity">
                  {[0, 1, 2, 3].map((i) => <div key={i} className="flex gap-[12px]"><Skeleton className="h-10 w-10 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3 w-2/3" /><Skeleton className="h-3.5 w-1/2" /></div></div>)}
                </div>
              ) : recentActivity.length === 0 ? (
                <EmptyState compact title="No recent activity" description="Sign-ins, intakes and proposals will show here." />
              ) : (
                <ol className="relative px-[20px] py-[12px] sm:px-7">
                  {recentActivity.slice(0, 12).map((event, i, all) => {
                    const EvIcon = activityIcon(event.eventType);
                    return (
                      <li key={event.id} className="relative flex gap-[16px] py-[12px]">
                        {i < all.length - 1 && <span className="absolute left-5 top-[3.25rem] -bottom-3 w-px bg-emerald-100" aria-hidden="true" />}
                        <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-50 ring-4 ring-white" aria-hidden="true">
                          {EvIcon ? <EvIcon className="h-[18px] w-[18px] text-emerald-700" /> : <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs leading-snug text-slate-500">
                            {ACTIVITY_LABEL[event.eventType] || event.eventType.replace(/_/g, ' ')}
                          </p>
                          <p className="mt-0.5 truncate text-[15px] font-semibold leading-snug text-slate-900">
                            {event.entityName ||
                              (event.metadata?.insuredName as string) ||
                              (event.metadata?.agencyName as string) ||
                              'Unknown'}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            {timeAgo(event.createdAt)}
                            {event.userName ? ` · ${event.userName}` : ''}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </section>
        </div>
      </main>

      <Ribbons flip className="pointer-events-none relative h-20 w-full -mb-6" />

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
