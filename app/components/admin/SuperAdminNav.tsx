'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, Building2, FlaskConical, Inbox, LayoutGrid, ShieldCheck, Users, type LucideIcon } from 'lucide-react';

const SECTIONS: { href: string; label: string; icon: LucideIcon; exact?: boolean }[] = [
  { href: '/super-admin', label: 'Overview', icon: LayoutGrid, exact: true },
  { href: '/super-admin/agencies', label: 'Agencies', icon: Building2 },
  { href: '/super-admin/users', label: 'Users', icon: Users },
  { href: '/super-admin/activity', label: 'Activity Insights', icon: Activity },
  { href: '/super-admin/ai-lab', label: 'AI Lab', icon: FlaskConical },
  { href: '/super-admin/coverage-rules', label: 'Coverage Rules', icon: ShieldCheck },
  { href: '/super-admin/desk', label: 'The Desk', icon: Inbox },
];

/** The Super Admin sections, under the top bar; scrolls sideways on phones. */
export function SuperAdminNav() {
  const pathname = usePathname();
  return (
    <div className="sticky top-16 z-40 border-b border-slate-200/80 bg-white/85 backdrop-blur supports-[backdrop-filter]:bg-white/75" data-testid="super-admin-nav">
      <nav className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Super Admin">
        {SECTIONS.map(({ href, label, icon: Icon, exact }) => {
          const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              data-testid={`super-admin-nav-${href.split('/').pop()}`}
              className={`relative inline-flex shrink-0 items-center gap-2 px-3 py-3.5 text-sm font-medium whitespace-nowrap
                ${active ? 'text-brand-navy' : 'text-slate-500 hover:text-slate-900'}
                after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors
                ${active ? 'after:bg-brand-navy' : 'after:bg-transparent hover:after:bg-slate-200'}`}
            >
              <Icon className={`h-4 w-4 ${active ? 'text-brand-navy' : 'text-slate-400'}`} aria-hidden="true" />
              {label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
