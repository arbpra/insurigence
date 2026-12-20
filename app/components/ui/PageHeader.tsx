'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { text } from './styles';

interface Crumb { label: string; href?: string }

interface PageHeaderProps {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** Trail above the title; the last item is the current page. */
  breadcrumbs?: Crumb[];
}

export function PageHeader({ title, subtitle, actions, breadcrumbs }: PageHeaderProps) {
  return (
    <div className="mb-8">
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="mb-[12px]">
          <ol className="flex flex-wrap items-center gap-1.5 text-sm text-slate-500">
            {breadcrumbs.map((c, i) => {
              const last = i === breadcrumbs.length - 1;
              return (
                <li key={`${c.label}-${i}`} className="flex items-center gap-1.5">
                  {c.href && !last
                    ? <Link href={c.href} className="hover:text-slate-900 hover:underline underline-offset-4">{c.label}</Link>
                    : <span aria-current={last ? 'page' : undefined} className={last ? 'text-slate-700 font-medium' : undefined}>{c.label}</span>}
                  {!last && <svg className="h-3.5 w-3.5 text-slate-300" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fillRule="evenodd" d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z" clipRule="evenodd" /></svg>}
                </li>
              );
            })}
          </ol>
        </nav>
      )}
      <div className="flex flex-col gap-[16px] sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className={text.h1} data-testid="page-title">{title}</h1>
          {subtitle && <p className={`${text.subtitle} mt-1.5 max-w-3xl`} data-testid="page-subtitle">{subtitle}</p>}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-[12px] shrink-0" data-testid="page-actions">
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
