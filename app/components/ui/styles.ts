/**
 * The signed-in design system as class strings, for pages that build their own
 * markup. The components in this folder use the same strings, so a page that
 * uses either looks the same. Brand: navy #0D2137, mint #00E6A7.
 */
import { cn } from './cn';

/* ── Type ─────────────────────────────────────────────────────────────── */
export const text = {
  /** Page title. */
  h1: 'mb-0 text-2xl sm:text-[1.625rem] leading-tight font-semibold tracking-tight text-brand-navy',
  /** Section or card title. */
  h2: 'mb-0 text-base font-semibold tracking-tight text-slate-900',
  /** Small heading inside a card. */
  h3: 'mb-0 text-sm font-semibold text-slate-900',
  subtitle: 'mb-0 text-sm leading-6 text-slate-500',
  body: 'mb-0 text-sm leading-6 text-slate-700',
  muted: 'text-sm text-slate-500',
  small: 'mb-0 text-xs leading-5 text-slate-500',
  /** Uppercase section label, e.g. in the sidebar. */
  eyebrow: 'text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400',
  error: 'text-sm text-red-600',
  link: 'font-medium text-brand-navy underline-offset-4 hover:underline',
} as const;

/* ── Buttons ──────────────────────────────────────────────────────────── */
export type ButtonVariant = 'primary' | 'secondary' | 'accent' | 'ghost' | 'danger' | 'danger-outline' | 'link';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm';

const BUTTON_BASE = 'relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium select-none '
  + 'transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out-soft '
  + 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-brand-navy/50 '
  + 'active:scale-[0.98] motion-reduce:transform-none '
  + 'disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand-navy text-white shadow-xs shadow-brand-navy/20 hover:bg-brand-navy-hover hover:shadow-card-hover hover:-translate-y-px',
  secondary: 'bg-white text-slate-700 border border-slate-300 shadow-xs hover:bg-slate-50 hover:border-slate-400 hover:text-slate-900',
  accent: 'bg-brand-mint text-brand-navy font-semibold shadow-xs shadow-brand-mint/30 hover:bg-brand-mint-hover hover:shadow-card-hover hover:-translate-y-px',
  ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
  danger: 'bg-red-600 text-white shadow-xs hover:bg-red-700 hover:shadow-card-hover hover:-translate-y-px focus-visible:ring-red-600/50',
  'danger-outline': 'bg-white text-red-700 border border-red-200 shadow-xs hover:bg-red-50 hover:border-red-300 focus-visible:ring-red-600/50',
  link: 'text-brand-navy underline-offset-4 hover:underline px-0 py-0 h-auto active:scale-100',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-xs gap-1.5',
  sm: 'h-8 px-[12px] text-sm gap-1.5',
  md: 'h-10 px-[16px] text-sm',
  lg: 'h-11 px-[20px] text-[0.9375rem]',
  icon: 'h-10 w-10 p-0',
  'icon-sm': 'h-8 w-8 p-0',
};

/** A button's classes, for a <button> or <Link> a page builds itself. */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', extra?: string): string {
  return cn(BUTTON_BASE, BUTTON_SIZES[size], BUTTON_VARIANTS[variant], variant === 'link' && 'h-auto px-0', extra);
}

/* ── Fields ───────────────────────────────────────────────────────────── */
const FIELD = 'block w-full rounded-lg border border-slate-300 bg-white text-sm text-slate-900 shadow-xs '
  + 'placeholder:text-slate-400 transition-[border-color,box-shadow] duration-150 '
  + 'hover:border-slate-400 focus:outline-none focus:border-brand-navy focus:ring-4 focus:ring-brand-navy/10 '
  + 'disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500 disabled:hover:border-slate-300 '
  + 'aria-[invalid=true]:border-red-400 aria-[invalid=true]:focus:ring-red-500/15';

export const field = {
  input: cn(FIELD, 'h-10 px-[12px]'),
  inputSm: cn(FIELD, 'h-8 px-2.5 text-sm'),
  /** The arrow is drawn by .ui-select in globals.css. */
  select: cn(FIELD, 'ui-select h-10 pl-3 pr-9 appearance-none'),
  textarea: cn(FIELD, 'px-[12px] py-2.5 min-h-[5.5rem] leading-6'),
  label: 'block text-sm font-medium text-slate-700 mb-1.5',
  hint: 'mt-1.5 text-xs leading-5 text-slate-500',
  error: 'mt-1.5 text-xs font-medium text-red-600',
  checkbox: 'h-4 w-4 rounded border-slate-300 text-brand-navy accent-brand-navy cursor-pointer focus-visible:ring-2 focus-visible:ring-brand-navy/40',
  /** A checkbox or radio with its label beside it. */
  choice: 'inline-flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none',
} as const;

