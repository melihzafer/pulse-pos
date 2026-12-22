import React from 'react';
import clsx from 'clsx';

interface CardProps {
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const paddingMap = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-6',
};

export const Card: React.FC<CardProps> = ({ children, className, padding = 'md' }) => {
  return (
    <div className={clsx('rounded-xl border border-line bg-surface', paddingMap[padding], className)}>
      {children}
    </div>
  );
};

interface PanelProps {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  /** Removes the body padding, for tables and lists that run edge to edge */
  flush?: boolean;
  className?: string;
  children: React.ReactNode;
}

/** A titled block of a screen. Never put a Card or Panel inside another one. */
export const Panel: React.FC<PanelProps> = ({ title, description, actions, flush, className, children }) => (
  <section className={clsx('rounded-xl border border-line bg-surface', className)}>
    <header className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-2.5">
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        {description && <p className="text-sm text-ink-faint">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
    <div className={flush ? 'overflow-x-auto' : 'p-4'}>{children}</div>
  </section>
);
