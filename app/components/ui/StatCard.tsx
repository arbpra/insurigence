'use client';

import type { ReactNode } from 'react';
import { cn } from './cn';

interface StatCardProps {
  label: string;
  value: number | string;
  icon?: ReactNode;
  trend?: {
    value: number;
    isPositive: boolean;
  };
  variant?: 'default' | 'standard' | 'es' | 'borderline' | 'accent';
  /** A line under the value. */
  note?: ReactNode;
  testId?: string;
  onClick?: () => void;
  active?: boolean;
}

const VARIANTS = {
  default: { tile: 'bg-brand-navy/[0.06] text-brand-navy', value: 'text-slate-900', ring: 'ring-brand-navy/30' },
  standard: { tile: 'bg-emerald-50 text-emerald-600', value: 'text-emerald-700', ring: 'ring-emerald-500/40' },
  es: { tile: 'bg-amber-50 text-amber-600', value: 'text-amber-700', ring: 'ring-amber-500/40' },
  borderline: { tile: 'bg-sky-50 text-sky-600', value: 'text-sky-700', ring: 'ring-sky-500/40' },
  accent: { tile: 'bg-brand-mint/15 text-brand-mint-text', value: 'text-brand-mint-text', ring: 'ring-brand-mint/50' },
} as const;

export function StatCard({ label, value, icon, trend, variant = 'default', note, testId, onClick, active }: StatCardProps) {
  const v = VARIANTS[variant];
  const body = (
    <span className="flex items-start justify-between gap-[16px]">
      <span className="block min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-slate-500">{label}</span>
        <span className={cn('block mt-2 text-[1.75rem] font-semibold leading-none tracking-tight tabular-nums', v.value)}>{value}</span>
        {trend && (
          <span className={cn('block mt-2 inline-flex items-center gap-1 text-xs font-medium', trend.isPositive ? 'text-emerald-600' : 'text-red-600')}>
            {trend.isPositive ? '▲' : '▼'} {trend.isPositive ? '+' : ''}{trend.value}% <span className="font-normal text-slate-500">from last month</span>
          </span>
        )}
        {note && <span className="block mt-2 text-xs text-slate-500">{note}</span>}
      </span>
      {icon && <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl [&_svg]:h-5 [&_svg]:w-5', v.tile)}>{icon}</span>}
    </span>
  );

  const frame = cn(
    'block w-full rounded-xl border border-slate-200/80 bg-white p-[20px] text-left shadow-card',
    onClick && 'cursor-pointer transition-[box-shadow,transform,border-color] duration-200 ease-out-soft hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-card-hover',
    active && cn('ring-2', v.ring),
  );

  if (onClick) {
    return <button type="button" className={frame} data-testid={testId} onClick={onClick} aria-pressed={active ?? undefined}>{body}</button>;
  }
  return <div className={frame} data-testid={testId}>{body}</div>;
}
