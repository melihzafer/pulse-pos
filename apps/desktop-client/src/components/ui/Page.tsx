import React from 'react';
import clsx from 'clsx';

interface PageProps {
  title: string;
  /** One plain sentence, only when the title does not explain the screen */
  subtitle?: string;
  /** Buttons at the top right. One primary at most. */
  actions?: React.ReactNode;
  /** Search and filters, fixed above the scrolling content */
  toolbar?: React.ReactNode;
  /** narrow: forms and settings. full: tools that fill the window. */
  width?: 'narrow' | 'default' | 'full';
  children: React.ReactNode;
}

const WIDTH = { narrow: 'max-w-3xl', default: 'max-w-[1440px]', full: '' };

/** The frame of every screen: title and actions stay in place, the content scrolls. */
export const Page: React.FC<PageProps> = ({ title, subtitle, actions, toolbar, width = 'default', children }) => (
  <div className="flex h-full flex-col">
    <header className="shrink-0 border-b border-line bg-surface">
      <div className="flex min-h-16 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 py-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold leading-tight text-ink">{title}</h1>
          {subtitle && <p className="mt-0.5 text-sm text-ink-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {toolbar && <div className="flex flex-wrap items-center gap-3 px-6 pb-3">{toolbar}</div>}
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={clsx('mx-auto space-y-4 p-6', width === 'full' && 'h-full', WIDTH[width])}>{children}</div>
    </div>
  </div>
);
