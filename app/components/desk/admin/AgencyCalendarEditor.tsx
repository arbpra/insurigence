'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { getAgencyCalendar } from '@/lib/desk/agency-calendar-admin';

type Setup = Awaited<ReturnType<typeof getAgencyCalendar>>;

const INPUT = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white disabled:bg-slate-50 disabled:text-slate-500';
const LABEL = 'block text-sm font-medium text-slate-700 mb-1';
const ACTION = 'text-xs font-medium text-slate-600 hover:text-slate-900 underline disabled:opacity-50';
const PRIMARY = { backgroundColor: 'var(--brand-primary, #05314c)' };
const CARD = 'bg-white border border-slate-200 rounded-xl p-5 mb-5';
const DAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];

const toTime = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const toMinute = (time: string) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

/** Module 64: one agency's business calendar: its own hours or the Desk's, the Desk holidays or not, and its own days off. */
export function AgencyCalendarEditor({ agencyId }: { agencyId: string }) {
  const base = `/api/desk/admin/calendar/agencies/${encodeURIComponent(agencyId)}`;
  const [setup, setSetup] = useState<Setup | null>(null);
  const [form, setForm] = useState({ own: false, timeZone: '', workDays: [] as number[], start: '09:00', end: '17:00', useDeskHolidays: true });
  const [holiday, setHoliday] = useState({ date: '', name: '' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = useCallback((s: Setup) => {
    setSetup(s);
    setForm({ own: s.own, timeZone: s.timeZone, workDays: s.workDays, start: toTime(s.dayStartMinute), end: toTime(s.dayEndMinute), useDeskHolidays: s.useDeskHolidays });
  }, []);

  const reload = useCallback(async () => apply(await api<Setup>(base)), [apply, base]);
  useEffect(() => { reload().catch((err) => setError(err.message)); }, [reload]);

  const zones = useMemo(() => {
    const list = Intl.supportedValuesOf('timeZone');
    return form.timeZone && !list.includes(form.timeZone) ? [form.timeZone, ...list] : list;
  }, [form.timeZone]);

  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const message = await action();
      if (message) setNotice(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const back = <Link href="/super-admin/desk/calendar" className="text-sm text-slate-600 hover:text-slate-900 underline" data-testid="agency-calendar-back">Business calendar</Link>;
  if (!setup) {
    return (
      <div>
        <p className="mb-3">{back}</p>
        {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : <p className="text-sm text-slate-500">Loading…</p>}
      </div>
    );
  }

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      const r = await api<{ changed: boolean; setup: Setup }>(base, {
        method: 'PUT',
        body: JSON.stringify({
          version: setup.version, own: form.own, useDeskHolidays: form.useDeskHolidays,
          ...(form.own ? { timeZone: form.timeZone, workDays: form.workDays, dayStartMinute: toMinute(form.start), dayEndMinute: toMinute(form.end) } : {}),
        }),
      });
      apply(r.setup);
      return r.changed ? 'Saved. New due dates for this agency use this calendar; open requests keep the dates they have.' : 'No changes to save.';
    });
  };

  const years = [...new Set(setup.holidays.map((h) => h.date.slice(0, 4)))];

  return (
    <div data-testid="agency-calendar">
      <p className="mb-3">{back}</p>
      <h1 className="text-2xl font-bold tracking-tight mb-1" style={{ color: 'var(--brand-primary, #05314c)' }} data-testid="page-title">{setup.agency.name}: business calendar</h1>
      <p className="text-sm text-slate-500 mb-5">
        The hours and days off this agency&apos;s requests run on: their targets, alerts, follow-ups and turnaround. Billing months stay on the Desk&apos;s time zone.
        {!setup.agency.deskEnabled && ' The Desk is switched off for this agency.'}
      </p>

      {error && <p className="text-sm text-red-600 mb-4" role="alert" data-testid="agency-calendar-error">{error}</p>}
      {notice && <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 mb-4" role="status" data-testid="agency-calendar-notice">{notice}</p>}

      <form onSubmit={save} className={CARD} data-testid="agency-calendar-form">
        <h2 className="text-base font-semibold text-slate-800 mb-3">Business hours</h2>
        <fieldset className="mb-4 space-y-2">
          <legend className="sr-only">Which hours</legend>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="radio" name="own" className="mt-0.5" checked={!form.own} onChange={() => setForm({ ...form, own: false })} data-testid="agency-calendar-desk-hours" />
            <span>The Desk&apos;s hours <span className="text-slate-500">({setup.desk.hours})</span></span>
          </label>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="radio" name="own" className="mt-0.5" checked={form.own} onChange={() => setForm({ ...form, own: true })} data-testid="agency-calendar-own-hours" />
            <span>The agency&apos;s own hours</span>
          </label>
        </fieldset>

        <div className="grid sm:grid-cols-3 gap-4 mb-4">
          <div>
            <label className={LABEL} htmlFor="agCalZone">Time zone</label>
            <select id="agCalZone" disabled={!form.own} className={INPUT} value={form.timeZone} onChange={(e) => setForm({ ...form, timeZone: e.target.value })} data-testid="agency-calendar-zone">
              {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
            </select>
          </div>
          <div>
            <label className={LABEL} htmlFor="agCalStart">Opens</label>
            <input id="agCalStart" type="time" required disabled={!form.own} className={INPUT} value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} data-testid="agency-calendar-start" />
          </div>
          <div>
            <label className={LABEL} htmlFor="agCalEnd">Closes</label>
            <input id="agCalEnd" type="time" required disabled={!form.own} className={INPUT} value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} data-testid="agency-calendar-end" />
          </div>
        </div>
        <fieldset className="mb-4" disabled={!form.own}>
          <legend className={LABEL}>Working days</legend>
          <div className="flex flex-wrap gap-3">
            {DAYS.map(([d, label]) => (
              <label key={d} className="flex items-center gap-1.5 text-sm text-slate-700">
                <input
                  type="checkbox" checked={form.workDays.includes(d)} data-testid={`agency-calendar-day-${d}`}
                  onChange={(e) => setForm({ ...form, workDays: e.target.checked ? [...form.workDays, d] : form.workDays.filter((x) => x !== d) })}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="flex items-start gap-2 text-sm text-slate-700 mb-4">
          <input type="checkbox" className="mt-0.5" checked={form.useDeskHolidays} onChange={(e) => setForm({ ...form, useDeskHolidays: e.target.checked })} data-testid="agency-calendar-desk-holidays" />
          <span>
            The Desk holidays apply ({setup.desk.holidays} {setup.desk.holidays === 1 ? 'day' : 'days'} on the Desk list)
            <span className="block text-xs text-slate-500">Untick for an agency that works on those days, such as one outside the US. Its own days off below always apply.</span>
          </span>
        </label>

        <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-lg text-sm font-medium text-white disabled:opacity-60" style={PRIMARY} data-testid="agency-calendar-save">Save calendar</button>

        <div className="mt-5 border-t border-slate-100 pt-4 text-sm text-slate-600" data-testid="agency-calendar-examples">
          <p className="font-medium text-slate-700 mb-1">With the saved calendar ({setup.hours}), a request made now ({setup.examples.now}):</p>
          <p>Clock starts: {setup.examples.clockStarts}</p>
          <p>A 4-hour target is due: {setup.examples.fourHours}</p>
          <p>A 1-day target is due: {setup.examples.oneDay}</p>
        </div>
      </form>

      <section className={CARD}>
        <h2 className="text-base font-semibold text-slate-800 mb-1">The agency&apos;s own days off</h2>
        <p className="text-xs text-slate-500 mb-4">These days never count toward this agency&apos;s targets, whether or not the Desk holidays apply.</p>
        {setup.holidaysRunningOut && (
          <p className="text-sm text-amber-700 mb-4" role="status" data-testid="agency-calendar-runout">
            {setup.lastHoliday ? `The list ends on ${setup.lastHoliday}.` : 'There are no days off.'} The Desk holidays don&apos;t apply to this agency, so add its days off for the coming year, or they will count as worked.
          </p>
        )}

        <form
          className="grid sm:grid-cols-[10rem_1fr_auto] gap-2 mb-4" data-testid="agency-holiday-form"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await api(`${base}/holidays`, { method: 'POST', body: JSON.stringify(holiday) });
              setHoliday({ date: '', name: '' });
              await reload();
            });
          }}
        >
          <input aria-label="Date" type="date" required className={INPUT} value={holiday.date} onChange={(e) => setHoliday({ ...holiday, date: e.target.value })} data-testid="agency-holiday-date" />
          <input aria-label="Name" required maxLength={100} placeholder="Name, e.g. Office closed" className={INPUT} value={holiday.name} onChange={(e) => setHoliday({ ...holiday, name: e.target.value })} data-testid="agency-holiday-name" />
          <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-60" style={PRIMARY} data-testid="agency-holiday-add">Add</button>
        </form>

        {!setup.holidays.length && <p className="text-sm text-slate-500" data-testid="agency-holiday-none">No days off of its own.</p>}
        {years.map((year) => (
          <div key={year} className="mb-4">
            <h3 className="text-sm font-semibold text-slate-700 mb-1">{year}</h3>
            <ul className="divide-y divide-slate-100">
              {setup.holidays.filter((h) => h.date.startsWith(year)).map((h) => (
                <li key={h.id} className="py-1.5 flex items-center justify-between gap-3 text-sm" data-testid="agency-holiday">
                  <span className="text-slate-700"><span className="font-mono text-xs text-slate-500 mr-2">{h.date}</span>{h.name}</span>
                  <button
                    className={ACTION} disabled={busy}
                    onClick={() => {
                      if (!window.confirm(`Remove ${h.name} (${h.date})? That day will count as a working day for this agency's new due dates.`)) return;
                      run(async () => { await api(`${base}/holidays?holidayId=${h.id}`, { method: 'DELETE' }); await reload(); });
                    }}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}
