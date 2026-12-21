'use client';

/**
 * Green-and-gold kit for the Super Admin pages: class tokens and a few small
 * pieces (page hero, pill tabs, switch, stat card, note) so every page matches
 * the Overview. Spacing avoids Bootstrap's !important 3–5 utilities.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ChevronRight, Lightbulb, type LucideIcon } from 'lucide-react';
import { cn } from '@/components/ui';
import { CardWave, Ribbons } from './OverviewArt';

const field =
  'block w-full rounded-xl border border-slate-200 bg-white px-[14px] py-2.5 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 ' +
  'transition-[border-color,box-shadow] duration-150 hover:border-slate-300 focus:border-brand-forest focus:outline-none focus:ring-4 focus:ring-emerald-600/10 ' +
  'disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500';

const btnBase =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-semibold transition-[background-color,color,box-shadow,transform] duration-200 ease-out-soft ' +
  'focus-visible:outline-none focus-visible:ring-4 disabled:pointer-events-none disabled:opacity-50 active:translate-y-0';

export const gg = {
  page: 'relative min-h-screen overflow-hidden',
  wrap: 'relative max-w-7xl mx-auto px-[16px] sm:px-6 lg:px-8',
  card: 'rounded-3xl bg-white shadow-[0_1px_2px_rgb(15_40_30/0.04),0_14px_36px_-16px_rgb(15_40_30/0.18)] ring-1 ring-slate-200/60',
  cardBody: 'px-6 py-6 sm:px-7',
  cardHead: 'flex flex-wrap items-center justify-between gap-[12px] px-6 pt-6 pb-[16px] sm:px-7',
  h2: 'mb-0 font-display text-xl font-bold tracking-tight text-slate-900 sm:text-2xl',
  h3: 'mb-0 text-[15px] font-semibold text-slate-900',
  section: 'mb-0 text-xs font-semibold uppercase tracking-[0.08em] text-brand-forest/80',
  label: 'mb-1.5 block text-sm font-medium text-slate-700',
  hint: 'mb-0 mt-1.5 text-xs leading-5 text-slate-500',
  muted: 'mb-0 text-sm text-slate-500',
  input: field,
  select: `${field} ui-select appearance-none pr-10`,
  textarea: `${field} resize-y leading-6`,
  check: 'h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 accent-[#0F5B3E]',
  btn: {
    primary: `${btnBase} bg-brand-forest px-[20px] py-2.5 text-white shadow-[0_6px_16px_-6px_rgb(15_91_62/0.55)] hover:-translate-y-px hover:bg-brand-forest-hover focus-visible:ring-emerald-600/25`,
    secondary: `${btnBase} bg-white px-[20px] py-2.5 text-slate-700 shadow-xs ring-1 ring-slate-200 hover:bg-emerald-50 hover:text-brand-forest hover:ring-emerald-200 focus-visible:ring-emerald-600/20`,
    gold: `${btnBase} bg-gradient-to-b from-[#E9B949] to-[#C8901E] px-[20px] py-2.5 text-white shadow-[0_6px_16px_-6px_rgb(200_144_30/0.6)] hover:-translate-y-px hover:brightness-105 focus-visible:ring-amber-500/30`,
    small: `${btnBase} px-[12px] py-1.5 text-xs`,
    link: 'inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-semibold text-brand-forest transition-colors hover:bg-emerald-50 hover:text-brand-forest-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/30',
    danger: 'inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/30',
  },
  table: {
    // Framed table: deep-green header with a gold rule, light row and column lines, soft zebra rows.
    wrap: 'mx-[16px] mb-6 overflow-x-auto rounded-2xl bg-white shadow-[0_1px_2px_rgb(15_40_30/0.04)] ring-1 ring-slate-200/90 sm:mx-6',
    table: 'mb-0 w-full border-separate border-spacing-0 text-sm',
    th: 'whitespace-nowrap border-b-2 border-r border-b-[#D4A537] border-r-white/10 bg-gradient-to-b from-[#16704F] to-brand-forest px-[16px] py-3.5 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-white/95 last:border-r-0',
    row: 'group/row transition-colors duration-150 odd:bg-white even:bg-[#F7FAF7] hover:!bg-emerald-50/80',
    td: 'border-b border-r border-slate-200/60 px-[16px] py-3.5 align-middle last:border-r-0 group-last/row:border-b-0',
  },
};

/** Soft green and gold wash behind a page. */
export function PageWash() {
  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(60%_80%_at_85%_0%,rgb(233_196_106/0.2),transparent_70%),radial-gradient(50%_70%_at_10%_10%,rgb(46_138_94/0.10),transparent_70%)]"
      aria-hidden="true"
    />
  );
}

export interface Crumb { label: string; href?: string; testId?: string }

