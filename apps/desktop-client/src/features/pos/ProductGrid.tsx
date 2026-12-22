import React, { useMemo, useState } from 'react';
import clsx from 'clsx';
import { Package, SearchX, Star } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { db, logActivity, promotionCovers, useAuthStore, useSettingsStore, type Promotion } from '@pulse/core-logic';
import { Button, EmptyState, Segmented, Select, Skeleton } from '../../components/ui';
import { formatNumber, formatPercent, money } from '../../lib/format';
import { searchProducts, type RegisterProduct, type VariantMap } from './catalog';

interface ProductGridProps {
  products: RegisterProduct[];
  variants: VariantMap;
  promotions: Promotion[];
  loading: boolean;
  /** What is typed in the search field; a search looks through every product */
  query: string;
  onClearSearch: () => void;
  onProductClick: (product: RegisterProduct) => void;
  /** Given only to people who can add a product; fills an empty list */
  onAddFirstProduct?: () => void;
  /** Sits to the right of the filters */
  status?: React.ReactNode;
}

interface PromotionRules {
  discount_percent?: number;
  fixed_amount?: number;
  buy_qty?: number;
  get_qty?: number;
  min_items?: number;
  min_amount?: number;
}

export const ProductGrid: React.FC<ProductGridProps> = ({ products, variants, promotions, loading, query, onClearSearch, onProductClick, onAddFirstProduct, status }) => {
  const { t } = useTranslation('pos');
  const [tab, setTab] = useState<'all' | 'favorites'>('all');
  const [category, setCategory] = useState('');
  const allowOversell = useSettingsStore((s) => s.allowOversell);
  const canEdit = useAuthStore((s) => s.hasPermission('inventory.edit'));

  const categories = useMemo(
    () => [...new Set(products.map((p) => p.category?.trim()).filter((c): c is string => Boolean(c)))].sort((a, b) => a.localeCompare(b)),
    [products]
  );
  const usableCategory = categories.includes(category) ? category : '';
  const searching = query.trim() !== '';
  const shown = searching
    ? searchProducts(products, variants, query)
    : products.filter((p) => (tab === 'all' || p.is_quick_key) && (!usableCategory || p.category?.trim() === usableCategory));

  const toggleFavorite = async (product: RegisterProduct) => {
    if (!canEdit) return;
    const favorite = !product.is_quick_key;
    try {
      await db.products.update(product.id, { is_quick_key: favorite, updated_at: new Date().toISOString(), _dirty: true, _synced: false });
    } catch (error) {
      console.error('Favourite was not saved:', error);
      toast.error(t('tile.favoriteFailed'));
      return;
    }
    toast.success(t(favorite ? 'tile.favoriteAdded' : 'tile.favoriteRemoved', { name: product.name }), { position: 'bottom-left' });
    void logActivity('update', 'product', `${favorite ? 'Added to' : 'Removed from'} favourites: ${product.name}`, product.id);
  };

  /** Null for a promotion that takes nothing off, such as a type the till does not know */
  const promoLabel = (promo: Promotion) => {
    const rules = (promo.rules ?? {}) as PromotionRules;
    const value = Number(rules.discount_percent ?? (promo.type === 'bogo' ? 100 : 0));
    if (promo.type !== 'fixed_amount' && !(value > 0)) return null;
    const percent = formatPercent(value, 0);
    switch (promo.type) {
      case 'bogo':
        return value >= 100
          ? t('promo.free', { buy: rules.buy_qty ?? 1, get: rules.get_qty ?? 1 })
          : t('promo.bogoOff', { buy: rules.buy_qty ?? 1, percent });
      case 'fixed_amount':
        return t('promo.amountOff', { amount: money(Number(rules.fixed_amount) || 0) });
      case 'bundle':
        return t('promo.bundle', { count: rules.min_items ?? 2, percent });
      case 'tiered':
        return t('promo.tiered', { amount: money(Number(rules.min_amount) || 0), percent });
      case 'discount_percent':
      case 'happy_hour':
        return t('promo.percentOff', { percent });
      default:
        return null;
    }
  };

  const tile = (product: RegisterProduct) => {
    const options = variants.get(product.id);
    const stock = options ? options.reduce((sum, v) => sum + Math.max(0, v.stock_quantity), 0) : product.stock_quantity ?? 0;
    const out = stock <= 0;
    const low = !out && !options && stock <= product.min_stock_level;
    // The price shown is one that can be sold now; with nothing left, the usual prices
    const sellable = options?.filter((v) => allowOversell || v.stock_quantity > 0);
    const prices = (sellable?.length ? sellable : options)?.map((v) => v.sale_price);
    const from = prices && Math.min(...prices) !== Math.max(...prices);
    const offer = promotions
      .filter((p) => promotionCovers(p, product.id))
      .map((p) => ({ name: p.name, label: promoLabel(p) }))
      .find((o) => o.label !== null);
    return (
      <li key={product.id} className="relative flex">
        <button
          type="button"
          data-tile
          onClick={() => onProductClick(product)}
          disabled={out && !allowOversell}
          className="flex min-h-28 w-full flex-col justify-between gap-2 rounded-xl border border-line bg-surface p-3 text-left transition-colors hover:border-accent active:bg-accent-soft disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:hover:border-line"
        >
          <span className={clsx('line-clamp-2 min-h-10 break-words pr-6 text-base font-medium leading-5', out && 'text-ink-muted')}>
            {product.quick_key_color && (
              <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: product.quick_key_color }} aria-hidden />
            )}
            {product.name}
          </span>
          <span className="block w-full space-y-1.5">
            {offer && (
              <span className="block truncate text-sm font-medium text-good" title={offer.name}>{offer.label}</span>
            )}
            <span className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className={clsx('text-lg font-semibold tabular-nums', out && 'text-ink-muted')}>
                {from ? t('tile.from', { price: money(Math.min(...(prices ?? []))) }) : money(prices ? prices[0] : product.sale_price)}
              </span>
              {out ? (
                <span className="text-sm font-medium text-bad">{t('tile.out')}</span>
              ) : low ? (
                <span className="text-sm font-medium text-warn">{t('tile.left', { count: stock, n: formatNumber(stock, 3) })}</span>
              ) : options && !from ? (
                <span className="text-sm text-ink-faint">{t('tile.options', { count: options.length })}</span>
              ) : null}
            </span>
          </span>
        </button>
        {canEdit && <button
          type="button"
          onClick={() => void toggleFavorite(product)}
          aria-pressed={product.is_quick_key}
          aria-label={t(product.is_quick_key ? 'tile.removeFavorite' : 'tile.addFavorite', { name: product.name })}
          title={t(product.is_quick_key ? 'tile.removeFavorite' : 'tile.addFavorite', { name: product.name })}
          className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-xl text-ink-faint transition-colors hover:text-ink"
        >
          <Star size={18} className={clsx(product.is_quick_key && 'fill-current text-accent-ink')} aria-hidden />
        </button>}
      </li>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 px-4 pt-3">
        <Segmented
          label={t('filter.label')}
          size="lg"
          value={tab}
          onChange={(next) => { setTab(next); onClearSearch(); }}
          options={[{ value: 'all', label: t('filter.all') }, { value: 'favorites', label: t('filter.favorites') }]}
        />
        {categories.length > 1 && (
          <Select
            aria-label={t('filter.category')}
            value={usableCategory}
            onChange={(e) => { setCategory(e.target.value); onClearSearch(); }}
            className="!h-11 !w-52 min-w-0"
          >
            <option value="">{t('filter.anyCategory')}</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        )}
        <div className="ml-auto min-w-0">{status}</div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 pt-3">
        {loading ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3" role="status" aria-busy="true">
            {Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}
          </div>
        ) : shown.length > 0 ? (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3">{shown.map(tile)}</ul>
        ) : searching ? (
          <EmptyState
            icon={SearchX}
            title={t('grid.noMatch', { query: query.trim() })}
            hint={t('grid.noMatchHint')}
            action={<Button size="lg" onClick={onClearSearch}>{t('grid.clearSearch')}</Button>}
          />
        ) : products.length === 0 ? (
          <EmptyState
            icon={Package}
            title={t('grid.noProducts')}
            hint={t('grid.noProductsHint')}
            action={onAddFirstProduct && <Button size="lg" variant="primary" onClick={onAddFirstProduct}>{t('grid.addProduct')}</Button>}
          />
        ) : (
          <EmptyState
            icon={Star}
            title={t(tab === 'favorites' ? 'grid.noFavorites' : 'grid.noneInCategory')}
            hint={tab === 'favorites' && canEdit ? t('grid.noFavoritesHint') : undefined}
            action={<Button size="lg" onClick={() => { setTab('all'); setCategory(''); }}>{t('grid.showAll')}</Button>}
          />
        )}
      </div>
    </div>
  );
};
