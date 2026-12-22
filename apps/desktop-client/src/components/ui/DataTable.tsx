import React, { useMemo, useState } from 'react';
import clsx from 'clsx';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from './Button';
import { SkeletonRows } from './display';

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** Makes the column sortable */
  sortValue?: (row: T) => string | number | undefined | null;
  /** Right for every number and amount */
  align?: 'left' | 'right' | 'center';
  className?: string;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** Icon buttons at the end of the row. Clicks there do not open the row. */
  actions?: (row: T) => React.ReactNode;
  loading?: boolean;
  empty: React.ReactNode;
  initialSort?: { key: string; desc?: boolean };
  footer?: React.ReactNode;
  /** Rows shown before "Show more" */
  pageSize?: number;
  caption?: string;
}

const ALIGN = { left: 'text-left', right: 'text-right', center: 'text-center' };

/** The one table of the app. Put it in a Panel with `flush`, or in a Card with padding "none". */
export function DataTable<T>({ columns, rows, rowKey, onRowClick, actions, loading, empty, initialSort, footer, pageSize = 100, caption }: DataTableProps<T>) {
  const { t, i18n } = useTranslation();
  const [sort, setSort] = useState(initialSort);
  const [limit, setLimit] = useState(pageSize);

  const sorted = useMemo(() => {
    const column = columns.find((c) => c.key === sort?.key);
    if (!column?.sortValue) return rows;
    const value = column.sortValue;
    const dir = sort?.desc ? -1 : 1;
    return [...rows].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1; // empty values stay last
      return dir * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), i18n.language, { numeric: true }));
    });
  }, [rows, columns, sort, i18n.language]);

  if (loading) return <SkeletonRows />;
  if (rows.length === 0) return <>{empty}</>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="sticky top-0 z-10 bg-surface">
          <tr className="border-b border-line">
            {columns.map((c) => (
              <th key={c.key} scope="col" aria-sort={sort?.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined} className={clsx('h-10 whitespace-nowrap px-4 font-medium text-ink-muted', ALIGN[c.align ?? 'left'], c.className)}>
                {c.sortValue ? (
                  <button
                    type="button"
                    onClick={() => setSort((s) => ({ key: c.key, desc: s?.key === c.key ? !s.desc : false }))}
                    className={clsx('inline-flex items-center gap-1 rounded hover:text-ink', c.align === 'right' && 'flex-row-reverse')}
                  >
                    {c.header}
                    {sort?.key === c.key && (sort.desc ? <ArrowDown size={14} aria-hidden /> : <ArrowUp size={14} aria-hidden />)}
                  </button>
                ) : c.header}
              </th>
            ))}
            {actions && <th scope="col" className="w-0 px-4"><span className="sr-only">{t('common.actions', 'Actions')}</span></th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {sorted.slice(0, limit).map((row) => (
            <tr
              key={rowKey(row)}
              tabIndex={onRowClick ? 0 : undefined}
              onClick={onRowClick && (() => onRowClick(row))}
              onKeyDown={onRowClick && ((e) => { if (e.key !== 'Enter' || e.target !== e.currentTarget) return;
                e.preventDefault(); // or the same key press also hits what the opened dialog focuses
                onRowClick(row); })}
              className={clsx(onRowClick && 'cursor-pointer hover:bg-surface-sunken/60 focus-visible:outline-offset-[-2px]')}
            >
              {columns.map((c) => (
                <td key={c.key} className={clsx('h-12 px-4 py-2 text-ink', ALIGN[c.align ?? 'left'], c.align === 'right' && 'whitespace-nowrap tabular-nums', c.className)}>{c.cell(row)}</td>
              ))}
              {actions && (
                <td className="px-3 py-1" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-end gap-0.5">{actions(row)}</div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
        {footer && <tfoot className="border-t border-line-strong font-semibold">{footer}</tfoot>}
      </table>
      {sorted.length > limit && (
        <div className="border-t border-line p-3 text-center">
          <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + pageSize)}>
            {t('common.showMore', 'Show more ({{count}} left)', { count: sorted.length - limit })}
          </Button>
        </div>
      )}
    </div>
  );
}
