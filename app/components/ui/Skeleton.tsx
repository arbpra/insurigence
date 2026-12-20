import { cn } from './cn';
import { surface } from './styles';

/** A shimmering placeholder block. Size it with classes (h-4 w-32). */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('ui-skeleton h-4', className)} aria-hidden="true" />;
}

/** Placeholder rows for a table that is still loading. */
export function TableSkeleton({ rows = 5, columns = 4, label = 'Loading…' }: { rows?: number; columns?: number; label?: string }) {
  const widths = ['w-2/5', 'w-1/4', 'w-1/5', 'w-1/6', 'w-1/4', 'w-1/5'];
  return (
    <div className={surface.card} role="status" aria-label={label}>
      <div className="h-11 border-b border-slate-200 bg-slate-50/80 rounded-t-xl" />
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-6 border-b border-slate-100 px-[16px] py-[16px] last:border-0">
          {Array.from({ length: columns }, (_, c) => <Skeleton key={c} className={cn('h-3.5', widths[(r + c) % widths.length])} />)}
        </div>
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}

/** Placeholder for a page of cards: a title line and a few blocks. */
export function PageSkeleton({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-6">
      <div className="space-y-2"><Skeleton className="h-7 w-56" /><Skeleton className="h-4 w-80 max-w-full" /></div>
      <div className="grid gap-[16px] grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <div key={i} className={cn(surface.card, 'p-[20px] space-y-3')}><Skeleton className="h-3.5 w-24" /><Skeleton className="h-7 w-16" /></div>)}
      </div>
      <TableSkeleton />
      <span className="sr-only">{label}</span>
    </div>
  );
}