/** Page hero: breadcrumbs, a leading mark, serif title, badges, subtitle and actions, over ribbons. */
export function AdminHero({
  crumbs, leading, title, badges, subtitle, actions, children,
}: {
  crumbs?: Crumb[];
  leading?: ReactNode;
  title: ReactNode;
  badges?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="relative">
      <div className={cn(gg.wrap, 'pt-8 pb-12 lg:pt-10 lg:pb-16')}>
        {crumbs && crumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-[16px]">
            <ol className="mb-0 flex flex-wrap items-center gap-1.5 pl-0 text-sm text-slate-500">
              {crumbs.map((c, i) => {
                const last = i === crumbs.length - 1;
                return (
                  <li key={`${c.label}-${i}`} className="flex items-center gap-1.5">
                    {c.href && !last
                      ? <Link href={c.href} className="text-slate-500 no-underline hover:text-brand-forest" data-testid={c.testId}>{c.label}</Link>
                      : <span aria-current={last ? 'page' : undefined} className={last ? 'font-medium text-slate-800' : undefined}>{c.label}</span>}
                    {!last && <ChevronRight className="h-3.5 w-3.5 text-slate-300" aria-hidden="true" />}
                  </li>
                );
              })}
            </ol>
          </nav>
        )}
        <div className="flex flex-col gap-[20px] sm:flex-row sm:items-end sm:justify-between">
          <div className="flex min-w-0 items-center gap-[16px]">
            {leading}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-[12px] gap-y-2">
                <h1 className="mb-0 font-display text-3xl font-bold leading-tight tracking-tight text-slate-900 sm:text-4xl">{title}</h1>
                {badges}
              </div>
              {subtitle && <div className="mt-2 text-[15px] text-slate-600">{subtitle}</div>}
            </div>
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-[12px]">{actions}</div>}
        </div>
        {children}
      </div>
      <Ribbons className="pointer-events-none absolute inset-x-0 bottom-0 h-12 w-full lg:h-16" />
    </section>
  );
}

/** Rounded icon tile used as a hero's leading mark. */
export function HeroMark({ icon: Icon, children, color }: { icon?: LucideIcon; children?: ReactNode; color?: string }) {
  return (
    <span
      className="hidden sm:flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-brand-forest text-xl font-bold text-white shadow-[0_10px_24px_-10px_rgb(15_91_62/0.7)] ring-4 ring-white"
      style={color ? { backgroundColor: color } : undefined}
      aria-hidden="true"
    >
      {Icon ? <Icon className="h-6 w-6" /> : children}
    </span>
  );
}

/** Green pill with an icon, as on the Overview. */
export function GgPill({ icon: Icon, children, tone = 'green' }: { icon?: LucideIcon; children: ReactNode; tone?: 'green' | 'amber' | 'rose' | 'slate' | 'blue' | 'violet' }) {
  const tones = {
    green: 'bg-emerald-50 text-brand-forest ring-emerald-600/15',
    amber: 'bg-amber-50 text-amber-700 ring-amber-600/20',
    rose: 'bg-rose-50 text-rose-700 ring-rose-600/15',
    slate: 'bg-slate-100 text-slate-600 ring-slate-500/15',
    blue: 'bg-sky-50 text-sky-700 ring-sky-600/15',
    violet: 'bg-violet-50 text-violet-700 ring-violet-600/15',
  };
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset', tones[tone])}>
      {Icon && <Icon className="h-3.5 w-3.5" aria-hidden="true" />}
      {children}
    </span>
  );
}

/** Pill tabs; the active one is solid green. */
export function GgTabs<T extends string>({
  tabs, value, onChange, label,
}: {
  tabs: { id: T; label: string; icon?: LucideIcon; testId?: string }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-slate-100/80 p-1 [scrollbar-width:none]">
      {tabs.map(({ id, label: l, icon: Icon, testId }) => {
        const active = id === value;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(id)}
            data-testid={testId}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-[16px] py-2 text-sm font-medium transition-[background-color,color,box-shadow] duration-200',
              active ? 'bg-brand-forest text-white shadow-[0_6px_14px_-6px_rgb(15_91_62/0.6)]' : 'text-slate-600 hover:bg-white hover:text-slate-900',
            )}
          >
            {Icon && <Icon className={cn('h-4 w-4', active ? 'text-white' : 'text-slate-400')} aria-hidden="true" />}
            {l}
          </button>
        );
      })}
    </div>
  );
}

/** On/off switch. */
export function GgSwitch({
  checked, onChange, label, testId, disabled, size = 'md',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  testId?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
}) {
  const sm = size === 'sm';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      data-testid={testId}
      className={cn(
        'relative inline-flex shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-600/25 disabled:cursor-not-allowed disabled:opacity-50',
        sm ? 'h-5 w-9' : 'h-6 w-11',
        checked ? 'bg-brand-forest' : 'bg-slate-200',
      )}
    >
      <span
        className={cn(
          'inline-block transform rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.2)] transition-transform duration-200 ease-out-soft',
          sm ? 'h-4 w-4' : 'h-5 w-5',
          checked ? (sm ? 'translate-x-[18px]' : 'translate-x-[22px]') : 'translate-x-0.5',
        )}
      />
    </button>
  );
}

