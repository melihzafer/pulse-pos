import React from 'react';
import clsx from 'clsx';

interface PaymentNumpadProps {
  onDigit: (digit: string) => void;
  onClear: () => void;
  onBackspace: () => void;
  quickAmounts?: number[];
  onQuickAmount?: (amount: number) => void;
  currencySymbol?: string;
}

export function PaymentNumpad({
  onDigit,
  onClear,
  onBackspace,
  quickAmounts = [5, 10, 20, 50, 100, 200],
  onQuickAmount,
  currencySymbol = '€',
}: PaymentNumpadProps) {
  const digits = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '.', '00'];

  return (
    <div className="space-y-3">
      {/* Quick Cash Buttons */}
      {onQuickAmount && quickAmounts.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {quickAmounts.map((amount) => (
            <button
              key={amount}
              onClick={() => onQuickAmount(amount)}
              className="px-3 py-2 text-sm font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg hover:bg-emerald-100 active:bg-emerald-200 transition-colors dark:bg-emerald-900/20 dark:text-emerald-400 dark:border-emerald-800 dark:hover:bg-emerald-900/40"
            >
              {currencySymbol}{amount}
            </button>
          ))}
        </div>
      )}

      {/* Numpad Grid */}
      <div className="grid grid-cols-3 gap-2">
        {digits.map((digit) => (
          <button
            key={digit}
            onClick={() => onDigit(digit)}
            className="h-12 text-lg font-semibold bg-gray-100 text-gray-800 rounded-lg hover:bg-gray-200 active:bg-gray-300 transition-colors dark:bg-slate-700 dark:text-gray-200 dark:hover:bg-slate-600"
          >
            {digit}
          </button>
        ))}
      </div>

      {/* Action Buttons */}
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={onBackspace}
          className="h-10 text-sm font-medium bg-amber-50 text-amber-700 border border-amber-200 rounded-lg hover:bg-amber-100 active:bg-amber-200 transition-colors dark:bg-amber-900/20 dark:text-amber-400 dark:border-amber-800"
        >
          ← Back
        </button>
        <button
          onClick={onClear}
          className="h-10 text-sm font-medium bg-red-50 text-red-700 border border-red-200 rounded-lg hover:bg-red-100 active:bg-red-200 transition-colors dark:bg-red-900/20 dark:text-red-400 dark:border-red-800"
        >
          Clear
        </button>
      </div>
    </div>
  );
}
