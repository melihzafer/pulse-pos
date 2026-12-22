import React from 'react';
import { Delete } from 'lucide-react';

interface PaymentNumpadProps {
  onDigit: (digit: string) => void;
  onDecimal: () => void;
  onBackspace: () => void;
  /** The decimal separator of the app language */
  decimalLabel: string;
  backspaceLabel: string;
  label: string;
}

const KEY = 'flex h-12 items-center justify-center rounded-lg border border-line bg-surface text-lg font-medium text-ink transition-colors hover:bg-surface-sunken active:bg-line';

/** Keys for the touch screen. Keyboard users type into the amount field, so these are not tab stops. */
export function PaymentNumpad({ onDigit, onDecimal, onBackspace, decimalLabel, backspaceLabel, label }: PaymentNumpadProps) {
  const key = (content: React.ReactNode, onClick: () => void, name?: string) => (
    <button
      key={name ?? String(content)}
      type="button"
      tabIndex={-1}
      aria-label={name}
      // Keeps the caret in the amount field
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={KEY}
    >
      {content}
    </button>
  );
  return (
    <div role="group" aria-label={label} className="grid grid-cols-3 gap-2">
      {['7', '8', '9', '4', '5', '6', '1', '2', '3'].map((d) => key(d, () => onDigit(d)))}
      {key(decimalLabel, onDecimal)}
      {key('0', () => onDigit('0'))}
      {key(<Delete size={20} aria-hidden />, onBackspace, backspaceLabel)}
    </div>
  );
}
