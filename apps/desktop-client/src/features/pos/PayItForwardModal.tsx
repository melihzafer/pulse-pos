import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { Gift } from 'lucide-react';
import { toast } from 'sonner';
import { db, useAuthStore, useCartStore, type PayItForwardItem, type Product } from '@pulse/core-logic';
import { Button, confirm, EmptyState, Modal, SearchInput, Segmented, SkeletonRows } from '../../components/ui';
import { formatDate, locale, money } from '../../lib/format';
import type { VariantMap } from './catalog';
import { useScanClaim } from './scanClaim';

interface PayItForwardModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: Product[];
  /** Products with variants cannot be bought as a gift: a gift does not record which variant */
  variants: VariantMap;
}

export const PayItForwardModal: React.FC<PayItForwardModalProps> = (props) =>
  props.isOpen ? <PayItForwardDialog {...props} /> : null;

type Mode = 'buy' | 'give';
const SHOWN = 60;
const ROW = 'flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left';

const PayItForwardDialog: React.FC<PayItForwardModalProps> = ({ onClose, products, variants }) => {
  const { t } = useTranslation('payment');
  const canSell = useAuthStore((s) => s.hasPermission('pos.sell'));
  const cart = useCartStore((s) => s.items);
  const [mode, setMode] = useState<Mode>('buy');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const waiting = useLiveQuery(
    () => db.pay_it_forward.where('status').equals('available').filter((item) => !('_deleted' in item && item._deleted)).sortBy('created_at'),
    []
  );

  useScanClaim(setSearch);

  const matches = (name: string) => name.toLocaleLowerCase(locale()).includes(search.trim().toLocaleLowerCase(locale()));
  const onSale = products.filter((p) => !('_deleted' in p && p._deleted));
  const found = onSale.filter((p) => !variants.has(p.id) && (matches(p.name) || p.barcode === search.trim()));

  // A gift in this cart or in a parked sale must not be given a second time
  const parked = useLiveQuery(async () => (await db.parked_sales.toArray()).flatMap((sale) => sale.items), []);
  const taken = new Set([...cart, ...(parked ?? [])].map((line) => line.redeemedFromPifId));
  const free = (waiting ?? []).filter((item) => !taken.has(item.id));
  const shelf = new Map<string, PayItForwardItem[]>();
  const held = (waiting ?? []).length > free.length;
  for (const item of free) {
    if (matches(item.product_name)) shelf.set(item.product_id, [...(shelf.get(item.product_id) ?? []), item]);
  }

  const add = async (product: Product, gift?: PayItForwardItem) => {
    if (!canSell || busy) return;
    setBusy(true);
    try {
      // Asked once per sale, like at the register: a restricted line in the cart was already confirmed
      if (product.age_restricted && !cart.some((line) => line.product.age_restricted)) {
        const ok = await confirm({
          title: t('pif.age.title'),
          message: t('pif.age.message', { name: product.name }),
          confirmLabel: t('pif.age.confirm'),
        });
        if (!ok) return;
      }
      const result = await useCartStore.getState().addToCart(
        product, 1, gift ? { redeemedFromPifId: gift.id, priceOverride: 0 } : { isPayItForward: true }
      );
      if (!result.added) return void toast.error(t('pif.noStock', { name: product.name }));
      toast.success(t(gift ? 'pif.given' : 'pif.bought', { name: product.name }));
      onClose();
    } catch (error) {
      console.error('Pay It Forward line was not added:', error);
      toast.error(t('pif.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      size="md"
      title={t('pif.title')}
      onClose={onClose}
      footer={<Button onClick={onClose}>{t('common.close', { ns: 'translation' })}</Button>}
    >
      <div className="space-y-3">
        <Segmented
          label={t('pif.modes')}
          size="lg"
          className="w-full"
          value={mode}
          onChange={(next: Mode) => {
            setMode(next);
            setSearch('');
          }}
          options={[
            { value: 'buy', label: t('pif.buy') },
            { value: 'give', label: t('pif.give'), count: free.length },
          ]}
        />
        <p className="text-sm text-ink-muted">{t(`pif.explain.${mode}`)}</p>
        <SearchInput
          data-autofocus
          value={search}
          onChange={setSearch}
          placeholder={mode === 'buy' ? t('pif.searchBuy') : t('pif.searchGive')}
        />

        <div className="h-[min(18rem,38vh)] overflow-y-auto rounded-lg border border-line">
          {mode === 'buy' ? (
            found.length === 0 ? (
              <EmptyState title={t('pif.noProducts')} />
            ) : (
              <ul className="divide-y divide-line">
                {found.slice(0, SHOWN).map((product) => (
                  <li key={product.id}>
                    <button type="button" disabled={!canSell || busy} onClick={() => void add(product)} className={`${ROW} hover:bg-surface-sunken focus-visible:outline-offset-[-2px] disabled:opacity-50`}>
                      <span className="min-w-0 flex-1 text-sm font-medium">{product.name}</span>
                      <span className="text-sm tabular-nums">{money(product.sale_price)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : waiting === undefined || parked === undefined ? (
            <SkeletonRows rows={4} />
          ) : shelf.size === 0 ? (
            free.length === 0
              ? <EmptyState icon={Gift} title={t('pif.shelfEmpty')} hint={t(held ? 'pif.heldHint' : 'pif.shelfEmptyHint')} />
              : <EmptyState title={t('pif.noShelfMatch')} />
          ) : (
            <ul className="divide-y divide-line">
              {[...shelf].map(([productId, gifts]) => {
                const product = onSale.find((p) => p.id === productId);
                return (
                  <li key={productId} className={ROW}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{gifts[0].product_name}</span>
                      <span className="block text-sm text-ink-muted">{t('pif.waiting', { count: gifts.length, date: formatDate(gifts[0].created_at) })}</span>
                    </span>
                    {product ? (
                      <Button disabled={!canSell || busy} onClick={() => void add(product, gifts[0])}>{t('pif.giveOne')}</Button>
                    ) : (
                      <span className="text-sm text-ink-faint">{t('pif.gone')}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
};
