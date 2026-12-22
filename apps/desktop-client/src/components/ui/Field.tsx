import React, { useId } from 'react';
import clsx from 'clsx';
import { Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface FieldProps {
  label: string;
  hint?: string;
  /** Says what is wrong and how to fix it. Replaces the hint. */
  error?: string;
  required?: boolean;
  className?: string;
  /** One control. It receives id, aria-describedby and aria-invalid. */
  children: React.ReactElement;
}

/** Label, control, hint and error, wired together for screen readers. */
export const Field: React.FC<FieldProps> = ({ label, hint, error, required, className, children }) => {
  const autoId = useId();
  const id: string = children.props.id ?? autoId;
  const note = error ?? hint;
  return (
    <div className={clsx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
        {required && <span className="text-bad" aria-hidden> *</span>}
      </label>
      {React.cloneElement(children, {
        id,
        required: required || undefined,
        'aria-describedby': note ? `${id}-note` : undefined,
        'aria-invalid': error ? true : undefined,
      })}
      {note && (
        <p id={`${id}-note`} className={clsx('mt-1.5 text-sm', error ? 'text-bad' : 'text-ink-faint')} role={error ? 'alert' : undefined}>
          {note}
        </p>
      )}
    </div>
  );
};

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...rest }, ref) => <input ref={ref} className={clsx('field-control', className)} {...rest} />
);
Input.displayName = 'Input';

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...rest }, ref) => <select ref={ref} className={clsx('field-control pr-8', className)} {...rest} />
);
Select.displayName = 'Select';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, rows = 3, ...rest }, ref) => <textarea ref={ref} rows={rows} className={clsx('field-control h-auto py-2', className)} {...rest} />
);
Textarea.displayName = 'Textarea';

interface SearchInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string;
  onChange: (value: string) => void;
}

export const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  ({ value, onChange, className, placeholder, ...rest }, ref) => {
    const { t } = useTranslation();
    return (
      <div className={clsx('relative min-w-0', className)}>
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" aria-hidden />
        <input
          ref={ref}
          type="text"
          role="searchbox"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="field-control px-10"
          {...rest}
        />
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label={t('common.clear', 'Clear')}
            className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-faint hover:bg-surface-sunken hover:text-ink"
          >
            <X size={16} aria-hidden />
          </button>
        )}
      </div>
    );
  }
);
SearchInput.displayName = 'SearchInput';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}

/** A setting that applies at once. The whole row is the hit area. */
export const Switch: React.FC<SwitchProps> = ({ checked, onChange, label, hint, disabled }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className="flex w-full items-center justify-between gap-4 rounded-lg py-2 text-left disabled:cursor-not-allowed disabled:opacity-50"
  >
    <span className="min-w-0">
      <span className="block text-sm font-medium text-ink">{label}</span>
      {hint && <span className="mt-0.5 block text-sm text-ink-faint">{hint}</span>}
    </span>
    <span className={clsx('relative h-6 w-10 shrink-0 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line-strong')} aria-hidden>
      <span className={clsx('absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-raised transition-transform', checked && 'translate-x-4')} />
    </span>
  </button>
);