/* ── Surfaces ─────────────────────────────────────────────────────────── */
export const surface = {
  card: 'rounded-xl border border-slate-200/80 bg-white shadow-card',
  cardPadded: 'rounded-xl border border-slate-200/80 bg-white shadow-card p-[20px] sm:p-6',
  /** A card that lifts on hover (clickable). */
  cardInteractive: 'rounded-xl border border-slate-200/80 bg-white shadow-card transition-[box-shadow,transform,border-color] duration-200 ease-out-soft hover:shadow-card-hover hover:-translate-y-0.5 hover:border-slate-300',
  /** A quiet inset panel inside a card. */
  inset: 'rounded-lg border border-slate-200 bg-slate-50/70 p-[16px]',
  divider: 'border-t border-slate-200/80',
  /** Notice boxes. */
  info: 'rounded-lg border border-sky-200 bg-sky-50 px-[16px] py-[12px] text-sm text-sky-900',
  warning: 'rounded-lg border border-amber-200 bg-amber-50 px-[16px] py-[12px] text-sm text-amber-900',
  danger: 'rounded-lg border border-rose-200 bg-rose-50 px-[16px] py-[12px] text-sm text-rose-800',
  success: 'rounded-lg border border-emerald-200 bg-emerald-50 px-[16px] py-[12px] text-sm text-emerald-900',
} as const;

/* ── Tables ───────────────────────────────────────────────────────────── */
export const table = {
  /** The rounded frame around a table; scrolls sideways only if it must. */
  frame: 'overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-card',
  scroll: 'overflow-x-auto',
  table: 'w-full text-sm text-left',
  head: 'sticky top-0 z-10 bg-slate-50/95 backdrop-blur supports-[backdrop-filter]:bg-slate-50/80',
  th: 'px-[16px] py-[12px] text-xs font-semibold uppercase tracking-[0.06em] text-slate-500 border-b border-slate-200 whitespace-nowrap',
  row: 'border-b border-slate-100 last:border-0 even:bg-slate-50/40 hover:bg-slate-50',
  rowClickable: 'border-b border-slate-100 last:border-0 even:bg-slate-50/40 hover:bg-sky-50/50 cursor-pointer',
  td: 'px-[16px] py-3.5 text-slate-700 align-middle',
  tdStrong: 'px-[16px] py-3.5 font-medium text-slate-900 align-middle',
} as const;

/* ── Badges ───────────────────────────────────────────────────────────── */
export type Tone = 'neutral' | 'navy' | 'mint' | 'green' | 'amber' | 'red' | 'blue' | 'violet' | 'sky';

const TONES: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-500/15',
  navy: 'bg-brand-navy/[0.07] text-brand-navy ring-brand-navy/15',
  mint: 'bg-brand-mint/15 text-brand-mint-text ring-brand-mint/30',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  amber: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  // Rose, not red: globals.css repaints .bg-red-50.text-red-700 as a solid pill.
  red: 'bg-rose-50 text-rose-700 ring-rose-600/20',
  blue: 'bg-blue-50 text-blue-700 ring-blue-600/20',
  violet: 'bg-violet-50 text-violet-700 ring-violet-600/20',
  sky: 'bg-sky-50 text-sky-800 ring-sky-600/20',
};

const DOTS: Record<Tone, string> = {
  neutral: 'bg-slate-400', navy: 'bg-brand-navy', mint: 'bg-brand-mint', green: 'bg-emerald-500', amber: 'bg-amber-500',
  red: 'bg-rose-500', blue: 'bg-blue-500', violet: 'bg-violet-500', sky: 'bg-sky-500',
};

/** An elegant pill: subtle fill, hairline ring, readable text. */
export function badgeClass(tone: Tone = 'neutral', extra?: string): string {
  return cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap', TONES[tone], extra);
}

/** The small status dot used inside a badge. */
export const dotClass = (tone: Tone = 'neutral') => cn('h-1.5 w-1.5 rounded-full shrink-0', DOTS[tone]);

/* ── Layout ───────────────────────────────────────────────────────────── */
export const layout = {
  /** Vertical rhythm between a page's blocks. */
  stack: 'space-y-6',
  /** Responsive grid for stat cards. */
  stats: 'grid gap-[16px] grid-cols-1 sm:grid-cols-2 xl:grid-cols-4',
  /** Two-column form grid that stacks on phones. */
  formGrid: 'grid gap-x-5 gap-y-4 grid-cols-1 sm:grid-cols-2',
  /** Row of buttons at the end of a form. */
  actions: 'flex flex-wrap items-center justify-end gap-[12px]',
} as const;
