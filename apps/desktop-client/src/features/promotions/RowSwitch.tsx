import React from 'react';
import clsx from 'clsx';

/** The on/off control of a table row. Switch from components/ui needs a visible label, which a row has no room for. */
export const RowSwitch: React.FC<{ checked: boolean; label: string; onChange: () => void; disabled?: boolean }> = ({ checked, label, onChange, disabled }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    title={label}
    disabled={disabled}
    onClick={onChange}
    className="inline-flex h-10 w-12 shrink-0 items-center justify-center rounded-lg hover:bg-surface-sunken disabled:opacity-50"
  >
    <span className={clsx('relative h-6 w-10 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line-strong')} aria-hidden>
      <span className={clsx('absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-raised transition-transform', checked && 'translate-x-4')} />
    </span>
  </button>
);
