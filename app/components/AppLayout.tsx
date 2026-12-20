'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { Role } from '@/lib/roles';

interface NavItem {
  name: string;
  href: string;
  icon: React.ReactNode;
  testId: string;
  /** Only shown to agency admins (and super admins). */
  adminOnly?: boolean;
}

const navigation: NavItem[] = [
  {
    name: 'Dashboard',
    href: '/dashboard',
    testId: 'nav-dashboard',
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
      </svg>
    ),
  },
  {
    name: 'Leads',
    href: '/leads',
    testId: 'nav-leads',
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
      </svg>
    ),
  },
  {
    name: 'Intake Forms',
    href: '/intake/commercial-gl',
    testId: 'nav-intake',
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
      </svg>
    ),
  },
  {
    name: 'Proposals',
    href: '/proposals',
    testId: 'nav-proposals',
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" />
      </svg>
    ),
  },
  {
    name: 'Team',
    href: '/team',
    testId: 'nav-team',
    adminOnly: true,
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
      </svg>
    ),
  },
  {
    name: 'Settings',
    href: '/settings',
    testId: 'nav-settings',
    icon: (
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
  },
];

interface AppLayoutProps {
  children: React.ReactNode;
  userRole?: Role;
}

export function AppLayout({ children, userRole: propUserRole }: AppLayoutProps) {
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [userRole, setUserRole] = useState<Role | undefined>(propUserRole);
  const [deskEnabled, setDeskEnabled] = useState(false);

  useEffect(() => {
    fetch('/api/auth/session')
      .then(res => res.json())
      .then(data => {
        if (data.user) {
          if (!propUserRole) setUserRole(data.user.role);
          setDeskEnabled(!!data.user.deskEnabled);
        }
      })
      .catch(() => {});
  }, [propUserRole]);

  const isActive = (href: string) => {
    if (href === '/dashboard') return pathname === '/dashboard' || pathname === '/';
    if (href === '/leads') return pathname.startsWith('/leads');
    if (href === '/intake/commercial-gl') return pathname.startsWith('/intake');
    if (href === '/proposals') return pathname.startsWith('/proposal');
    return pathname === href || pathname.startsWith(href);
  };

  const visible = navigation.filter((item) => !item.adminOnly || userRole === 'ADMIN' || userRole === 'SUPER_ADMIN');
  const current = visible.find((item) => isActive(item.href));
  const itemClass = (active: boolean) =>
    `group flex items-center gap-[12px] rounded-lg px-[12px] py-2 text-sm font-medium ${active
      ? 'bg-brand-navy text-white shadow-xs shadow-brand-navy/25'
      : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'}`;
  const iconClass = (active: boolean) => `[&_svg]:h-[1.125rem] [&_svg]:w-[1.125rem] ${active ? 'text-brand-mint' : 'text-slate-400 group-hover:text-slate-600'}`;

  return (
    <div className="app-ui min-h-[calc(100vh-4rem)] flex" style={{ backgroundColor: 'var(--brand-background)' }}>
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/30 backdrop-blur-[2px] lg:hidden animate-in fade-in-0 duration-200"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`
          fixed inset-y-0 left-0 z-50 w-72 bg-white border-r border-slate-200/80 shadow-pop lg:shadow-none
          transform transition-transform duration-300 ease-out-soft
          lg:w-60 lg:translate-x-0 lg:static lg:z-auto
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
        `}
        data-testid="app-sidebar"
      >
        <div className="flex h-full flex-col lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)]">
          <div className="flex items-center justify-between border-b border-slate-100 px-[20px] py-[16px] lg:hidden">
            <Link href="/dashboard" className="flex items-center gap-[12px]" data-testid="logo-link">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-navy text-white" aria-hidden="true">
                <svg className="h-[1.125rem] w-[1.125rem]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                </svg>
              </span>
              <span className="leading-tight">
                <span className="block text-[0.9375rem] font-semibold tracking-tight text-brand-navy">Insurigence</span>
                <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400">Placement Intelligence</span>
              </span>
            </Link>
            <button type="button" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" onClick={() => setSidebarOpen(false)} aria-label="Close menu">
              <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" /></svg>
            </button>
          </div>

          <nav className="flex-1 space-y-0.5 overflow-y-auto px-[12px] py-[20px]" aria-label="Placement">
            <p className="px-[12px] pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400" aria-hidden="true">Placement</p>
            {visible.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.name}
                  href={item.href}
                  data-testid={item.testId}
                  onClick={() => setSidebarOpen(false)}
                  aria-current={active ? 'page' : undefined}
                  className={itemClass(active)}
                >
                  <span className={iconClass(active)} aria-hidden="true">{item.icon}</span>
                  {item.name}
                </Link>
              );
            })}
          </nav>

          {(deskEnabled || userRole === 'SUPER_ADMIN') && (
            <div className="space-y-0.5 border-t border-slate-100 px-[12px] py-[12px]">
              <p className="px-[12px] pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400" aria-hidden="true">Switch to</p>
              {deskEnabled && (
                <Link href="/desk" data-testid="nav-desk" className={itemClass(false)}>
                  <span className={iconClass(false)} aria-hidden="true">
                    <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
                    </svg>
                  </span>
                  The Desk
                </Link>
              )}
              {userRole === 'SUPER_ADMIN' && (
                <Link href="/super-admin" data-testid="nav-super-admin" className={itemClass(false)}>
                  <span className={iconClass(false)} aria-hidden="true">
                    <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                    </svg>
                  </span>
                  Super Admin
                </Link>
              )}
            </div>
          )}
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <div className="flex items-center gap-[12px] border-b border-slate-200/80 bg-white/80 px-[16px] py-2.5 backdrop-blur lg:hidden">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="-ml-1 flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
            aria-label="Open the placement menu"
            aria-expanded={sidebarOpen}
            data-testid="mobile-menu-button"
          >
            <svg className="h-5 w-5 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
            {current?.name ?? 'Menu'}
          </button>
        </div>

        <main className="flex-1 px-[16px] py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="max-w-7xl mx-auto">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
