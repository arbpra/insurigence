'use client';

import type { ReactNode } from 'react';
import { badgeClass, dotClass, type Tone } from './styles';

/** Named variants used across the app, each mapped to a tone. */
type BadgeVariant =
  | 'standard'
  | 'es'
  | 'borderline'
  | 'new'
  | 'pending'
  | 'reviewed'
  | 'converted'
  | 'rejected'
  | 'active'
  | 'paused'
  | 'solo'
  | 'growth'
  | 'multi_location';

const VARIANT_TONES: Record<BadgeVariant, Tone> = {
  standard: 'green',
  es: 'amber',
  borderline: 'sky',
  new: 'neutral',
  pending: 'amber',
  reviewed: 'blue',
  converted: 'green',
  rejected: 'red',
  active: 'green',
  paused: 'neutral',
  solo: 'neutral',
  growth: 'mint',
  multi_location: 'blue',
};

interface BadgeProps {
  /** A named variant (kept for existing pages)… */
  variant?: BadgeVariant;
  /** …or a tone directly. */
  tone?: Tone;
  /** A leading status dot. */
  dot?: boolean;
  children: ReactNode;
  icon?: ReactNode;
  testId?: string;
  className?: string;
}

export function Badge({ variant, tone, dot, children, icon, testId, className }: BadgeProps) {
  const t: Tone = tone ?? (variant ? VARIANT_TONES[variant] ?? 'neutral' : 'neutral');
  return (
    <span className={badgeClass(t, className)} data-testid={testId}>
      {dot && <span className={dotClass(t)} aria-hidden="true" />}
      {icon}
      {children}
    </span>
  );
}

export function MarketBadge({ classification }: { classification: string | null }) {
  if (!classification) {
    return <Badge variant="new">Pending</Badge>;
  }

  const variant = classification.toLowerCase().replace('&', '').replace(' ', '') as BadgeVariant;
  const label = classification === 'E&S' ? 'E&S' : classification;

  return <Badge variant={variant === 'es' ? 'es' : variant}>{label}</Badge>;
}

export function StatusBadge({ status }: { status: string }) {
  const variant = status.toLowerCase().replace('_', '') as BadgeVariant;
  const label = status.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase());

  return <Badge variant={variant} dot>{label}</Badge>;
}
