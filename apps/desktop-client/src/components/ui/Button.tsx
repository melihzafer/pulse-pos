import React from 'react';
import clsx from 'clsx';
import { Loader2, type LucideIcon } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost';
type Size = 'sm' | 'md' | 'lg' | 'xl';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-accent text-white hover:bg-accent-hover active:bg-accent-hover',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-surface-sunken active:bg-line',
  ghost: 'text-ink-muted hover:bg-surface-sunken hover:text-ink active:bg-line',
  danger: 'bg-bad-solid text-white hover:brightness-110 active:brightness-95',
  'danger-ghost': 'text-bad hover:bg-bad-soft',
};

const SIZES: Record<Size, string> = {
  sm: 'h-8 px-3 text-sm gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-12 px-5 text-base gap-2',
  /** The main action on a sales screen */
  xl: 'h-14 px-6 text-lg gap-2.5',
};

const ICON_SIZE: Record<Size, number> = { sm: 16, md: 18, lg: 20, xl: 22 };

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: LucideIcon;
  /** Shows a spinner and blocks clicks, so a form cannot be sent twice */
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'secondary', size = 'md', icon: Icon, loading = false, disabled, type = 'button', className, children, ...rest }, ref) => (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-lg font-medium whitespace-nowrap transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        VARIANTS[variant],
        SIZES[size],
        className
      )}
      {...rest}
    >
      {loading ? <Loader2 size={ICON_SIZE[size]} className="animate-spin" aria-hidden /> : Icon && <Icon size={ICON_SIZE[size]} aria-hidden />}
      {children}
    </button>
  )
);
Button.displayName = 'Button';

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> {
  icon: LucideIcon;
  /** Read by screen readers and shown as the tooltip */
  label: string;
  size?: 'sm' | 'md' | 'lg';
  tone?: 'default' | 'danger';
}

const ICON_BUTTON: Record<'sm' | 'md' | 'lg', [string, number]> = { sm: ['h-8 w-8', 16], md: ['h-10 w-10', 18], lg: ['h-12 w-12', 20] };

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ icon: Icon, label, size = 'md', tone = 'default', type = 'button', className, ...rest }, ref) => (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-40',
        tone === 'danger' ? 'hover:bg-bad-soft hover:text-bad' : 'hover:bg-surface-sunken hover:text-ink',
        ICON_BUTTON[size][0],
        className
      )}
      {...rest}
    >
      <Icon size={ICON_BUTTON[size][1]} aria-hidden />
    </button>
  )
);
IconButton.displayName = 'IconButton';
