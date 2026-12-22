import { useEffect, useId, useRef, useState } from 'react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { SearchInput } from '../../components/ui';
import { formatNumber } from '../../lib/format';
import { findByCode, unitMoney, type Catalog, type CatalogProduct } from './catalog';

const MAX_RESULTS = 40;

interface ProductPickerProps {
  catalog: Catalog | undefined;
  onPick: (product: CatalogProduct, multiplier: number) => void;
  /** Products already on the list, marked so nobody adds them twice by mistake */
  added?: Set<string>;
  autoFocus?: boolean;
}

/** Search or scan a product. Enter adds the match and never sends the surrounding form. */
export function ProductPicker({ catalog, onPick, added, autoFocus }: ProductPickerProps) {
  const { t } = useTranslation('purchasing');
  const listId = useId();
  const [query, setQuery] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [active, setActive] = useState(0);

  const term = query.trim().toLocaleLowerCase();
  const open = browsing || term !== '';
  const matches = (catalog?.products ?? [])
    .filter((p) => !term || [p.name, p.barcode, p.sku, p.supplierSku, ...p.variantCodes].some((v) => v?.toLocaleLowerCase().includes(term)))
    .sort((a, b) => Number(b.linked) - Number(a.linked) || Number(b.name.toLocaleLowerCase().startsWith(term)) - Number(a.name.toLocaleLowerCase().startsWith(term)));
  const results = open ? matches.slice(0, MAX_RESULTS) : [];
  const current = Math.min(active, results.length - 1);

  const pick = (product: CatalogProduct, multiplier = 1) => {
    onPick(product, multiplier);
    setQuery('');
    setBrowsing(false);
    setActive(0);
  };

  const root = useRef<HTMLDivElement>(null);
  const listOpen = useRef(open);
  listOpen.current = open;

  // Escape closes the list first, not the dialog around it. The dialog listens on window in the
  // capture phase; this effect belongs to a child, so it is registered before the dialog's.
  useEffect(() => {
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !listOpen.current || !root.current?.contains(document.activeElement)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setQuery('');
      setBrowsing(false);
      setActive(0);
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const exact = catalog && findByCode(catalog, query);
      if (exact) pick(exact.product, exact.multiplier);
      else if (results[current]) pick(results[current]);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { setBrowsing(true); return; }
      const next = current + (e.key === 'ArrowDown' ? 1 : -1);
      const index = Math.max(0, Math.min(next, results.length - 1));
      setActive(index);
      document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: 'nearest' });
    }
  };

  return (
    <div ref={root} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setBrowsing(false); }}>
      <SearchInput
        value={query}
        onChange={(value) => { setQuery(value); setActive(0); }}
        onClick={() => setBrowsing(true)}
        onKeyDown={onKeyDown}
        placeholder={t('picker.search')}
        data-autofocus={autoFocus || undefined}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={results[current] ? `${listId}-${current}` : undefined}
        autoComplete="off"
      />
      {open && (
        <ul id={listId} role="listbox" aria-label={t('picker.results')} className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-line-strong bg-surface">
          {results.length === 0 && <li className="px-3 py-3 text-sm text-ink-muted">{catalog?.products.length ? t('picker.noMatch') : t('picker.noProducts')}</li>}
          {results.map((p, index) => (
            <li key={p.id} id={`${listId}-${index}`} role="option" aria-selected={index === current}>
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p)}
                className={clsx('flex w-full items-center gap-4 px-3 py-2 text-left text-sm', index === current ? 'bg-accent-soft' : 'hover:bg-surface-sunken')}
              >
                <span className="min-w-0 flex-1 truncate font-medium text-ink">{p.name}</span>
                {added?.has(p.id) && <span className="shrink-0 text-ink-faint">{t('picker.added')}</span>}
                <span className={clsx('w-40 shrink-0 text-right tabular-nums', p.low ? 'text-warn' : 'text-ink-muted')}>
                  {t(p.hasVariants ? 'picker.stockVariants' : 'picker.stock', { stock: formatNumber(p.stock, 3), min: formatNumber(p.min, 3) })}
                </span>
                <span className="w-20 shrink-0 text-right tabular-nums text-ink-muted">{unitMoney(p.cost)}</span>
              </button>
            </li>
          ))}
          {matches.length > results.length && <li className="px-3 py-2 text-sm text-ink-faint">{t('picker.more', { count: matches.length - results.length })}</li>}
        </ul>
      )}
    </div>
  );
}
