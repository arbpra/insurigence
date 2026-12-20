import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react';
import { cn } from './cn';
import { table } from './styles';

/**
 * Table building blocks for pages that lay out their own tables:
 * <TableFrame><table className={table.table}><THead>…</THead><tbody>…</tbody></table></TableFrame>
 */
export function TableFrame({ children, className, testId, maxHeight }: { children: ReactNode; className?: string; testId?: string; maxHeight?: string }) {
  return (
    <div className={cn(table.frame, className)} data-testid={testId}>
      <div className={cn(table.scroll, maxHeight && 'overflow-y-auto')} style={maxHeight ? { maxHeight } : undefined}>{children}</div>
    </div>
  );
}

export function THead({ children, className }: { children: ReactNode; className?: string }) {
  return <thead className={cn(table.head, className)}>{children}</thead>;
}

export type SortDirection = 'asc' | 'desc' | null;

type ThProps = ThHTMLAttributes<HTMLTableCellElement> & {
  /** Makes the header a sort button. */
  sort?: SortDirection;
  onSort?: () => void;
  align?: 'left' | 'right' | 'center';
};

export function Th({ children, className, sort, onSort, align = 'left', ...rest }: ThProps) {
  const alignCls = align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left';
  return (
    <th scope="col" aria-sort={onSort ? (sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : 'none') : undefined} className={cn(table.th, alignCls, className)} {...rest}>
      {onSort ? (
        <button type="button" onClick={onSort} className={cn('group inline-flex items-center gap-1 uppercase tracking-[0.06em] hover:text-slate-800', align === 'right' && 'flex-row-reverse')}>
          {children}
          <SortIcon sort={sort ?? null} />
        </button>
      ) : children}
    </th>
  );
}

function SortIcon({ sort }: { sort: SortDirection }) {
  return (
    <svg className={cn('h-3.5 w-3.5 shrink-0', sort ? 'text-slate-700' : 'text-slate-300 group-hover:text-slate-400')} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 3.5 11 7H5l3-3.5Z" opacity={sort === 'desc' ? 0.3 : 1} />
      <path d="M8 12.5 5 9h6l-3 3.5Z" opacity={sort === 'asc' ? 0.3 : 1} />
    </svg>
  );
}

type TrProps = HTMLAttributes<HTMLTableRowElement> & { clickable?: boolean };

export function Tr({ clickable, className, ...rest }: TrProps) {
  return <tr className={cn(clickable ? table.rowClickable : table.row, className)} {...rest} />;
}

type TdProps = TdHTMLAttributes<HTMLTableCellElement> & { strong?: boolean; align?: 'left' | 'right' | 'center' };

export function Td({ strong, align, className, ...rest }: TdProps) {
  return <td className={cn(strong ? table.tdStrong : table.td, align === 'right' && 'text-right', align === 'center' && 'text-center', className)} {...rest} />;
}

interface PaginationProps {
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
  /** e.g. "Showing 1–25 of 312". */
  summary?: ReactNode;
}

/** Previous / next with the page position, under a table. */
export function Pagination({ page, pageCount, onPage, summary }: PaginationProps) {
  if (pageCount <= 1 && !summary) return null;
  const btn = 'inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-[12px] text-sm font-medium text-slate-700 shadow-xs hover:bg-slate-50 disabled:pointer-events-none disabled:opacity-40';
  return (
    <nav className="flex flex-wrap items-center justify-between gap-[12px] px-1 pt-[16px] text-sm text-slate-500" aria-label="Pages">
      <span>{summary}</span>
      {pageCount > 1 && (
        <div className="flex items-center gap-2">
          <button type="button" className={btn} onClick={() => onPage(page - 1)} disabled={page <= 1}>Previous</button>
          <span className="px-2 tabular-nums">Page {page} of {pageCount}</span>
          <button type="button" className={btn} onClick={() => onPage(page + 1)} disabled={page >= pageCount}>Next</button>
        </div>
      )}
    </nav>
  );
}
