'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { cn } from './cn';
import { table } from './styles';
import { EmptyState } from './EmptyState';
import { TableSkeleton } from './Skeleton';
import { TableFrame, THead, Th, type SortDirection } from './Table';

interface Column<T> {
  key: string;
  header: string;
  render?: (item: T) => ReactNode;
  className?: string;
  /** Makes the column sortable by this value. */
  sortValue?: (item: T) => string | number | Date | null | undefined;
  align?: 'left' | 'right' | 'center';
  /** Left out of the phone card view (e.g. a duplicate or an actions column). */
  hideOnMobile?: boolean;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  data: T[];
  keyExtractor: (item: T) => string;
  onRowClick?: (item: T) => void;
  emptyMessage?: string;
  /** A line under the empty message, and an optional button. */
  emptyDescription?: ReactNode;
  emptyAction?: ReactNode;
  isLoading?: boolean;
  testId?: string;
  /** Show rows as cards on phones instead of a sideways-scrolling table. */
  mobileCards?: boolean;
}

const cellValue = <T,>(item: T, column: Column<T>): ReactNode =>
  column.render ? column.render(item) : String((item as Record<string, unknown>)[column.key] ?? '');

function compare(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

export function DataTable<T>({
  columns,
  data,
  keyExtractor,
  onRowClick,
  emptyMessage = 'No data available',
  emptyDescription,
  emptyAction,
  isLoading = false,
  testId,
  mobileCards = false,
}: DataTableProps<T>) {
  const [sort, setSort] = useState<{ key: string; dir: Exclude<SortDirection, null> } | null>(null);

  const rows = useMemo(() => {
    if (!sort) return data;
    const column = columns.find((c) => c.key === sort.key);
    if (!column?.sortValue) return data;
    const get = column.sortValue;
    const sorted = [...data].sort((a, b) => compare(get(a), get(b)));
    return sort.dir === 'desc' ? sorted.reverse() : sorted;
  }, [data, columns, sort]);

  if (isLoading) return <TableSkeleton columns={Math.min(columns.length, 5)} />;

  if (data.length === 0) {
    return (
      <div className={table.frame}>
        <EmptyState title={emptyMessage} description={emptyDescription} action={emptyAction} />
      </div>
    );
  }

  const toggle = (key: string) =>
    setSort((s) => (!s || s.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null));
  const open = (item: T) => onRowClick?.(item);
  const keyOpen = (e: React.KeyboardEvent, item: T) => {
    if (onRowClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(item); }
  };

  return (
    <div data-testid={testId}>
      <TableFrame className={cn(mobileCards && 'hidden sm:block')}>
        <table className={table.table}>
          <THead>
            <tr>
              {columns.map((column) => (
                <Th
                  key={column.key}
                  align={column.align}
                  className={column.className}
                  sort={sort?.key === column.key ? sort.dir : null}
                  onSort={column.sortValue ? () => toggle(column.key) : undefined}
                >
                  {column.header}
                </Th>
              ))}
            </tr>
          </THead>
          <tbody>
            {rows.map((item) => (
              <tr
                key={keyExtractor(item)}
                onClick={() => open(item)}
                onKeyDown={(e) => keyOpen(e, item)}
                tabIndex={onRowClick ? 0 : undefined}
                className={onRowClick ? table.rowClickable : table.row}
                data-testid={`table-row-${keyExtractor(item)}`}
              >
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={cn(table.td, column.align === 'right' && 'text-right', column.align === 'center' && 'text-center', column.className)}
                  >
                    {cellValue(item, column)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableFrame>

      {mobileCards && (
        <ul className="grid gap-[12px] sm:hidden" aria-label="Rows">
          {rows.map((item) => (
            <li
              key={keyExtractor(item)}
              onClick={() => open(item)}
              onKeyDown={(e) => keyOpen(e, item)}
              tabIndex={onRowClick ? 0 : undefined}
              className={cn('rounded-xl border border-slate-200/80 bg-white p-[16px] shadow-card', onRowClick && 'cursor-pointer active:bg-slate-50')}
            >
              <dl className="grid grid-cols-[minmax(0,7rem)_1fr] gap-x-3 gap-y-2 text-sm">
                {columns.filter((c) => !c.hideOnMobile).map((column) => (
                  <div key={column.key} className="contents">
                    <dt className="text-xs font-medium uppercase tracking-[0.06em] text-slate-500 pt-0.5">{column.header}</dt>
                    <dd className="min-w-0 break-words text-slate-800">{cellValue(item, column)}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
