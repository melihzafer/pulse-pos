import React, { useState } from 'react';
import clsx from 'clsx';
import { Eye, EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Input } from '../../components/ui';

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
  /** Keeps digits only, at most six of them */
  pin?: boolean;
};

/** A password or PIN field that can be shown while typing. Use inside Field. */
export const SecretInput = React.forwardRef<HTMLInputElement, Props>(({ value, onChange, pin, className, ...rest }, ref) => {
  const { t } = useTranslation('staff');
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <div className="relative">
      <Input
        ref={ref}
        type={shown ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(pin ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value)}
        inputMode={pin ? 'numeric' : undefined}
        autoComplete="new-password"
        className={clsx('w-full pr-11', className)}
        {...rest}
      />
      <button
        type="button"
        onClick={() => setShown((s) => !s)}
        aria-label={t(shown ? 'secret.hide' : 'secret.show')}
        title={t(shown ? 'secret.hide' : 'secret.show')}
        className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-faint hover:bg-surface-sunken hover:text-ink"
      >
        <Icon size={16} aria-hidden />
      </button>
    </div>
  );
});
SecretInput.displayName = 'SecretInput';
