'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell } from 'lucide-react';
import type { InboxItemView } from '@/lib/desk/inbox';
import { timeAgo } from './time';

/** How often the count is refreshed while the page is open. */
const POLL_MS = 60_000;
/** Items shown in the drop-down; the page has the rest. */
const PREVIEW = 8;

/**
 * Module 61: the header's bell, with the unread count, and the latest
 * notifications in a drop-down. Opening one marks it read.
 */
export function NotificationBell({ href, tone = 'light' }: { href: string; tone?: 'light' | 'dark' }) {
  const router = useRouter();
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<InboxItemView[] | null>(null);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/desk/notifications/unread');
      if (res.ok) setUnread((await res.json()).unread);
    } catch {
      // The count stays as it was; the next refresh tries again.
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next) return;
    setError('');
    try {
      const res = await fetch('/api/desk/notifications');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load notifications.');
      setItems(data.items.slice(0, PREVIEW));
      setUnread(data.unread);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load notifications.');
    }
  };

  const markRead = async (body: Record<string, unknown>) => {
    const res = await fetch('/api/desk/notifications/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) setUnread((await res.json()).unread);
  };

  const openItem = async (item: InboxItemView) => {
    setOpen(false);
    if (!item.read) {
      setItems((list) => list?.map((i) => (i.id === item.id ? { ...i, read: true } : i)) ?? null);
      await markRead({ ids: [item.id] }).catch(() => undefined);
    }
    router.push(item.link);
  };

  const markAll = async () => {
    setItems((list) => list?.map((i) => ({ ...i, read: true })) ?? null);
    await markRead({ all: true }).catch(() => undefined);
  };

  return (
    <div className="relative" ref={box}>
      <button
        onClick={toggle}
        className={`relative flex h-9 w-9 items-center justify-center rounded-full ${tone === 'dark' ? 'text-white/80 hover:bg-white/10 hover:text-white' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'} ${open ? (tone === 'dark' ? 'bg-white/10 text-white' : 'bg-slate-100 text-slate-800') : ''}`}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        data-testid="desk-bell"
      >
        <Bell className="w-[1.125rem] h-[1.125rem]" />
        {unread > 0 && (
          <span className={`absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center ring-2 ${tone === 'dark' ? 'ring-[#05314c]' : 'ring-white'}`} data-testid="desk-bell-count">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-[min(24rem,calc(100vw-2rem))] bg-white border border-slate-200/80 rounded-xl shadow-pop z-50 overflow-hidden animate-in fade-in-0 zoom-in-95 slide-in-from-top-1 duration-150" role="dialog" aria-label="Notifications">
          <div className="flex items-center justify-between px-[16px] py-[12px] border-b border-slate-100">
            <p className="text-sm font-semibold text-slate-800">Notifications</p>
            {unread > 0 && <button onClick={markAll} className="text-xs text-slate-600 hover:text-slate-900 underline">Mark all as read</button>}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {error && <p className="px-[16px] py-[12px] text-sm text-red-600" role="alert">{error}</p>}
            {!error && !items && (
              <div className="space-y-3 px-[16px] py-[16px]" role="status" aria-label="Loading">
                {[0, 1, 2].map((i) => <div key={i} className="space-y-1.5"><div className="ui-skeleton h-3.5 w-3/4" /><div className="ui-skeleton h-3 w-1/2" /></div>)}
              </div>
            )}
            {items && items.length === 0 && <p className="px-[16px] py-8 text-sm text-slate-500 text-center">You&apos;re all caught up.</p>}
            {items?.map((item) => (
              <button
                key={item.id}
                onClick={() => openItem(item)}
                className={`w-full text-left px-[16px] py-[12px] border-b border-slate-50 hover:bg-slate-50 ${item.read ? '' : 'bg-sky-50/60'}`}
              >
                <div className="flex items-start gap-2">
                  {!item.read && <span className="mt-1.5 w-2 h-2 rounded-full bg-sky-600 shrink-0" aria-label="Unread" />}
                  <div className="min-w-0">
                    <p className={`text-sm ${item.read ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{item.headline}</p>
                    <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">{item.detail}</p>
                    <p className="text-[11px] text-slate-400 mt-1">{timeAgo(item.createdAt)}</p>
                  </div>
                </div>
              </button>
            ))}
          </div>
          <Link href={href} onClick={() => setOpen(false)} className="block border-t border-slate-100 bg-slate-50/60 px-[16px] py-2.5 text-center text-sm font-medium text-slate-700 hover:bg-slate-100">
            See all and choose how you&apos;re told
          </Link>
        </div>
      )}
    </div>
  );
}
