'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { getPreferences, InboxItemView } from '@/lib/desk/inbox';
import { timeAgo } from './time';

type Preferences = Awaited<ReturnType<typeof getPreferences>>;
type Kind = Preferences['groups'][number]['kinds'][number];

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

interface Page { items: InboxItemView[]; more: boolean; unread: number }

/** Module 61: the person's notifications, and how each kind reaches them. */
export function Notifications() {
  const router = useRouter();
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const [items, setItems] = useState<InboxItemView[] | null>(null);
  const [more, setMore] = useState(false);
  const [unread, setUnread] = useState(0);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [error, setError] = useState('');
  const [prefError, setPrefError] = useState('');
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async (which: 'all' | 'unread', before?: string) => {
    const params = new URLSearchParams();
    if (which === 'unread') params.set('unread', '1');
    if (before) params.set('before', before);
    const page = await api<Page>(`/api/desk/notifications?${params}`);
    setItems((list) => (before && list ? [...list, ...page.items] : page.items));
    setMore(page.more);
    setUnread(page.unread);
  }, []);

  useEffect(() => { setItems(null); load(tab).catch((err) => setError(err.message)); }, [tab, load]);
  useEffect(() => { api<Preferences>('/api/desk/notifications/preferences').then(setPrefs).catch((err) => setPrefError(err.message)); }, []);

  const markRead = async (body: Record<string, unknown>) => {
    const res = await api<{ unread: number }>('/api/desk/notifications/read', { method: 'POST', body: JSON.stringify(body) });
    setUnread(res.unread);
  };

  const openItem = async (item: InboxItemView) => {
    if (!item.read) await markRead({ ids: [item.id] }).catch(() => undefined);
    router.push(item.link);
  };

  const markAll = async () => {
    setError('');
    try {
      await markRead({ all: true });
      setItems((list) => (tab === 'unread' ? [] : list?.map((i) => ({ ...i, read: true })) ?? null));
      setMore(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    }
  };

  const choose = async (kind: Kind, change: Partial<Pick<Kind, 'email' | 'inApp'>>) => {
    setSaving(kind.event);
    setPrefError('');
    try {
      setPrefs(await api<Preferences>('/api/desk/notifications/preferences', {
        method: 'PUT', body: JSON.stringify({ event: kind.event, email: change.email ?? kind.email, inApp: change.inApp ?? kind.inApp }),
      }));
    } catch (err) {
      setPrefError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setSaving(null);
    }
  };

  const tabClass = (t: string) => `px-3 py-1.5 text-sm rounded-lg ${tab === t ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'}`;

  return (
    <div className="space-y-8">
      <section>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Notifications</h1>
            <p className="text-sm text-slate-500">{unread ? `${unread} unread` : 'All caught up.'}</p>
          </div>
          <div className="flex items-center gap-2">
            <button className={tabClass('all')} onClick={() => setTab('all')}>All</button>
            <button className={tabClass('unread')} onClick={() => setTab('unread')}>Unread</button>
            {unread > 0 && <button onClick={markAll} className="ml-2 text-sm text-slate-600 hover:text-slate-900 underline" data-testid="notifications-mark-all">Mark all as read</button>}
          </div>
        </div>
        {error && <p className="text-sm text-red-600 mb-3" role="alert">{error}</p>}
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {!items && !error && <p className="px-4 py-6 text-sm text-slate-500">Loading…</p>}
          {items && items.length === 0 && <p className="px-4 py-10 text-sm text-slate-500 text-center">{tab === 'unread' ? 'Nothing unread.' : 'No notifications yet.'}</p>}
          {items?.map((item) => (
            <div key={item.id} className={`flex items-start gap-3 px-4 py-3 ${item.read ? '' : 'bg-sky-50/60'}`}>
              <span className={`mt-2 w-2 h-2 rounded-full shrink-0 ${item.read ? 'bg-transparent' : 'bg-sky-600'}`} aria-label={item.read ? undefined : 'Unread'} />
              <div className="flex-1 min-w-0">
                <p className={`text-sm ${item.read ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{item.headline}</p>
                <p className="text-sm text-slate-500 mt-0.5">{item.detail}</p>
                <p className="text-xs text-slate-400 mt-1">{item.label} · {timeAgo(item.createdAt)}</p>
              </div>
              <button onClick={() => openItem(item)} className="text-sm font-medium text-slate-700 hover:text-slate-900 underline whitespace-nowrap">{item.linkLabel}</button>
            </div>
          ))}
        </div>
        {more && items && (
          <button
            onClick={() => load(tab, items[items.length - 1]?.id).catch((err) => setError(err.message))}
            className="mt-3 text-sm text-slate-600 hover:text-slate-900 underline"
          >
            Show older
          </button>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold text-slate-900">How you&apos;re told</h2>
        <p className="text-sm text-slate-500 mb-4">Choose email, in-app or both for each kind. Critical deadlines, approvals and security notices are always sent both ways.</p>
        {prefError && <p className="text-sm text-red-600 mb-3" role="alert">{prefError}</p>}
        {!prefs && !prefError && <p className="text-sm text-slate-500">Loading…</p>}
        {prefs && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500 border-b border-slate-100">
                  <th className="px-4 py-2 font-medium">Notification</th>
                  <th className="px-4 py-2 font-medium w-24 text-center">Email</th>
                  <th className="px-4 py-2 font-medium w-24 text-center">In-app</th>
                </tr>
              </thead>
              {prefs.groups.map((g) => (
                <tbody key={g.group}>
                  <tr><td colSpan={3} className="px-4 pt-4 pb-1 text-xs font-semibold text-slate-400 uppercase tracking-wide">{g.group}</td></tr>
                  {g.kinds.map((k) => (
                    <tr key={k.event} className="border-t border-slate-50">
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-slate-800">{k.label}</p>
                        <p className="text-xs text-slate-500">{k.mandatory ?? k.description}</p>
                      </td>
                      {(['email', 'inApp'] as const).map((channel) => (
                        <td key={channel} className="px-4 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={k[channel]}
                            disabled={!!k.mandatory || saving === k.event}
                            onChange={(e) => choose(k, { [channel]: e.target.checked })}
                            aria-label={`${k.label}: ${channel === 'email' ? 'email' : 'in-app'}`}
                            className="w-4 h-4"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
