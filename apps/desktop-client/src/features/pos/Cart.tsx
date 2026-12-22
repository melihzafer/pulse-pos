import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Heart, Minus, PauseCircle, Plus, ScanLine, Trash2, User, UserRound, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  eurToBgn, formatMoney, getUpsellProducts, sumMoney, useCartStore, useSettingsStore,
  type CartItem, type Product, type Promotion,
} from '@pulse/core-logic';
import { Button, IconButton } from '../../components/ui';
import { formatNumber, locale, money } from '../../lib/format';
import { feedback, undoMessage } from './notify';

interface CartProps {
  onPay: () => void;
  onPark: () => void;
  onShowParked: () => void;
  onPayItForward: () => void;
  onChooseCustomer: () => void;
  onViewCustomerProfile?: (customerId: string) => void;
  onAddProduct: (product: Product) => void;
  /** Products that can be suggested */
  products: Product[];
  promotions: Promotion[];
  parkedCount: number;
  canPark: boolean;
  canSell: boolean;
}

const lineName = (item: CartItem) => (item.variant ? `${item.product.name} (${item.variant.name})` : item.product.name);

/** The cart store merges two adds of the same article into one line only when neither is special */
const isPlain = (item: CartItem) =>
  !item.isPayItForward && !item.redeemedFromPifId && !item.giftCard && item.priceOverride === undefined;
const sameArticle = (a: CartItem, b: CartItem) => a.product.id === b.product.id && a.variant?.id === b.variant?.id;

/** Quantity that can be typed. Accepts grams (0.350) with a dot or a comma. */
const QuantityInput: React.FC<{ value: number; label: string; onCommit: (quantity: number) => void }> = ({ value, label, onCommit }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const clean = draft.trim().replace(',', '.');
    const next = Number(clean);
    if (clean !== '' && Number.isFinite(next) && next >= 0 && next !== value) onCommit(Math.round(next * 1000) / 1000);
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      value={draft ?? new Intl.NumberFormat(locale(), { maximumFractionDigits: 3, useGrouping: false }).format(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { commit(); e.currentTarget.blur(); }
        if (e.key === 'Escape') setDraft(null);
      }}
      className="field-control h-11 !w-14 !px-1 text-center !text-base font-semibold"
    />
  );
};

