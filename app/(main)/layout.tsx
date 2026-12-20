'use client';

import { useState, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import Logo from '@/app/components/Logo';
import { LayoutDashboard, FilePlus2, Inbox, Menu, Shield, X } from 'lucide-react';
import { UserMenu } from '@/components/ui/UserMenu';
import { NotificationBell } from '@/components/desk/notifications/NotificationBell';
import type { Role } from '@/lib/roles';
import { landingPath, mainAppAllowed } from '@/lib/desk/navigation';

interface AuthUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  role: Role;
  agencyId: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  deskEnabled?: boolean;
}

export default function MainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);

  // The phone menu closes on navigation and with Esc.
  useEffect(() => { setMenuOpen(false); }, [pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [menuOpen]);

  useEffect(() => {
    async function checkAuth() {
      try {
        const res = await fetch('/api/auth/session');
        const data = await res.json();
        
        if (data.user) {
          if (data.user.mustChangePassword) {
            router.push('/change-password');
            return;
          }
          // Desk staff have no use for the agency app; send them to their area.
          if (!mainAppAllowed(data.user.role, pathname)) {
            router.replace(landingPath(data.user.role));
            return;
          }
          setUser(data.user);
        } else {
          router.push('/login');
        }
      } catch (error) {
        console.error('Auth check failed:', error);
        router.push('/login');
      } finally {
        setLoading(false);
      }
    }
    
    checkAuth();
  }, [router, pathname]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      router.push('/login');
    } catch (error) {
      console.error('Logout failed:', error);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-brand-canvas" role="status" aria-label="Loading">
        <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-slate-200 border-t-brand-navy" />
      </div>
    );
  }

  if (!user) {
    return null;
  }

  const displayName = user.firstName && user.lastName 
    ? `${user.firstName} ${user.lastName}` 
    : user.email;

  const firstName = user?.firstName || 'Admin';
  const lastName = user?.lastName || '';
  const initials = `${firstName[0] || ''}${lastName[0] || ''}`.toUpperCase();
  const roleLabel = user.role === 'SUPER_ADMIN' ? 'Super Admin' : user.role === 'ADMIN' ? 'Agency admin' : user.role === 'CSR' ? 'CSR' : 'Agent';

  const links = [
    ...(mainAppAllowed(user.role, '/dashboard') ? [
      { href: '/dashboard', label: 'Dashboard', testId: 'link-dashboard', icon: LayoutDashboard, active: pathname.startsWith('/dashboard') || pathname.startsWith('/leads') || pathname.startsWith('/proposals') },
      { href: '/intake/commercial-gl', label: 'New Intake', testId: 'link-new-intake', icon: FilePlus2, active: pathname.startsWith('/intake') },
    ] : []),
    ...(user.deskEnabled ? [{ href: '/desk', label: 'The Desk', testId: 'link-desk', icon: Inbox, active: false }] : []),
    ...(user.role === 'SUPER_ADMIN' ? [{ href: '/super-admin', label: 'Super Admin', testId: 'link-super-admin', icon: Shield, active: pathname.startsWith('/super-admin') }] : []),
  ];

  // Super Admin uses a light, green-and-gold frame; the agency app keeps the navy bar.
  const light = pathname.startsWith('/super-admin');
  const linkClass = (active: boolean) => light
    ? `inline-flex items-center gap-2 rounded-full px-[16px] py-2 text-sm font-medium transition-[background-color,box-shadow,color] ${active ? 'bg-brand-forest text-white shadow-[0_6px_16px_-6px_rgb(15_91_62/0.55)] hover:bg-brand-forest-hover' : 'bg-white text-slate-700 ring-1 ring-slate-200/80 shadow-xs hover:bg-emerald-50 hover:text-brand-forest hover:ring-emerald-200'}`
    : `inline-flex items-center gap-2 rounded-lg px-[12px] py-2 text-sm font-medium ${active ? 'bg-white/[0.12] text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]' : 'text-white/70 hover:bg-white/[0.06] hover:text-white'}`;
  const iconClass = (active: boolean) => light
    ? `h-4 w-4 ${active ? 'text-white' : 'text-brand-forest/70'}`
    : `h-4 w-4 ${active ? 'text-brand-mint' : 'text-white/50'}`;

  return (
    <div className={`app-ui min-h-screen flex flex-col ${light ? 'bg-[#FAFAF5]' : 'bg-brand-canvas'}`}>
      <header
        className={light
          ? 'sticky top-0 z-50 border-b border-slate-200/70 bg-white/90 backdrop-blur supports-[backdrop-filter]:bg-white/80 shadow-[0_8px_24px_-16px_rgb(15_40_30/0.18)]'
          : 'sticky top-0 z-50 border-b border-white/10 shadow-[0_1px_0_0_rgb(255_255_255/0.04),0_8px_24px_-12px_rgb(2_20_33/0.5)]'}
        style={light ? undefined : { backgroundColor: '#05314c' }}
      >
        <div className="max-w-7xl mx-auto px-[16px] sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between gap-[16px]">
            <div className="flex items-center gap-8 min-w-0">
              <Logo size="md" />
              <nav className="hidden md:flex items-center gap-1" aria-label="Main">
                {links.map(({ href, label, testId, icon: Icon, active }) => (
                  <Link
                    key={href}
                    href={href}
                    data-testid={testId}
                    aria-current={active ? 'page' : undefined}
                    className={linkClass(active)}
                  >
                    <Icon className={iconClass(active)} aria-hidden="true" />
                    {label}
                  </Link>
                ))}
              </nav>
            </div>

            <div className={`flex items-center ${light ? 'gap-[12px]' : 'gap-1.5'}`}>
              {user.deskEnabled && (
                <span className={light ? 'rounded-full bg-white shadow-card ring-1 ring-slate-200/80' : ''}>
                  <NotificationBell href="/desk/notifications" tone={light ? 'light' : 'dark'} />
                </span>
              )}
              <UserMenu
                tone={light ? 'light' : 'dark'}
                avatarClassName={light ? 'h-9 w-9 bg-brand-forest text-white text-sm shadow-[0_4px_12px_-4px_rgb(15_91_62/0.6)]' : undefined}
                name={displayName}
                email={user.email}
                roleLabel={roleLabel}
                initials={initials || 'SA'}
                onSignOut={handleLogout}
                links={mainAppAllowed(user.role, '/settings') ? [{ label: 'Settings', href: '/settings' }] : []}
                triggerTestId="button-account"
                signOutTestId="button-logout"
              />
              <button
                type="button"
                className={`md:hidden ml-1 flex h-9 w-9 items-center justify-center rounded-lg ${light ? 'text-slate-600 hover:bg-slate-100 hover:text-slate-900' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}
                onClick={() => setMenuOpen((o) => !o)}
                aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                aria-expanded={menuOpen}
                aria-controls="main-mobile-nav"
                data-testid="button-main-menu"
              >
                {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </div>
        </div>

        {menuOpen && (
          <nav id="main-mobile-nav" className={`md:hidden border-t ${light ? 'border-slate-200/70' : 'border-white/10'} px-[16px] pb-[16px] pt-2 animate-in fade-in-0 slide-in-from-top-2 duration-200`} aria-label="Main">
            {links.map(({ href, label, icon: Icon, active }) => (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-[12px] rounded-lg px-[12px] py-[12px] text-[0.9375rem] font-medium ${light
                  ? (active ? 'bg-brand-forest text-white' : 'text-slate-700 hover:bg-emerald-50')
                  : (active ? 'bg-white/[0.12] text-white' : 'text-white/80 hover:bg-white/[0.06] hover:text-white')}`}
              >
                <Icon className={`h-5 w-5 ${light ? (active ? 'text-white' : 'text-brand-forest/70') : (active ? 'text-brand-mint' : 'text-white/50')}`} aria-hidden="true" />
                {label}
              </Link>
            ))}
          </nav>
        )}
      </header>

      <main className="flex-1">
        {children}
      </main>
      <footer className={light ? 'relative py-6' : 'border-t border-slate-200/80 bg-white/60 py-6'}>
        <div className="max-w-7xl mx-auto px-[16px] sm:px-6 lg:px-8">
          <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-slate-500">&copy; 2026 Insurigence. All rights reserved.</p>
            <div className="flex items-center gap-[20px]">
              <a href="#" className="text-sm text-slate-500 hover:text-slate-900">Privacy</a>
              <a href="#" className="text-sm text-slate-500 hover:text-slate-900">Terms</a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
