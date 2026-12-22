import React from 'react';
import clsx from 'clsx';

interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  className?: string;
}

export const ScreenHeader: React.FC<ScreenHeaderProps> = ({ title, subtitle, actions, className }) => {
  return (
    <div className={clsx('flex items-center justify-between mb-4', className)}>
      <div>
        <h1 className="text-lg font-semibold text-gray-900 dark:text-zinc-100">{title}</h1>
        {subtitle && (
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-0.5">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
};
