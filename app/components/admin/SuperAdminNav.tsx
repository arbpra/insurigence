'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Building2, FlaskConical, Home, LineChart, Monitor, ShieldCheck, Users, type LucideIcon } from 'lucide-react';

const SECTIONS: { href: string; label: string; icon: LucideIcon; exact?: boolean }[] = [
  { href: '/super-admin', label: 'Overview', icon: Home, exact: true },
  { href: '/super-admin/agencies', label: 'Agencies', icon: Building2 },
  { href: '/super-admin/users', label: 'Users', icon: Users },
  { href: '/super-admin/activity', label: 'Activity Insights', icon: LineChart },
  { href: '/super-admin/ai-lab', label: 'AI Lab', icon: FlaskConical },
  { href: '/super-admin/coverage-rules', label: 'Coverage Rules', icon: ShieldCheck },
  { href: '/super-admin/desk', label: 'The Desk', icon: Monitor },
];

/** The Super Admin sections, under the top bar; scrolls sideways on phones. */
export function SuperAdminNav() {
  const pathname = usePathname();
  return (
    <div className="sticky top-16 z-40 border-b border-slate-200/60 bg-[#FAFAF5]/85 backdrop-blur supports-[backdrop-filter]:bg-[#FAFAF5]/70" data-testid="super-admin-nav">
      <nav className="max-w-7xl mx-auto px-[16px] sm:px-6 lg:px-8 flex items-center gap-1.5 overflow-x-auto py-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Super Admin">
        {SECTIONS.map(({ href, label, icon: Icon, exact }) => {
          const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              data-testid={`super-admin-nav-${href.split('/').pop()}`}
              className={`inline-flex shrink-0 items-center gap-2 rounded-full px-[16px] py-2 text-sm font-medium whitespace-nowrap transition-[background-color,color,box-shadow] duration-200
                ${active
                  ? 'bg-brand-forest text-white shadow-[0_6px_16px_-6px_rgb(15_91_62/0.55)]'
                  : 'text-slate-600 hover:bg-white hover:text-brand-forest hover:shadow-xs'}`}
            >
              <Icon className={`h-4 w-4 ${active ? 'text-white' : 'text-slate-400'}`} aria-hidden="true" />
              {label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