export const Cart: React.FC<CartProps> = ({
  onPay, onPark, onShowParked, onPayItForward, onChooseCustomer, onViewCustomerProfile, onAddProduct,
  products, promotions, parkedCount, canPark, canSell,
}) => {
  const { t } = useTranslation('pos');
  const { items, customer, removeFromCart, updateQuantity, clearCart, setItems, setCustomer, getTotal, getItemCount } = useCartStore();
  const dual = useSettingsStore((s) => s.enableDualCurrencyDisplay);
  const total = getTotal();
  const count = getItemCount();
  const discount = sumMoney(items.map((i) => i.discount ?? 0));
  const empty = items.length === 0;
  const suggestions = useMemo(() => getUpsellProducts(items, products), [items, products]);

  // Keep the line that was just added or raised in view, also in a long sale
  const list = useRef<HTMLDivElement>(null);
  const seen = useRef(new Map(items.map((i) => [i.id, i.quantity])));
  useEffect(() => {
    const changed = items.find((i) => i.quantity > (seen.current.get(i.id) ?? 0));
    seen.current = new Map(items.map((i) => [i.id, i.quantity]));
    if (changed) list.current?.querySelector(`[data-line="${changed.id}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [items]);

  const offerUndo = (message: string, undo: () => void) =>
    undoMessage.show('message', message, { duration: 8000, action: { label: t('cart.undo'), onClick: undo } });

  /** Puts a removed line back without ever going past the stock: the till may have added the article again since */
  const putBack = async (item: CartItem, index: number) => {
    const now = useCartStore.getState().items;
    const insert = (line: CartItem) => setItems([...now.slice(0, index), line, ...now.slice(index)]);
    // Neither of these takes anything from stock
    if (item.giftCard || item.redeemedFromPifId) {
      await insert(item);
      return;
    }
    const merged = isPlain(item) ? now.find((i) => isPlain(i) && sameArticle(i, item)) : undefined;
    // The line returns empty and is then raised, so the store's stock limit applies. Both calls are queued at once.
    if (!merged) void insert({ ...item, quantity: 0 });
    const before = merged?.quantity ?? 0;
    const wanted = Math.round((before + item.quantity) * 1000) / 1000;
    const got = await updateQuantity((merged ?? item).id, wanted);
    if (got >= wanted) return;
    const name = lineName(item);
    const n = formatNumber(got, 3);
    if (!got) {
      await removeFromCart(item.id);
      feedback.show('error', t('stock.none', { name }));
    } else {
      feedback.show('warning', t(got === before ? 'stock.allInCart' : 'stock.capped', { name, n }));
    }
  };

  const remove = (item: CartItem) => {
    const index = items.indexOf(item);
    void removeFromCart(item.id);
    offerUndo(t('cart.removed', { name: lineName(item) }), () => void putBack(item, index));
  };

  const clear = () => {
    const previous = { items, customer };
    clearCart();
    // Once something new is in the till it is the next customer's sale, and the old lines must not join it
    const stop = useCartStore.subscribe((state) => {
      if (state.items.length === 0 && !state.customer) return;
      stop();
      undoMessage.dismiss();
    });
    offerUndo(t('cart.cleared'), () => {
      stop();
      void setItems(previous.items);
      setCustomer(previous.customer);
    });
  };

  const changeQuantity = async (item: CartItem, quantity: number) => {
    if (!(quantity > 0)) {
      remove(item);
      return;
    }
    const got = await updateQuantity(item.id, quantity);
    if (got < quantity) {
      feedback.show('warning', t('stock.capped', { name: lineName(item), n: formatNumber(got, 3) }));
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 border-b border-line px-3 py-2">
        <div className="flex items-baseline justify-between gap-2 px-1">
          <h2 className="text-base font-semibold">{t('cart.title')}</h2>
          <p className="text-sm tabular-nums text-ink-muted" aria-live="polite">{t('cart.count', { count, n: formatNumber(count) })}</p>
        </div>
        <div className="mt-1 flex flex-wrap items-center">
          {canPark && (
            <Button variant="ghost" className="!h-11 !gap-1.5 !px-1.5" icon={PauseCircle} onClick={onShowParked} title={`${t('cart.parked')} (F7)`}>
              {t('cart.parked')}
              {parkedCount > 0 && <span className="rounded-md bg-accent-soft px-1.5 text-xs font-semibold tabular-nums text-accent-ink">{parkedCount}</span>}
            </Button>
          )}
          <Button variant="ghost" className="!h-11 !gap-1.5 !px-1.5" icon={Heart} onClick={onPayItForward} disabled={!canSell}>
            {t('cart.payItForward')}
          </Button>
          <Button variant="danger-ghost" className="ml-auto !h-11 !gap-1.5 !px-1.5" icon={Trash2} onClick={clear} disabled={empty}>
            {t('cart.clear')}
          </Button>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 border-b border-line px-3 py-2">
        {customer ? (
          <>
            <button
              type="button"
              onClick={onChooseCustomer}
              title={t('cart.changeCustomer')}
              className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-base font-medium hover:bg-surface-sunken"
            >
              <UserRound size={18} className="shrink-0 text-accent-ink" aria-hidden />
              <span className="truncate">{customer.name}</span>
            </button>
            {onViewCustomerProfile && (
              <Button variant="ghost" className="!h-11 !px-2" onClick={() => onViewCustomerProfile(customer.id)}>{t('cart.profile')}</Button>
            )}
            <IconButton icon={X} size="lg" className="!h-11 !w-11" label={t('cart.removeCustomer')} onClick={() => setCustomer(null)} />
          </>
        ) : (
          <Button className="!h-11 w-full !justify-start" icon={User} onClick={onChooseCustomer}>
            <span className="flex-1 text-left">{t('cart.chooseCustomer')}</span>
            <kbd className="font-sans text-xs text-ink-faint">F2</kbd>
          </Button>
        )}
      </div>

      <div ref={list} className="min-h-0 flex-1 overflow-y-auto">
        {empty ? (
          <div className="flex min-h-full flex-col items-center justify-center px-6 py-6 text-center">
            <ScanLine size={28} strokeWidth={1.5} className="mb-3 text-ink-faint" aria-hidden />
            <p className="font-medium">{t('cart.emptyTitle')}</p>
            <ul className="mt-2 space-y-1 text-sm text-ink-muted">
              <li>{t('cart.emptyScan')}</li>
              <li>{t('cart.emptyTap')}</li>
              <li>{t('cart.emptySearch')}</li>
            </ul>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {items.map((item) => {
              const fixed = Boolean(item.giftCard || item.redeemedFromPifId);
              const name = lineName(item);
              const promo = item.discount ? promotions.find((p) => p.id === item.appliedPromotionId)?.name ?? t('cart.discount') : undefined;
              return (
                <li key={item.id} data-line={item.id} className="px-3 py-1">
                  <div className="flex items-baseline justify-between gap-3 px-1">
                    <p className="flex min-w-0 text-base font-medium leading-5" title={name}>
                      <span className="truncate">{item.product.name}</span>
                      {item.variant && <span className="ml-1 max-w-[50%] shrink-0 truncate">({item.variant.name})</span>}
                    </p>
                    <p className="shrink-0 text-base font-semibold leading-5 tabular-nums">{money(item.subtotal)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {fixed ? (
                      !item.giftCard && (
                        <p className="shrink-0 px-1 text-sm tabular-nums text-ink-muted">{t('cart.quantityFixed', { n: formatNumber(item.quantity, 3) })}</p>
                      )
                    ) : (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button className="!h-11 !w-11 !px-0" aria-label={t('cart.decrease', { name })} onClick={() => void changeQuantity(item, item.quantity - 1)}>
                          <Minus size={18} aria-hidden />
                        </Button>
                        <QuantityInput value={item.quantity} label={t('cart.quantity', { name })} onCommit={(next) => void changeQuantity(item, next)} />
                        <Button className="!h-11 !w-11 !px-0" aria-label={t('cart.increase', { name })} onClick={() => void changeQuantity(item, item.quantity + 1)}>
                          <Plus size={18} aria-hidden />
                        </Button>
                      </div>
                    )}
                    <div className="min-w-0 flex-1 text-sm leading-5 text-ink-muted">
                      {!item.giftCard && (
                        <p className="truncate tabular-nums">{t('cart.each', { price: money(item.priceOverride ?? item.product.sale_price) })}</p>
                      )}
                      {item.isPayItForward && <p className="truncate text-accent-ink" title={t('cart.donation')}>{t('cart.donation')}</p>}
                      {item.redeemedFromPifId && <p className="truncate text-accent-ink" title={t('cart.freeGift')}>{t('cart.freeGift')}</p>}
                      {promo && (
                        <p className="flex min-w-0 gap-2 text-good" title={promo}>
                          {/* The narrow cart has room for the amount only */}
                          <span className="sr-only min-[1200px]:not-sr-only min-[1200px]:truncate">{promo}</span>
                          <span className="shrink-0 tabular-nums">−{money(item.discount)}</span>
                        </p>
                      )}
                    </div>
                    <IconButton icon={Trash2} tone="danger" size="lg" className="!h-11 !w-11" label={t('cart.remove', { name })} onClick={() => remove(item)} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {/* Inside the scrolling list, so suggestions never push the lines or the total away */}
        {suggestions.length > 0 && canSell && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2">
            <p className="w-full text-sm text-ink-faint">{t('cart.suggestions')}</p>
            {suggestions.map((product) => (
              <Button key={product.id} className="!h-11" icon={Plus} onClick={() => onAddProduct(product)}>
                <span className="max-w-32 truncate">{product.name}</span>
                <span className="tabular-nums text-ink-muted">{money(product.sale_price)}</span>
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-line bg-surface p-3">
        {discount > 0 && (
          <div className="flex justify-between px-1 text-sm text-good">
            <span>{t('cart.youSave')}</span>
            <span className="tabular-nums">−{money(discount)}</span>
          </div>
        )}
        <div className="mb-2 flex items-start justify-between gap-3 px-1">
          <span className="pt-1 text-base font-medium">{t('cart.total')}</span>
          <div className="text-right">
            <p className="text-3xl font-semibold leading-tight tabular-nums">{money(total)}</p>
            {dual && <p className="text-sm tabular-nums text-ink-muted">{formatMoney(eurToBgn(total), 'BGN')}</p>}
          </div>
        </div>
        <div className="flex gap-2">
          {canPark && (
            <Button size="xl" className="!px-3 !text-base" disabled={empty} onClick={onPark}>
              {t('cart.park')}
              <kbd className="font-sans text-xs text-ink-faint">F4</kbd>
            </Button>
          )}
          <Button size="xl" variant="primary" className="min-w-0 flex-1" disabled={empty || !canSell} onClick={onPay}>
            {t('cart.pay')}
            <kbd className="rounded border border-white/40 px-1.5 font-sans text-xs">F9</kbd>
          </Button>
        </div>
      </div>
    </div>
  );
};