const STAT_TONES = {
  green: { disc: 'bg-emerald-100/80 text-emerald-700', tint: 'to-emerald-50', wave: 'text-emerald-200' },
  violet: { disc: 'bg-violet-100/80 text-violet-600', tint: 'to-violet-50', wave: 'text-violet-200' },
  amber: { disc: 'bg-amber-100/90 text-amber-600', tint: 'to-amber-50', wave: 'text-amber-200' },
  cyan: { disc: 'bg-cyan-100/80 text-cyan-600', tint: 'to-cyan-50', wave: 'text-cyan-200' },
  blue: { disc: 'bg-blue-100/80 text-blue-600', tint: 'to-blue-50', wave: 'text-blue-200' },
  rose: { disc: 'bg-rose-100/80 text-rose-600', tint: 'to-rose-50', wave: 'text-rose-200' },
  teal: { disc: 'bg-teal-100/80 text-teal-600', tint: 'to-teal-50', wave: 'text-teal-200' },
};
export type StatTone = keyof typeof STAT_TONES;

/** KPI card in the Overview's style; becomes a link when href is given. */
export function GgStat({
  label, value, note, icon: Icon, tone = 'green', testId, href, wave = true, compact = false,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  icon: LucideIcon;
  tone?: StatTone;
  testId?: string;
  href?: string;
  wave?: boolean;
  compact?: boolean;
}) {
  const t = STAT_TONES[tone];
  const body = (
    <>
      {wave && <CardWave className={cn('pointer-events-none absolute inset-x-0 bottom-0 h-10 w-full origin-bottom transition-transform duration-500 ease-out-soft group-hover:scale-y-110', t.wave)} />}
      <div className="relative flex items-center gap-[12px]">
        <span className={cn('flex shrink-0 items-center justify-center rounded-full shadow-[inset_0_1px_0_rgb(255_255_255/0.8)]', compact ? 'h-10 w-10' : 'h-12 w-12', t.disc)} aria-hidden="true">
          <Icon className={compact ? 'h-5 w-5' : 'h-6 w-6'} />
        </span>
        <p className="mb-0 text-[15px] font-semibold text-slate-800">{label}</p>
        {href && <ChevronRight className="ml-auto h-5 w-5 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-forest" aria-hidden="true" />}
      </div>
      <div className={cn('relative font-display font-bold leading-none tabular-nums text-slate-900', compact ? 'mt-[12px] text-3xl' : 'mt-[16px] text-[2.5rem]')}>{value}</div>
      {note && <div className="relative mt-2 text-[13px] text-slate-500">{note}</div>}
    </>
  );
  const cls = cn(
    'group relative block overflow-hidden rounded-3xl bg-gradient-to-b from-white via-white p-[20px] no-underline ring-1 ring-slate-200/60',
    'shadow-[0_1px_2px_rgb(15_40_30/0.04),0_10px_30px_-12px_rgb(15_40_30/0.16)] transition-[box-shadow,transform] duration-300 ease-out-soft',
    'hover:-translate-y-1 hover:shadow-[0_2px_4px_rgb(15_40_30/0.05),0_20px_40px_-14px_rgb(15_40_30/0.24)] motion-reduce:transform-none',
    wave ? 'pb-10' : '',
    t.tint,
  );
  return href
    ? <Link href={href} className={cls} data-testid={testId}>{body}</Link>
    : <div className={cls} data-testid={testId}>{body}</div>;
}

/** "How it works" note with a gold bulb. */
export function GgNote({ title, children }: { title: string; children: ReactNode }) {
  return (
    <aside className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-amber-50/80 via-white to-emerald-50/60 p-6 ring-1 ring-amber-200/50">
      <div className="flex gap-[16px]">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600" aria-hidden="true">
          <Lightbulb className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h3 className="mb-2 font-display text-lg font-bold text-slate-900">{title}</h3>
          <div className="text-sm leading-6 text-slate-600">{children}</div>
        </div>
      </div>
    </aside>
  );
}

/** Empty table row with a message. */
export function GgEmptyRow({ colSpan, icon: Icon, title, hint }: { colSpan: number; icon: LucideIcon; title: string; hint?: string }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-[16px] py-12 text-center">
        <span className="mx-auto mb-[12px] flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600" aria-hidden="true">
          <Icon className="h-6 w-6" />
        </span>
        <p className="mb-0 font-semibold text-slate-800">{title}</p>
        {hint && <p className="mb-0 mt-1 text-sm text-slate-500">{hint}</p>}
      </td>
    </tr>
  );
}

/** Centered loading spinner for a page. */
export function GgLoading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center" role="status" aria-label={label}>
      <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-emerald-100 border-t-brand-forest" />
    </div>
  );
}
