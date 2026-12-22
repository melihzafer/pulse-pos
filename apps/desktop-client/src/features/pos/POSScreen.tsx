import React, { useEffect, useRef, useState } from 'react';
import { HelpCircle, Gift, Monitor, Wallet, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db, DrawerService, logActivity, MarketService, SalesService, useAuthStore, useCartStore, usePerson, useSettingsStore,
  type CompletedSale, type ParkedSale, type Product, type ProductVariant, type SalePayment, type ScannedItemResult,
} from '@pulse/core-logic';
import { askText, Button, confirm, IconButton, isModalOpen, SearchInput } from '../../components/ui';
import { ConnectionStatus } from '../../components/common/ConnectionStatus';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { formatNumber, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { sendNotification } from '../../utils/notifications';
import { announcePayment, startDisplayFeed } from '../customer-display/displayChannel';
import { Cart } from './Cart';
import { searchProducts, useRegisterProducts, useRunningPromotions } from './catalog';
import { CustomerModal } from './CustomerModal';
import { feedback, undoMessage } from './notify';
import { ParkedSalesModal } from './ParkedSalesModal';
import { PayItForwardModal } from './PayItForwardModal';
import { PaymentModal } from './PaymentModal';
import { ProductGrid } from './ProductGrid';
import { ReceiptModal } from './ReceiptModal';
import { SellGiftCardModal } from './SellGiftCardModal';
import { ShiftModal } from './ShiftModal';
import { ShortcutsHelpModal } from './ShortcutsHelpModal';
import { VariantPicker } from './VariantPicker';

const marketService = new MarketService();

type Dialog = 'payment' | 'customer' | 'parked' | 'help' | 'shift' | 'giftCard' | 'payItForward';

interface AddRequest {
  quantity?: number;
  variant?: ProductVariant;
  priceOverride?: number;
  /** Say what was added, for adds the cashier did not tap */
  announce?: boolean;
}

const TopButton: React.FC<{ icon: LucideIcon; label: string; onClick: () => void }> = ({ icon, label, onClick }) => (
  <Button size="lg" icon={icon} onClick={onClick} title={label} aria-label={label} className="!px-3">
    <span className="hidden min-[1500px]:inline">{label}</span>
  </Button>
);

export const POSScreen: React.FC<ScreenProps> = ({ onNavigate, params }) => {
  const { t } = useTranslation('pos');
  const { workspaceId, locationId, enableShifts } = useSettingsStore();
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const person = usePerson();
  const canSell = hasPermission('pos.sell');
  const canPark = hasPermission('pos.park_sale');

  const items = useCartStore((s) => s.items);
  const customer = useCartStore((s) => s.customer);
  const { products, variants, loading } = useRegisterProducts(workspaceId);
  const promotions = useRunningPromotions();
  const parkedCount = useLiveQuery(() => db.parked_sales.count(), []) ?? 0;
  // undefined while loading, null when there is no open shift
  const openShift = useLiveQuery(async () => (await DrawerService.getOpenShift(workspaceId)) ?? null, [workspaceId]);

  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [choosing, setChoosing] = useState<{ product: Product; request: AddRequest } | null>(null);
  const [saleId, setSaleId] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const ageCheck = useRef<Promise<boolean> | null>(null);
  const saving = useRef<Promise<CompletedSale> | null>(null);
  const close = () => setDialog(null);

  useEffect(() => startDisplayFeed(), []);

  useEffect(() => {
    if (params?.giftCard === '1') setDialog('giftCard');
    else if (params?.shift === '1') setDialog('shift');
  }, [params]);

  // The age is confirmed once per sale
  useEffect(() => {
    if (items.length === 0) ageCheck.current = null;
  }, [items.length]);

  // Prices follow promotions that start or end while lines are in the cart. Setting a line
  // to the quantity it already has reprices the whole cart without racing other changes.
  const runningKey = promotions.map((p) => p.id).join();
  useEffect(() => {
    const { items: lines, updateQuantity } = useCartStore.getState();
    const line = lines.find((i) => !i.giftCard && !i.redeemedFromPifId);
    if (line) void updateQuantity(line.id, line.quantity);
  }, [runningKey]);

  const confirmAge = async (product: Product) => {
    ageCheck.current ??= confirm({
      title: t('age.title'),
      message: t('age.message', { name: product.name }),
      confirmLabel: t('age.confirm'),
    });
    const ok = await ageCheck.current;
    if (!ok) ageCheck.current = null;
    return ok;
  };

  const add = async (product: Product, request: AddRequest = {}) => {
    if (!canSell) return;
    const { quantity = 1, variant, priceOverride, announce } = request;
    if (!variant && variants.has(product.id)) {
      setChoosing({ product, request });
      return;
    }
    const name = variant ? `${product.name} (${variant.name})` : product.name;
    try {
      if (product.age_restricted && !(await confirmAge(product))) return;
      const result = await useCartStore.getState().addToCart(product, quantity, { variant, priceOverride });
      const available = formatNumber(result.available ?? 0, 3);
      if (!result.added) {
        feedback.show('error', result.available ? t('stock.allInCart', { name, n: available }) : t('stock.none', { name }));
      } else if (result.available !== undefined) {
        feedback.show('warning', t('stock.capped', { name, n: available }));
      } else if (announce) {
        feedback.show('success', t('add.done', { name: quantity === 1 ? name : `${formatNumber(quantity, 3)} × ${name}` }));
      }
    } catch (error) {
      console.error('Product was not added:', error);
      feedback.show('error', t('add.failed', { name }));
    }
  };

  const addFound = (found: ScannedItemResult) =>
    add(found.product, { quantity: found.quantity, variant: found.variant, priceOverride: found.priceOverride, announce: true });

  useBarcodeScanner({
    onScan: (code, { blocked }) => {
      if (blocked || dialog !== null) {
        feedback.show('warning', t('add.blocked'));
        return;
      }
      void marketService.findProduct(code).then(
        (found) => {
          if (!found) {
            feedback.show('error', t('add.unknownCode', { code }));
            return;
          }
          setQuery('');
          return addFound(found);
        },
        (error) => {
          console.error('Barcode lookup failed:', error);
          feedback.show('error', t('add.lookupFailed'));
        }
      );
    },
  });

  /** Enter in the search field. Adds only when it is certain which product is meant. */
  const submitSearch = async () => {
    const text = query.trim();
    if (!text) return;
    const sku = text.toLowerCase();
    const bySku = products.find((p) => p.sku?.toLowerCase() === sku);
    const variantSku = [...variants.values()].flat().find((v) => v.sku?.toLowerCase() === sku);
    const parent = variantSku && products.find((p) => p.id === variantSku.product_id);
    const found: ScannedItemResult | null = (await marketService.findProduct(text))
      ?? (bySku ? { product: bySku, quantity: 1 } : parent ? { product: parent, variant: variantSku, quantity: 1 } : null);
    // A long number is a code: a part of another product's barcode must not count
    const matches = found || /^\d{6,}$/.test(text) ? [] : searchProducts(products, variants, text);
    if (found) {
      setQuery('');
      await addFound(found);
    } else if (matches.length === 1) {
      setQuery('');
      await add(matches[0], { announce: true });
    } else if (matches.length > 1) {
      feedback.show('warning', t('add.several', { count: matches.length }));
    } else {
      feedback.show('error', t('add.noMatch', { query: text }));
    }
  };

  const pay = () => {
    if (!canSell || useCartStore.getState().items.length === 0) return;
    setDialog('payment');
  };

  const park = async () => {
    if (!canPark || useCartStore.getState().items.length === 0) return;
    const note = await askText({
      title: t('park.title'),
      message: t('park.message'),
      label: t('park.note'),
      confirmLabel: t('park.confirm'),
    });
    if (note === null) return;
    const total = money(useCartStore.getState().getTotal());
    try {
      if (!(await useCartStore.getState().parkOrder(note || undefined, person?.id))) return;
    } catch (error) {
      console.error('Sale was not parked:', error);
      feedback.show('error', t('park.failed'));
      return;
    }
    undoMessage.dismiss();
    feedback.show('success', t('park.done', { total }));
    void logActivity('create', 'parked_sale', `Parked a sale of ${total}${note ? `: ${note}` : ''}`);
  };

  const restore = async (parked: ParkedSale) => {
    const hadLines = useCartStore.getState().items.length > 0;
    try {
      const short = await useCartStore.getState().restoreOrder(parked);
      if (short.length) feedback.show('error', t('parked.short', { names: short.join(', ') }));
    } catch (error) {
      console.error('Parked sale was not restored:', error);
      feedback.show('error', t('parked.restoreFailed'));
      return;
    }
    // Another customer now: only a restored sale that already holds such a line has been checked
    ageCheck.current = parked.items.some((i) => i.product.age_restricted) ? Promise.resolve(true) : null;
    close();
    undoMessage.dismiss();
    feedback.show('success', t(hadLines ? 'parked.swapped' : 'parked.restored'));
  };

  const storeSale = async (input: { payments: SalePayment[]; cashTendered?: number }) => {
    const cart = useCartStore.getState();
    const completed = await SalesService.completeSale({
      workspaceId,
      locationId,
      items: cart.items,
      payments: input.payments,
      cashTendered: input.cashTendered,
      userId: person?.id,
      customerId: cart.customer?.id,
    });

    // The sale is stored. Nothing below may turn it into a failure.
    const { sale, stock } = completed;
    useCartStore.getState().clearCart();
    undoMessage.dismiss();
    setDialog(null);
    setSaleId(sale.id);
    setQuery('');
    try {
      announcePayment({ total: sale.total_amount, change: sale.change_given ?? 0 });
      const { notifications } = useSettingsStore.getState();
      if (sale.total_amount > notifications.highValueThreshold) {
        sendNotification({
          title: t('notify.highValueTitle'),
          message: t('notify.highValue', { amount: money(sale.total_amount) }),
          type: 'info',
          category: 'highValueSale',
        });
      }
      for (const { name, quantity } of stock) {
        if (quantity > notifications.lowStockThreshold) continue;
        sendNotification({
          title: t('notify.lowStockTitle'),
          message: t('notify.lowStock', { name, n: formatNumber(quantity, 3) }),
          type: 'warning',
          category: 'lowStock',
        });
      }
    } catch (error) {
      console.error('Sale notifications failed:', error);
    }
    void logActivity('create', 'sale', `Sale ${sale.receipt_number ?? ''} of ${money(sale.total_amount)}`, sale.id);
    return completed;
  };

  /** A second call while the first is saving gets the same sale, never a second one */
  const completeSale = (input: { payments: SalePayment[]; cashTendered?: number }) => {
    saving.current ??= storeSale(input).finally(() => { saving.current = null; });
    return saving.current;
  };

  const openCustomerDisplay = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('mode', 'customer-display');
    window.open(url.toString(), 'CustomerDisplay', 'width=900,height=650,menubar=no,toolbar=no');
  };

  const focusSearch = () => {
    search.current?.focus();
    search.current?.select();
  };

  // Re-attached on every render, so the actions always see current state
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (dialog !== null || isModalOpen() || e.ctrlKey || e.altKey || e.metaKey) return;
      const field = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      const actions: Record<string, () => void> = {
        F1: focusSearch,
        F2: () => setDialog('customer'),
        F4: () => void park(),
        F5: pay,
        F6: () => void park(),
        F7: () => { if (canPark) setDialog('parked'); },
        F9: pay,
      };
      // In the empty search field a question mark asks for help too
      if (e.key === '?' && (!field || (e.target === search.current && !query))) actions['?'] = () => setDialog('help');
      const action = actions[e.key];
      if (!action) return;
      e.preventDefault();
      if (!e.repeat) action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div className="flex h-full min-h-0">
      <h1 className="sr-only">{t('title')}</h1>
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="shrink-0 space-y-3 border-b border-line bg-surface p-4 pb-3">
          <div className="flex items-center gap-2">
            <SearchInput
              ref={search}
              autoFocus
              value={query}
              onChange={setQuery}
              placeholder={t('search.placeholder')}
              className="flex-1 [&_input:placeholder-shown]:pr-2 [&_input]:h-12 [&_input]:text-base"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitSearch();
                if (e.key === 'Escape') setQuery('');
              }}
            />
            {enableShifts && <TopButton icon={Wallet} label={t('top.shift')} onClick={() => setDialog('shift')} />}
            {canSell && <TopButton icon={Gift} label={t('top.giftCard')} onClick={() => setDialog('giftCard')} />}
            <TopButton icon={Monitor} label={t('top.display')} onClick={openCustomerDisplay} />
            <IconButton icon={HelpCircle} size="lg" label={t('top.shortcuts')} onClick={() => setDialog('help')} />
          </div>
          {enableShifts && openShift === null && (
            <div className="flex items-center justify-between gap-3 rounded-lg bg-surface-sunken py-1.5 pl-3 pr-1.5">
              <p className="text-sm text-ink-muted">{t('shiftNotice.text')}</p>
              <Button className="!h-11" onClick={() => setDialog('shift')}>{t('shiftNotice.open')}</Button>
            </div>
          )}
        </div>

        <ProductGrid
          products={products}
          variants={variants}
          promotions={promotions}
          loading={loading}
          query={query}
          onClearSearch={() => setQuery('')}
          onProductClick={(product) => void add(product)}
          onAddFirstProduct={hasPermission('inventory.view') && hasPermission('inventory.create') ? () => onNavigate('inventory', { new: '1' }) : undefined}
          status={<ConnectionStatus />}
        />
      </section>

      <aside className="w-[340px] shrink-0 border-l border-line bg-surface min-[1200px]:w-[380px]">
        <Cart
          products={products.filter((p) => !variants.has(p.id))}
          promotions={promotions}
          parkedCount={parkedCount}
          canPark={canPark}
          canSell={canSell}
          onPay={pay}
          onPark={() => void park()}
          onShowParked={() => setDialog('parked')}
          onPayItForward={() => setDialog('payItForward')}
          onChooseCustomer={() => setDialog('customer')}
          onViewCustomerProfile={hasPermission('customers.view') ? (id) => onNavigate('customers', { id }) : undefined}
          onAddProduct={(product) => void add(product)}
        />
      </aside>

      <VariantPicker
        product={choosing?.product ?? null}
        variants={choosing ? variants.get(choosing.product.id) ?? [] : []}
        packSize={choosing && (choosing.request.quantity ?? 1) > 1 ? choosing.request.quantity : undefined}
        onClose={() => setChoosing(null)}
        onPick={(variant) => {
          const choice = choosing;
          setChoosing(null);
          if (choice) void add(choice.product, { ...choice.request, variant });
        }}
      />
      <PaymentModal
        isOpen={dialog === 'payment'}
        onClose={close}
        total={useCartStore.getState().getTotal()}
        items={items}
        onPay={completeSale}
      />
      <ReceiptModal saleId={saleId} onClose={() => setSaleId(null)} />
      <ShiftModal isOpen={dialog === 'shift'} onClose={close} />
      <CustomerModal
        isOpen={dialog === 'customer'}
        onClose={close}
        onViewProfile={(id) => { close(); onNavigate('customers', { id }); }}
      />
      <SellGiftCardModal isOpen={dialog === 'giftCard'} onClose={close} />
      <PayItForwardModal isOpen={dialog === 'payItForward'} onClose={close} products={products} variants={variants} />
      <ParkedSalesModal isOpen={dialog === 'parked'} onClose={close} onRestore={restore} />
      <ShortcutsHelpModal isOpen={dialog === 'help'} onClose={close} />
      {/* Read by screen readers when a customer is attached */}
      <p className="sr-only" aria-live="polite">{customer?.name}</p>
    </div>
  );
};
