'use client';

import * as Menu from '@radix-ui/react-dropdown-menu';
import Link from 'next/link';
import { ChevronDown, LogOut } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from './cn';

interface UserMenuProps {
  name: string;
  email?: string;
  roleLabel?: string;
  initials: string;
  onSignOut: () => void;
  /** Extra links above Sign out. */
  links?: { label: string; href: string; icon?: ReactNode }[];
  /** "dark" on the navy top bar, "light" on a white header. */
  tone?: 'dark' | 'light';
  /** Overrides the avatar's colours. */
  avatarClassName?: string;
  /** Show the name and role beside the avatar on wide screens. */
  showName?: boolean;
  triggerTestId?: string;
  signOutTestId?: string;
  nameTestId?: string;
  roleTestId?: string;
}

/** The avatar button and its drop-down: who you are, a few links, Sign out. */
export function UserMenu({
  name, email, roleLabel, initials, onSignOut, links = [], tone = 'light', showName = false,
  triggerTestId, signOutTestId, nameTestId, roleTestId, avatarClassName,
}: UserMenuProps) {
  const dark = tone === 'dark';
  return (
    <Menu.Root>
      <Menu.Trigger
        className={cn(
          'group flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2 outline-none',
          'focus-visible:ring-2 focus-visible:ring-offset-2',
          dark ? 'hover:bg-white/10 focus-visible:ring-white/60 focus-visible:ring-offset-[#05314c]' : 'hover:bg-slate-100 focus-visible:ring-brand-navy/50',
        )}
        aria-label={`Account menu for ${name}`}
        data-testid={triggerTestId}
      >
        <span
          className={cn(
            'flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold tracking-wide',
            dark ? 'bg-brand-mint text-brand-navy' : 'bg-brand-navy text-white',
            avatarClassName,
          )}
          aria-hidden="true"
        >
          {initials}
        </span>
        {showName && (
          <span className="hidden md:block text-left leading-tight">
            <span className={cn('block text-sm font-medium', dark ? 'text-white' : 'text-slate-800')} data-testid={nameTestId}>{name}</span>
            {roleLabel && <span className={cn('block text-xs', dark ? 'text-white/60' : 'text-slate-500')} data-testid={roleTestId}>{roleLabel}</span>}
          </span>
        )}
        <ChevronDown className={cn('h-4 w-4 transition-transform duration-200 group-data-[state=open]:rotate-180', dark ? 'text-white/70' : 'text-slate-400')} aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          align="end"
          sideOffset={8}
          className={cn(
            'app-ui z-[60] w-64 overflow-hidden rounded-xl border border-slate-200/80 bg-white p-1.5 shadow-pop',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-1',
            'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
          )}
        >
          <div className="px-[12px] pb-2.5 pt-2">
            <p className="truncate text-sm font-semibold text-slate-900">{name}</p>
            {email && email !== name && <p className="truncate text-xs text-slate-500">{email}</p>}
            {roleLabel && <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"><span className="h-1.5 w-1.5 rounded-full bg-brand-mint" />{roleLabel}</span>}
          </div>
          <Menu.Separator className="my-1 h-px bg-slate-100" />
          {links.map((l) => (
            <Menu.Item key={l.href} asChild>
              <Link href={l.href} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-[12px] py-2 text-sm text-slate-700 outline-none data-[highlighted]:bg-slate-100 data-[highlighted]:text-slate-900 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:text-slate-400">
                {l.icon}{l.label}
              </Link>
            </Menu.Item>
          ))}
          {links.length > 0 && <Menu.Separator className="my-1 h-px bg-slate-100" />}
          <Menu.Item
            onSelect={onSignOut}
            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-[12px] py-2 text-sm text-red-700 outline-none data-[highlighted]:bg-red-50"
            data-testid={signOutTestId}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign out
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
