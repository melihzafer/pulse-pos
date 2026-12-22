import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Product } from '@pulse/core-logic';
import { SearchInput } from '../../components/ui';
import { locale, money } from '../../lib/format';

/** Rows drawn at once. The search narrows longer lists. */
const SHOWN = 50;

export interface PickerProduct {
  product: Product;
  /** Barcode, stock code and pack barcodes */
  codes: string[];
}

interface ProductPickerProps {
  /** Names the list for screen readers and marks where a scan goes */
  id: string;
  label: string;
  items: PickerProduct[];
  selected: string[];
  onChange: (ids: string[]) => void;
  multiple?: boolean;
  error?: string;
}

export const ProductPicker: React.FC<ProductPickerProps> = ({ id, label, items, selected, onChange, multiple, error }) => {
  const { t } = useTranslation('promotions');
  const [query, setQuery] = useState('');
  const fold = (text: string) => text.toLocaleLowerCase(locale());
  const needle = fold(query.trim());
  const found = items.filter(({ product, codes }) => !needle || fold(product.name).includes(needle) || codes.some((c) => fold(c).includes(needle)));
  const byId = new Map(items.map((i) => [i.product.id, i.product]));
  const shown = found.slice(0, SHOWN);
  // The checkboxes are one tab stop: arrow keys move between the rows
  const [activeId, setActiveId] = useState('');
  const active = Math.max(0, shown.findIndex((i) => i.product.id === activeId));

  const toggle = (productId: string) => {
    if (!multiple) onChange([productId]);
    else onChange(selected.includes(productId) ? selected.filter((s) => s !== productId) : [...selected, productId]);
  };

  /** Enter picks the exact code, or the only match */
  const pickTyped = () => {
    const exact = found.find((i) => i.codes.some((c) => fold(c) === needle));
    const match = exact ?? (found.length === 1 ? found[0] : undefined);
    if (!needle || !match) return;
    if (!selected.includes(match.product.id)) toggle(match.product.id);
    setQuery('');
  };

  const onRowKey = (e: React.KeyboardEvent<HTMLInputElement>, index: number, productId: string) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      toggle(productId);
      return;
    }
    const to = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: shown.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.currentTarget.closest('ul')?.querySelectorAll('input')[Math.max(0, Math.min(to, shown.length - 1))]?.focus();
  };

  return (
    <div data-picker={id} role="group" aria-label={label}>
      <p className="mb-1.5 text-sm font-medium text-ink">
        {label}
        <span className="text-bad" aria-hidden> *</span>
      </p>
      {selected.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {selected.map((productId) => {
            const name = byId.get(productId)?.name ?? t('what.gone');
            return (
              <li key={productId} className="inline-flex max-w-full items-center gap-1 rounded-md bg-accent-soft py-0.5 pl-2.5 pr-0.5 text-sm text-accent-ink">
                <span className="truncate">{name}</span>
                <button type="button" aria-label={t('picker.remove', { name })} title={t('picker.remove', { name })} onClick={() => onChange(selected.filter((s) => s !== productId))} className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-surface">
                  <X size={14} aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder={t('picker.search')}
        aria-invalid={error ? true : undefined}
        // Enter in the search must not save the dialog
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); pickTyped(); } }}
      />
      <ul className="mt-2 max-h-44 overflow-y-auto rounded-lg border border-line">
        {shown.map(({ product }, index) => (
          <li key={product.id} className="border-b border-line last:border-b-0">
            <label className="flex min-h-10 cursor-pointer items-center gap-3 px-3 py-1.5 text-sm hover:bg-surface-sunken">
              <input
                type={multiple ? 'checkbox' : 'radio'}
                name={id}
                checked={selected.includes(product.id)}
                onChange={() => toggle(product.id)}
                // Radios already behave as one tab stop
                tabIndex={multiple && index !== active ? -1 : undefined}
                onFocus={() => setActiveId(product.id)}
                onKeyDown={multiple ? (e) => onRowKey(e, index, product.id) : undefined}
                className="h-4 w-4 shrink-0 accent-accent"
              />
              <span className="min-w-0 flex-1 text-ink">{product.name}</span>
              <span className="tabular-nums text-ink-muted">{money(product.sale_price)}</span>
            </label>
          </li>
        ))}
        {found.length === 0 && <li className="px-3 py-3 text-sm text-ink-muted">{items.length ? t('picker.noMatch') : t('picker.noProducts')}</li>}
        {found.length > SHOWN && <li className="px-3 py-2 text-sm text-ink-faint">{t('picker.narrow', { count: found.length - SHOWN })}</li>}
      </ul>
      {error && <p className="mt-1.5 text-sm text-bad" role="alert">{error}</p>}
    </div>
  );
};
