import type { ReactNode } from 'react';
import { cn } from './cn';

interface EmptyStateProps {
  title: ReactNode;
  description?: ReactNode;
  /** An icon (24px svg); a calm default is used if left out. */
  icon?: ReactNode;
  /** Usually one <Button>. */
  action?: ReactNode;
  /** Less padding, for use inside a card or table. */
  compact?: boolean;
  className?: string;
  testId?: string;
}

/** A friendly "nothing here yet" with an optional next step. */
export function EmptyState({ title, description, icon, action, compact, className, testId }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center text-center', compact ? 'px-[16px] py-8' : 'px-6 py-14', className)} data-testid={testId}>
      <div className="mb-[16px] flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-b from-slate-50 to-slate-100 text-slate-400 ring-1 ring-inset ring-slate-200 [&>svg]:h-6 [&>svg]:w-6">
        {icon ?? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5m6 4.125l2.25 2.25m0 0l2.25 2.25M12 13.875l2.25-2.25M12 13.875l-2.25 2.25M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
          </svg>
        )}
      </div>
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm leading-6 text-slate-500">{description}</p>}
      {action && <div className="mt-[20px]">{action}</div>}
    </div>
  );
}
