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
import { CardWave, Ribbons } from '@/components/admin/OverviewArt';
import { gg } from '@/components/admin/gg';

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

/**
 * Look of each KPI card. Pipeline cards are filled gradients (dark enough for white text);
 * Platform cards are white with a gradient icon tile, a matching top bar and a soft corner glow.
 */
const CARD_LOOK: Record<string, { icon: LucideIcon; fill: string; shadow: string; tile: string; glow: string }> = {
  'NEW LEADS': { icon: Sprout, fill: 'from-[#0B4A31] via-[#0F5B3E] to-[#178A5C]', shadow: 'shadow-[0_18px_40px_-16px_rgb(15_91_62/0.65)]', tile: '', glow: '' },
  EVALUATED: { icon: ScanFace, fill: 'from-[#4C1D95] via-[#5B21B6] to-[#7C3AED]', shadow: 'shadow-[0_18px_40px_-16px_rgb(91_33_182/0.6)]', tile: '', glow: '' },
  QUOTED: { icon: FileText, fill: 'from-[#92400E] via-[#B45309] to-[#D98A1A]', shadow: 'shadow-[0_18px_40px_-16px_rgb(180_83_9/0.6)]', tile: '', glow: '' },
  'PROPOSALS SENT': { icon: Send, fill: 'from-[#164E63] via-[#0E7490] to-[#0891B2]', shadow: 'shadow-[0_18px_40px_-16px_rgb(14_116_144/0.6)]', tile: '', glow: '' },
  'TOTAL AGENCIES': { icon: Building2, fill: '', shadow: 'shadow-[0_8px_18px_-6px_rgb(5_150_105/0.55)]', tile: 'from-emerald-500 to-[#0F5B3E]', glow: 'bg-emerald-400/15' },
  'ACTIVE AGENCIES': { icon: Activity, fill: '', shadow: 'shadow-[0_8px_18px_-6px_rgb(13_148_136/0.55)]', tile: 'from-teal-400 to-teal-700', glow: 'bg-teal-400/15' },
  'TOTAL USERS': { icon: UsersRound, fill: '', shadow: 'shadow-[0_8px_18px_-6px_rgb(37_99_235/0.5)]', tile: 'from-blue-400 to-blue-700', glow: 'bg-blue-400/15' },
  'ACTIVE USERS': { icon: UserRoundCheck, fill: '', shadow: 'shadow-[0_8px_18px_-6px_rgb(225_29_72/0.5)]', tile: 'from-rose-400 to-rose-600', glow: 'bg-rose-400/15' },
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
      <section className="relative max-w-7xl mx-auto px-[16px] sm:px-6 lg:px-8 pt-6 lg:pt-8">
        <div className="relative isolate overflow-hidden rounded-[22px] bg-gradient-to-br from-[#082F21] via-[#0F5B3E] to-[#137049] px-[20px] py-[24px] text-white shadow-[0_24px_50px_-24px_rgb(8_47_33/0.7)] ring-1 ring-inset ring-white/10 sm:px-8 sm:py-8 lg:px-10">
          {/* Decoration: gold top line, faint grid, gold and mint glows */}
          <div className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-transparent via-[#E9C46A] to-transparent" aria-hidden="true" />
          <div
            className="pointer-events-none absolute inset-0 -z-10 opacity-[0.35] [background-image:linear-gradient(rgb(255_255_255/0.07)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255/0.07)_1px,transparent_1px)] [background-size:32px_32px] [mask-image:radial-gradient(70%_90%_at_80%_20%,black,transparent)]"
            aria-hidden="true"
          />
          <div className="pointer-events-none absolute -right-24 -top-32 -z-10 h-80 w-80 rounded-full bg-[#E9C46A]/25 blur-3xl" aria-hidden="true" />
          <div className="pointer-events-none absolute -bottom-32 left-1/4 -z-10 h-64 w-64 rounded-full bg-emerald-300/15 blur-3xl" aria-hidden="true" />

          <div className="flex flex-col gap-[24px] lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <p className="mb-0 inline-flex items-center gap-2 rounded-full bg-white/10 px-[12px] py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/80 ring-1 ring-inset ring-white/15">
                <CalendarDays className="h-3.5 w-3.5 text-[#E9C46A]" aria-hidden="true" />
                {formatPageDate()}
              </p>
              <div className="mt-[16px] flex flex-wrap items-center gap-x-[12px] gap-y-2">
                <h1 className="mb-0 text-[24px] font-semibold leading-tight tracking-[-0.01em] text-white sm:text-[28px]">
                  {getGreeting()}, <span className="bg-gradient-to-r from-[#F3D98B] to-[#D9A43A] bg-clip-text text-transparent">{firstName}</span>
                </h1>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E9C46A]/15 px-[10px] py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#F3D98B] ring-1 ring-inset ring-[#E9C46A]/35">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />Super Admin
                </span>
              </div>
              <p className="mb-0 mt-[8px] max-w-xl text-[15px] text-white/70">Activity across every agency on Insurigence, over the last 30 days.</p>
            </div>

            {/* This week at a glance */}
            <div className="grid shrink-0 grid-cols-3 divide-x divide-white/10 rounded-2xl bg-white/[0.07] ring-1 ring-inset ring-white/15 backdrop-blur-sm" data-testid="hero-this-week">
              {[
                { label: 'New leads', value: kpis?.newLeadsThisWeek },
                { label: 'Proposals closed', value: kpis?.proposalsClosedThisWeek },
                { label: 'Agencies added', value: kpis?.agenciesOnboardedThisWeek },
              ].map((s) => (
                <div key={s.label} className="px-[12px] py-[14px] sm:px-6">
                  <div className="text-[24px] font-bold leading-none tabular-nums text-white">
                    {isLoading ? <Skeleton className="h-6 w-8 bg-white/20" /> : (s.value ?? 0).toLocaleString('en-US')}
                  </div>
                  <div className="mt-[8px] text-[10px] font-medium uppercase leading-snug tracking-[0.06em] text-white/60 sm:whitespace-nowrap sm:text-[11px] sm:tracking-[0.08em]">{s.label}</div>
                </div>
              ))}
              <div className="col-span-3 border-t border-white/10 px-[16px] py-2 text-center text-[11px] font-medium uppercase tracking-[0.12em] text-[#E9C46A] sm:px-6">This week</div>
            </div>
          </div>
        </div>
      </section>

      <main className="relative max-w-7xl mx-auto px-[16px] sm:px-6 lg:px-8 pt-6 pb-10 space-y-10">
        {/* ── Stat cards, in two groups ── */}
        {groups.map((group) => {
          const GroupIcon = group.icon;
          return (
            <section key={group.title} aria-labelledby={`kpi-group-${group.title}`}>
              <div className="mb-[16px] flex items-center justify-between gap-[12px]">
                <div className="flex items-baseline gap-[12px]">
                  <GroupIcon className={cn('h-5 w-5 self-center', group.iconClass)} aria-hidden="true" />
                  <h2 id={`kpi-group-${group.title}`} className="mb-0 text-[19px] font-semibold tracking-[-0.01em] text-slate-900">{group.title}</h2>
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
                  const filled = group.big;
                  const subtext = card.subtext || 'In the last 30 days';
                  return (
                    <div
                      key={card.label}
                      className={cn(
                        'group relative isolate overflow-hidden rounded-2xl p-[20px] transition-[box-shadow,transform] duration-300 ease-out-soft hover:-translate-y-1 motion-reduce:transform-none',
                        filled
                          ? cn('bg-gradient-to-br pb-[22px] text-white ring-1 ring-inset ring-white/10', look.fill, look.shadow)
                          : 'bg-white shadow-[0_1px_2px_rgb(15_40_30/0.05),0_10px_28px_-14px_rgb(15_40_30/0.18)] ring-1 ring-slate-200/80 hover:shadow-[0_2px_4px_rgb(15_40_30/0.05),0_20px_40px_-16px_rgb(15_40_30/0.26)]',
                      )}
                      data-testid={`kpi-${testKey(card.label)}`}
                    >
                      {filled ? (
                        <>
                          {/* Sheen, glow and a large watermark icon */}
                          <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(120%_80%_at_100%_0%,rgb(255_255_255/0.22),transparent_55%)]" aria-hidden="true" />
                          <div className="pointer-events-none absolute -bottom-10 -left-10 -z-10 h-32 w-32 rounded-full bg-white/10 blur-2xl" aria-hidden="true" />
                          <Icon className="pointer-events-none absolute -bottom-5 -right-4 -z-10 h-28 w-28 rotate-[-12deg] text-white/[0.09] transition-transform duration-500 ease-out-soft group-hover:rotate-0 group-hover:scale-110" aria-hidden="true" />
                          <CardWave className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-12 w-full text-white/[0.07]" />
                        </>
                      ) : (
                        <>
                          <div className={cn('absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r', look.tile)} aria-hidden="true" />
                          <div className={cn('pointer-events-none absolute -right-8 -top-8 -z-10 h-28 w-28 rounded-full blur-2xl transition-transform duration-500 group-hover:scale-125', look.glow)} aria-hidden="true" />
                        </>
                      )}
                      <div className="flex items-center justify-between gap-[12px]">
                        <p className={cn('mb-0 text-[12px] font-semibold uppercase tracking-[0.1em]', filled ? 'text-white/80' : 'text-slate-500')}>{label(card.label)}</p>
                        <span
                          className={cn(
                            'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
                            filled
                              ? 'bg-white/15 ring-1 ring-inset ring-white/25 backdrop-blur-sm'
                              : cn('bg-gradient-to-br text-white ring-1 ring-inset ring-white/20', look.tile, look.shadow),
                          )}
                          aria-hidden="true"
                        >
                          <Icon className="h-5 w-5" />
                        </span>
                      </div>
                      <div
                        className={cn('mt-[14px] text-[34px] font-bold leading-none tracking-[-0.02em] tabular-nums', filled ? 'text-white' : 'text-slate-900')}
                        data-testid={`value-${testKey(card.label)}`}
                      >
                        {isLoading ? <Skeleton className={cn('h-9 w-16', filled && 'bg-white/20')} /> : card.value.toLocaleString('en-US')}
                      </div>
                      <div className={cn('mt-[14px] flex min-h-[1.5rem] items-center gap-2 text-[13px]', filled && 'border-t border-white/15 pt-[12px]')}>
                        {isLoading ? <Skeleton className={cn('h-3 w-28', filled && 'bg-white/20')} /> : isTrend ? (
                          <>
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold text-white ring-1 ring-inset ring-white/25">
                              {weeklyChange >= 0 ? <ArrowUp className="h-3 w-3" aria-hidden="true" /> : <ArrowDown className="h-3 w-3" aria-hidden="true" />}
                              {Math.abs(weeklyChange)}%
                            </span>
                            <span className="text-white/85">this week vs last</span>
                          </>
                        ) : isOnboarded ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                            <CircleCheck className="h-4 w-4 fill-emerald-600 text-white" aria-hidden="true" />{card.subtext}
                          </span>
                        ) : (
                          <span className={filled ? 'text-white/85' : 'text-slate-500'}>{subtext}</span>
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
                <h2 className="mb-0 flex items-center gap-[12px] text-[19px] font-semibold tracking-[-0.01em] text-slate-900">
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
              <div className={gg.table.wrap}>
                <table className={cn(gg.table.table, 'min-w-[640px]')}>
                  <thead>
                    <tr>
                      {['Business', 'Type', 'Coverage', 'Submitted', 'Agent', 'Status'].map((h) => (
                        <th key={h} scope="col" className={gg.table.th}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {recentLeads.map((lead) => {
                      const st = STATUS_CONFIG[lead.status] || { label: lead.status, tone: 'neutral' as Tone };
                      const td = gg.table.td;
                      return (
                        <tr key={lead.id} className={gg.table.row}>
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
              <h2 className="mb-0 flex items-center gap-[12px] text-[19px] font-semibold tracking-[-0.01em] text-slate-900">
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
