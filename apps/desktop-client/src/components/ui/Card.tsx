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
    <div
      className={clsx(
        'bg-white dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 rounded-xl',
        paddingMap[padding],
        className
      )}
    >
      {children}
    </div>
  );
};
