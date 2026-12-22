import React from 'react';
import clsx from 'clsx';
import type { LucideIcon } from 'lucide-react';

export type Tone = 'neutral' | 'accent' | 'good' | 'warn' | 'bad';

const BADGE: Record<Tone, string> = {
  neutral: 'bg-surface-sunken text-ink-muted',
  accent: 'bg-accent-soft text-accent-ink',
  good: 'bg-good-soft text-good',
  warn: 'bg-warn-soft text-warn',
  bad: 'bg-bad-soft text-bad',
};

/** A status word. The text carries the meaning; the colour only supports it. */
export const Badge: React.FC<{ tone?: Tone; children: React.ReactNode; className?: string }> = ({ tone = 'neutral', children, className }) => (
  <span className={clsx('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium', BADGE[tone], className)}>{children}</span>
);

const TEXT_TONE: Record<Tone, string> = { neutral: 'text-ink', accent: 'text-accent-ink', good: 'text-good', warn: 'text-warn', bad: 'text-bad' };

export interface Stat {
  label: string;
  value: React.ReactNode;
  hint?: string;
  /** Only when the figure needs attention */
  tone?: Tone;
  onClick?: () => void;
}

/** Key figures in one strip. */
export const StatStrip: React.FC<{ stats: Stat[]; className?: string }> = ({ stats, className }) => (
  <dl className={clsx('grid grid-flow-col auto-cols-fr divide-x divide-line overflow-hidden rounded-xl border border-line bg-surface', className)}>
    {stats.map(({ label, value, hint, tone = 'neutral', onClick }) => {
      const inner = (
        <>
          <dt className="truncate text-sm text-ink-muted">{label}</dt>
          <dd className={clsx('mt-0.5 truncate text-xl font-semibold tabular-nums', TEXT_TONE[tone])}>{value}</dd>
          {hint && <dd className="mt-0.5 truncate text-sm text-ink-faint">{hint}</dd>}
        </>
      );
      return onClick ? (
        <button key={label} type="button" onClick={onClick} className="flex min-w-0 flex-col items-stretch justify-start px-4 py-3 text-left transition-colors hover:bg-surface-sunken focus-visible:outline-offset-[-2px]">{inner}</button>
      ) : (
        <div key={label} className="min-w-0 px-4 py-3">{inner}</div>
      );
    })}
  </dl>
);

interface EmptyStateProps {
  icon?: LucideIcon;
  /** What belongs here */
  title: string;
  /** Why it is empty, or how it fills up */
  hint?: string;
  /** The one action that fills it */
  action?: React.ReactNode;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ icon: Icon, title, hint, action, className }) => (
  <div className={clsx('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
    {Icon && <Icon size={28} strokeWidth={1.5} className="mb-3 text-ink-faint" aria-hidden />}
    <p className="font-medium text-ink">{title}</p>
    {hint && <p className="mt-1 max-w-sm text-sm text-ink-muted">{hint}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const Skeleton: React.FC<{ className?: string }> = ({ className }) => (
  <div className={clsx('animate-pulse rounded-md bg-surface-sunken', className)} aria-hidden />
);

/** Placeholder rows while a list loads */
export const SkeletonRows: React.FC<{ rows?: number; className?: string }> = ({ rows = 6, className }) => (
  <div className={clsx('space-y-3 p-4', className)} role="status" aria-busy="true">
    {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-9 w-full" />)}
  </div>
);

interface Option<T extends string> { value: T; label: string; icon?: LucideIcon; count?: number }

/** Two to five choices that filter or switch what is shown below */
export function Segmented<T extends string>({ value, options, onChange, label, size = 'md', className }: {
  value: T; options: Option<T>[]; onChange: (value: T) => void; label: string; size?: 'md' | 'lg'; className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={clsx('inline-flex rounded-lg bg-surface-sunken p-1', className)}>
      {options.map(({ value: v, label: text, icon: Icon, count }) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === value}
          onClick={() => onChange(v)}
          className={clsx(
            'inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors',
            size === 'lg' ? 'h-10' : 'h-8',
            v === value ? 'bg-surface text-ink shadow-raised' : 'text-ink-muted hover:text-ink'
          )}
        >
          {Icon && <Icon size={16} aria-hidden />}
          {text}
          {count !== undefined && <span className="tabular-nums text-ink-faint">{count}</span>}
        </button>
      ))}
    </div>
  );
}
