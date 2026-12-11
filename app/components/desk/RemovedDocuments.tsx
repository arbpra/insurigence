'use client';

import { formatBytes } from '@/lib/desk/document-files';

/** A removed document that can still be restored (Module 65). */
export interface RemovedDoc {
  id: string; fileName: string; fileSize: number; sensitivityLabel: string; categoryLabel: string;
  removedBy: string; removedAt: string; restorableUntil: string;
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** "Recently removed": shown only to those who may restore, and only while they may. */
export function RemovedDocuments({ items, busy, onRestore, testId }: { items: RemovedDoc[] | undefined; busy: boolean; onRestore: (doc: RemovedDoc) => void; testId: string }) {
  if (!items?.length) return null;
  return (
    <details className="border-t border-slate-100 pt-3 mb-3" data-testid={testId}>
      <summary className="text-sm text-slate-600 cursor-pointer">Recently removed ({items.length})</summary>
      <ul className="grid gap-2 list-none p-0 mt-2">
        {items.map((d) => (
          <li key={d.id} className="border border-dashed border-slate-300 rounded-lg p-3 text-sm min-w-0" data-testid={`${testId}-item`}>
            <p className="font-medium text-slate-700 break-all">{d.fileName}</p>
            <p className="text-slate-500 mt-0.5">{d.categoryLabel}{d.categoryLabel !== d.sensitivityLabel ? ` · ${d.sensitivityLabel}` : ''} · {formatBytes(d.fileSize)}</p>
            <p className="text-slate-500">Removed by {d.removedBy} on {day(d.removedAt)} · can be restored until {day(d.restorableUntil)}</p>
            <button type="button" className="text-slate-700 underline mt-1 disabled:opacity-60" disabled={busy} onClick={() => onRestore(d)} data-testid={`${testId}-restore`}>Restore</button>
          </li>
        ))}
      </ul>
    </details>
  );
}
