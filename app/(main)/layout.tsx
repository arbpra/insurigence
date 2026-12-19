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

  return (
    <div className="app-ui min-h-screen flex flex-col bg-brand-canvas">
      <header className="sticky top-0 z-50 border-b border-white/10 shadow-[0_1px_0_0_rgb(255_255_255/0.04),0_8px_24px_-12px_rgb(2_20_33/0.5)]" style={{ backgroundColor: '#05314c' }}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between gap-4">
            <div className="flex items-center gap-8 min-w-0">
              <Logo size="md" />
              <nav className="hidden md:flex items-center gap-1" aria-label="Main">
                {links.map(({ href, label, testId, icon: Icon, active }) => (
                  <Link
                    key={href}
                    href={href}
                    data-testid={testId}
                    aria-current={active ? 'page' : undefined}
                    className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ${active ? 'bg-white/[0.12] text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]' : 'text-white/70 hover:bg-white/[0.06] hover:text-white'}`}
                  >
                    <Icon className={`h-4 w-4 ${active ? 'text-brand-mint' : 'text-white/50'}`} aria-hidden="true" />
                    {label}
                  </Link>
                ))}
              </nav>
            </div>

            <div className="flex items-center gap-1.5">
              {user.deskEnabled && <NotificationBell href="/desk/notifications" tone="dark" />}
              <UserMenu
                tone="dark"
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
                className="md:hidden ml-1 flex h-9 w-9 items-center justify-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white"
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
          <nav id="main-mobile-nav" className="md:hidden border-t border-white/10 px-4 pb-4 pt-2 animate-in fade-in-0 slide-in-from-top-2 duration-200" aria-label="Main">
            {links.map(({ href, label, icon: Icon, active }) => (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-3 rounded-lg px-3 py-3 text-[0.9375rem] font-medium ${active ? 'bg-white/[0.12] text-white' : 'text-white/80 hover:bg-white/[0.06] hover:text-white'}`}
              >
                <Icon className={`h-5 w-5 ${active ? 'text-brand-mint' : 'text-white/50'}`} aria-hidden="true" />
                {label}
              </Link>
            ))}
          </nav>
        )}
      </header>

      <main className="flex-1">
        {children}
      </main>
      <footer className="border-t border-slate-200/80 bg-white/60 py-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-slate-500">&copy; 2026 Insurigence. All rights reserved.</p>
            <div className="flex items-center gap-5">
              <a href="#" className="text-sm text-slate-500 hover:text-slate-900">Privacy</a>
              <a href="#" className="text-sm text-slate-500 hover:text-slate-900">Terms</a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
