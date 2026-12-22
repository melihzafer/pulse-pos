import React, { useState, useMemo, useEffect } from 'react';
import { Plus, Minus, Trash2, Clock, PauseCircle, User, Sparkles, Heart, Tag, Eye } from 'lucide-react';
import {
  useCartStore,
  formatCurrency,
  ParkedSale,
  Product,
  getUpsellProducts,
  useSettingsStore,
  eurToBgn,
  formatMoney,
} from '@pulse/core-logic';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { ParkedSalesModal } from './ParkedSalesModal';
import { CustomerModal } from './CustomerModal';
import { PayItForwardModal } from './PayItForwardModal';

interface CartProps {
  onPay?: () => void;
  products: Product[];
  onViewCustomerProfile?: (customerId: string) => void;
}

export const Cart: React.FC<CartProps> = ({ onPay, products, onViewCustomerProfile }) => {
  const { t } = useTranslation();
  const { items, removeFromCart, updateQuantity, clearCart, getTotal, getItemCount, parkOrder, restoreOrder, customer, addToCart } = useCartStore();
  const { enableDualCurrencyDisplay } = useSettingsStore();
  const [showParkedSales, setShowParkedSales] = useState(false);
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [showPifModal, setShowPifModal] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // F7 to open Held Sales
      if (e.key === 'F7') {
        e.preventDefault();
        setShowParkedSales(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const total = getTotal();
  const itemCount = getItemCount();

  const upsellSuggestions = useMemo(() => {
    return getUpsellProducts(items, products);
  }, [items, products]);

  const handlePark = async () => {
    await parkOrder();
  };

  const handleRestore = async (sale: ParkedSale) => {
    await restoreOrder(sale);
    setShowParkedSales(false);
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between mb-3 pb-2 border-b border-gray-200 dark:border-zinc-700">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white">
          {t('cart.title')} ({itemCount} {itemCount === 1 ? t('cart.item_one') : t('cart.item_other')})
        </h2>
        <div className="flex gap-3">
          <button
            onClick={() => setShowPifModal(true)}
            className="text-sm text-pink-500 hover:text-pink-600 dark:text-pink-400 dark:hover:text-pink-300 transition-colors flex items-center gap-1"
            title={t('pif.title', 'Pay It Forward')}
            aria-label="Pay it forward"
          >
            <Heart size={18} />
          </button>
          <button
            onClick={() => setShowCustomerModal(true)}
            className={clsx(
              "text-sm transition-colors flex items-center gap-1",
              customer ? "text-green-600 dark:text-green-400" : "text-gray-500 hover:text-gray-600 dark:text-zinc-400"
            )}
            title={customer ? customer.name : t('customer.select')}
            aria-label="Select customer"
          >
            <User size={18} />
            {customer && <span className="max-w-[80px] truncate">{customer.name}</span>}
          </button>
          {customer && onViewCustomerProfile && (
            <button
              onClick={() => onViewCustomerProfile(customer.id)}
              className="text-sm text-blue-500 hover:text-blue-600 dark:text-blue-400 dark:hover:text-blue-300 transition-colors"
              title={t('customer.viewProfile', 'View Profile')}
              aria-label="View customer profile"
            >
              <Eye size={18} />
            </button>
          )}
          <button
            onClick={() => setShowParkedSales(true)}
            className="text-sm text-blue-500 hover:text-blue-600 dark:text-blue-400 dark:hover:text-blue-300 transition-colors flex items-center gap-1"
            title={t('pos.parkedSales')}
            aria-label="Held sales"
          >
            <Clock size={18} />
          </button>
          {items.length > 0 && (
            <button
              onClick={clearCart}
              className="text-sm text-red-500 hover:text-red-600 dark:text-red-400 dark:hover:text-red-300 transition-colors flex items-center gap-1"
              aria-label="Clear cart"
            >
              <Trash2 size={18} />
            </button>
          )}
        </div>
      </div>

      {/* Cart Items */}
      <div className="flex-1 overflow-y-auto scrollbar-thin space-y-2 mb-3">
        {items.length === 0 ? (
          <div className="flex items-center justify-center h-full">
            <p className="text-gray-400 dark:text-zinc-500">{t('cart.empty')}</p>
          </div>
        ) : (
          items.map((item) => (
            <div key={item.id} className="glass-panel p-3 rounded-lg hover:border-gray-300 dark:hover:border-zinc-600 transition-colors">
              <div className="flex justify-between items-start mb-2">
                <div className="flex-1">
                  <h3 className="font-semibold text-gray-900 dark:text-white">{item.product.name}</h3>
                  {item.appliedPromotionId && item.discount && item.discount > 0 && (
                    <div className="flex items-center gap-1 mt-1">
                      <Tag size={14} className="text-green-500" />
                      <span className="text-xs font-medium text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-900/20 px-2 py-0.5 rounded-full">
                        {t('cart.promoApplied', 'Promo Applied')}
                      </span>
                    </div>
                  )}
                </div>
                <button
                  onClick={() => removeFromCart(item.id)}
                  className="text-red-500 hover:text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:text-red-300 dark:hover:bg-red-900/20 transition-all ml-2 p-1 rounded-lg"
                  aria-label="Remove item"
                >
                  <Trash2 size={18} />
                </button>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => updateQuantity(item.id, item.quantity - 1)}
                    className="w-8 h-8 flex items-center justify-center bg-gray-100 hover:bg-gray-200 dark:bg-zinc-700 dark:hover:bg-zinc-600 rounded-lg transition-colors text-gray-700 dark:text-white"
                    aria-label="Decrease quantity"
                  >
                    <Minus size={16} />
                  </button>
                  <span className="font-mono tabular-nums font-bold text-gray-900 dark:text-white w-12 text-center">{item.quantity}</span>
                  <button
                    onClick={() => updateQuantity(item.id, item.quantity + 1)}
                    className="w-8 h-8 flex items-center justify-center bg-gray-100 hover:bg-gray-200 dark:bg-zinc-700 dark:hover:bg-zinc-600 rounded-lg transition-colors text-gray-700 dark:text-white"
                    disabled={item.quantity >= item.product.stock_quantity}
                    aria-label="Increase quantity"
                  >
                    <Plus size={16} />
                  </button>
                </div>
                <div className="text-right">
                  <p className="text-xs text-gray-500 dark:text-zinc-400 tabular-nums">
                    {formatCurrency(item.product.sale_price)} × {item.quantity}
                  </p>
                  {item.discount && item.discount > 0 && (
                    <p className="text-xs text-red-500 font-medium tabular-nums">
                      -{formatCurrency(item.discount)}
                    </p>
                  )}
                  <p className="font-mono tabular-nums font-bold text-blue-600 dark:text-blue-400">{formatCurrency(item.subtotal)}</p>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Upsell Suggestions */}
      {upsellSuggestions.length > 0 && (
        <div className="mb-3 p-2 bg-blue-50 dark:bg-blue-900/20 rounded-lg border border-blue-100 dark:border-blue-800">
          <div className="flex items-center gap-2 mb-1.5 text-blue-700 dark:text-blue-300">
            <Sparkles size={16} />
            <span className="text-sm font-semibold">{t('cart.suggestions')}</span>
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {upsellSuggestions.map(product => (
              <button
                key={product.id}
                onClick={() => addToCart(product, 1)}
                className="flex-shrink-0 flex items-center gap-2 bg-white dark:bg-zinc-800 p-2 rounded-lg border border-blue-100 dark:border-blue-800 hover:border-blue-300 dark:hover:border-blue-600 transition-colors text-left"
              >
                <div className="w-8 h-8 bg-gray-100 dark:bg-zinc-700 rounded-md flex items-center justify-center text-xs">
                  {product.name.substring(0, 2).toUpperCase()}
                </div>
                <div>
                  <div className="text-xs font-medium text-gray-900 dark:text-white truncate max-w-[80px]">
                    {product.name}
                  </div>
                  <div className="text-xs text-blue-600 dark:text-blue-400 font-mono">
                    {formatCurrency(product.sale_price)}
                  </div>
                </div>
                <div className="w-6 h-6 bg-blue-100 dark:bg-blue-900/50 rounded-full flex items-center justify-center text-blue-600 dark:text-blue-400">
                  <Plus size={14} />
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Total & Pay Button */}
      <div className="glass-panel p-3 rounded-lg">
        <div className="flex justify-between items-center mb-3 pb-2 border-b border-gray-200 dark:border-zinc-700">

          <span className="text-base text-gray-600 dark:text-zinc-300 font-medium">{t('cart.total')}</span>
          <div className="text-right">
            <div className="text-xl font-mono tabular-nums font-bold text-gray-900 dark:text-white">
              {formatMoney(total, 'EUR')}
            </div>
            {enableDualCurrencyDisplay && (
              <div className="text-sm font-mono tabular-nums text-gray-500 dark:text-zinc-400">
                {formatMoney(eurToBgn(total), 'BGN')}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-4 gap-2">
          <button
            disabled={items.length === 0}
            onClick={handlePark}
            className={clsx(
              "col-span-1 py-3 rounded-lg font-bold text-lg transition-colors flex items-center justify-center",
              items.length === 0
                ? "bg-gray-100 text-gray-400 dark:bg-zinc-700 dark:text-zinc-500 cursor-not-allowed"
                : "bg-gray-100 text-gray-700 dark:bg-zinc-700 dark:text-zinc-200 hover:bg-gray-200 dark:hover:bg-zinc-600"
            )}
            title={t('pos.parkOrder')}
            aria-label="Park order"
          >
            <PauseCircle size={24} />
          </button>
          <button
            disabled={items.length === 0}
            onClick={onPay}
            className={clsx(
              "col-span-3 py-3 rounded-lg font-bold text-lg transition-colors",
              items.length === 0
                ? "bg-gray-200 text-gray-500 dark:bg-zinc-700 dark:text-zinc-500 cursor-not-allowed"
                : "bg-blue-600 hover:bg-blue-700 text-white"
            )}
          >
            {t('cart.pay')} {formatMoney(total, 'EUR')}
          </button>
        </div>
      </div>

      <ParkedSalesModal
        isOpen={showParkedSales}
        onClose={() => setShowParkedSales(false)}
        onRestore={handleRestore}
      />

      <CustomerModal
        isOpen={showCustomerModal}
        onClose={() => setShowCustomerModal(false)}
      />

      <PayItForwardModal
        isOpen={showPifModal}
        onClose={() => setShowPifModal(false)}
        products={products}
      />
    </div>
  );
};
