'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Archive, Bell, Building2, CalendarDays, CheckSquare, ChevronRight, ChevronsLeft, ChevronsRight, Gauge, Home, Inbox, Layers, LineChart, ListTodo,
  Menu, MessageSquare, Plus, Receipt, Repeat, Route, ShieldCheck, Upload, UserCog, Users, X,
  type LucideIcon,
} from 'lucide-react';
import {
  AREA_ROOTS, AREA_TITLES, isActivePath, navFor, otherAreaLinks, type DeskArea, type DeskIcon, type NavAccess,
} from '@/lib/desk/navigation';
import { UserMenu } from '@/components/ui/UserMenu';
import { NotificationBell } from './notifications/NotificationBell';

const ICONS: Record<DeskIcon, LucideIcon> = {
  home: Home, inbox: Inbox, plus: Plus, users: Users, upload: Upload, chat: MessageSquare,
  shield: ShieldCheck, queue: ListTodo, check: CheckSquare, building: Building2, layers: Layers,
  chart: LineChart, receipt: Receipt, staff: UserCog, route: Route, calendar: CalendarDays, repeat: Repeat, gauge: Gauge, bell: Bell, archive: Archive,
};

/** Remembered per browser: the desktop sidebar shrunk to icons. */
const COLLAPSED_KEY = 'desk-sidebar-collapsed';

interface DeskShellProps {
  area: DeskArea;
  /** The person's role, scope kind and permissions (Module 48): decides the sidebar. */
  access: NavAccess;
  identity: { name: string; roleLabel: string; initials: string };
  /** Inside another layout that already has a page header (Super Admin). */
  embedded?: boolean;
  children: React.ReactNode;
}

/** Sidebar + header shared by the three Desk areas. */
export function DeskShell({ area, access, identity, embedded = false, children }: DeskShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const items = navFor(area, access);
  const others = otherAreaLinks(area, access);

  useEffect(() => {
    try { setCollapsed(localStorage.getItem(COLLAPSED_KEY) === '1'); } catch { /* private mode */ }
  }, []);
  // The phone drawer closes on navigation and with Esc.
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      try { localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1'); } catch { /* private mode */ }
      return !c;
    });
  };

  const logout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.push('/login');
    }
  };

  // Labels hide only on wide screens; the phone drawer always shows them.
  const narrow = collapsed ? 'lg:sr-only' : '';

  return (
    <div className={`app-ui flex ${embedded ? 'min-h-[calc(100vh-4rem)]' : 'min-h-screen'}`} style={{ backgroundColor: 'var(--brand-background, #f8fafc)' }}>
      {open && <div className="fixed inset-0 z-40 bg-slate-900/30 backdrop-blur-[2px] lg:hidden animate-in fade-in-0 duration-200" onClick={() => setOpen(false)} aria-hidden="true" />}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-72 bg-white border-r border-slate-200/80 shadow-pop lg:shadow-none
          transform transition-[transform,width] duration-300 ease-out-soft
          lg:translate-x-0 lg:static lg:z-auto ${collapsed ? 'lg:w-[4.5rem]' : 'lg:w-64'} ${open ? 'translate-x-0' : '-translate-x-full'}`}
        data-testid="desk-sidebar"
      >
        <div className={`flex h-full flex-col ${embedded ? '' : 'lg:sticky lg:top-0 lg:h-screen'}`}>
          <div className={`flex h-16 items-center justify-between gap-2 border-b border-slate-100 ${collapsed ? 'px-[16px] lg:justify-center lg:px-0' : 'px-[20px]'}`}>
            <div className="flex min-w-0 items-center gap-[12px]">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white shadow-xs shadow-brand-navy/30" aria-hidden="true">
                <Inbox className="h-[1.125rem] w-[1.125rem]" />
              </span>
              <div className={`min-w-0 leading-tight ${narrow}`}>
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400">Insurigence</p>
                <p className="truncate text-[0.9375rem] font-semibold tracking-tight text-brand-navy" data-testid="desk-area-title">
                  {AREA_TITLES[area]}
                </p>
              </div>
            </div>
            <button className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu">
              <X className="h-5 w-5" />
            </button>
          </div>

          <nav className="flex-1 space-y-0.5 overflow-y-auto px-[12px] py-[16px]" aria-label={AREA_TITLES[area]}>
            <p className={`px-[12px] pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400 ${narrow}`} aria-hidden="true">Menu</p>
            {items.map((item) => {
              const Icon = ICONS[item.icon];
              const active = isActivePath(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  aria-current={active ? 'page' : undefined}
                  title={collapsed ? item.label : undefined}
                  data-testid={`desk-nav-${item.href.split('/').filter(Boolean).join('-')}`}
                  className={`group relative flex items-center gap-[12px] rounded-lg px-[12px] py-2 text-sm font-medium
                    ${collapsed ? 'lg:justify-center lg:px-0' : ''}
                    ${active ? 'bg-brand-navy text-white shadow-xs shadow-brand-navy/25' : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'}`}
                >
                  <Icon className={`h-[1.125rem] w-[1.125rem] shrink-0 ${active ? 'text-brand-mint' : 'text-slate-400 group-hover:text-slate-600'}`} aria-hidden="true" />
                  <span className={`truncate ${narrow}`}>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {others.length > 0 && (
            <div className="space-y-0.5 border-t border-slate-100 px-[12px] py-[12px]">
              <p className={`px-[12px] pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400 ${narrow}`} aria-hidden="true">Switch to</p>
              {others.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  title={collapsed ? link.label : undefined}
                  className={`flex items-center justify-between gap-2 rounded-lg px-[12px] py-2 text-sm text-slate-500 hover:bg-slate-100/80 hover:text-slate-800 ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}
                >
                  <span className={`truncate ${narrow}`}>{link.label}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                </Link>
              ))}
            </div>
          )}

          <div className="hidden border-t border-slate-100 p-[12px] lg:block">
            <button
              type="button"
              onClick={toggleCollapsed}
              className={`flex w-full items-center gap-2 rounded-lg px-[12px] py-2 text-sm text-slate-500 hover:bg-slate-100/80 hover:text-slate-800 ${collapsed ? 'justify-center px-0' : ''}`}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-pressed={collapsed}
              data-testid="desk-sidebar-collapse"
            >
              {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" /><span>Collapse</span></>}
            </button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className={`sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200/80 bg-white/85 px-[16px] backdrop-blur supports-[backdrop-filter]:bg-white/75 lg:px-8 ${embedded ? 'lg:hidden' : ''}`}>
          <button className="-ml-2 rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open} data-testid="desk-menu-button">
            <Menu className="h-5 w-5" />
          </button>
          <div className="hidden lg:block" />
          {!embedded && (
            <div className="flex items-center gap-2">
              {area !== 'ADMIN' && <NotificationBell href={`${AREA_ROOTS[area]}/notifications`} />}
              <span className="mx-1 hidden h-6 w-px bg-slate-200 sm:block" aria-hidden="true" />
              <UserMenu
                name={identity.name}
                roleLabel={identity.roleLabel}
                initials={identity.initials}
                onSignOut={logout}
                showName
                nameTestId="desk-user-name"
                roleTestId="desk-user-role"
                triggerTestId="desk-account"
                signOutTestId="desk-logout"
              />
            </div>
          )}
        </header>
        <main className="flex-1 overflow-auto px-[16px] py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
