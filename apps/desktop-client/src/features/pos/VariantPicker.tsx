import React from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore, type Product, type ProductVariant } from '@pulse/core-logic';
import { Modal } from '../../components/ui';
import { formatNumber, money } from '../../lib/format';

interface VariantPickerProps {
  /** The product to choose a variant of; null keeps the dialog closed */
  product: Product | null;
  variants: ProductVariant[];
  /** Pack size shown in the title when more than one unit is being added */
  packSize?: number;
  onPick: (variant: ProductVariant) => void;
  onClose: () => void;
}

export const VariantPicker: React.FC<VariantPickerProps> = ({ product, variants, packSize, onPick, onClose }) => {
  const { t } = useTranslation('pos');
  const allowOversell = useSettingsStore((s) => s.allowOversell);
  const firstAvailable = variants.find((v) => allowOversell || v.stock_quantity > 0);
  const title = !product ? '' : packSize && packSize > 1
    ? t('variant.titlePack', { name: product.name, n: formatNumber(packSize, 3) })
    : product.name;

  return (
    <Modal open={product !== null} onClose={onClose} title={title} description={t('variant.hint')} size="sm">
      <ul className="space-y-2">
        {variants.map((v) => (
          <li key={v.id}>
            <button
              type="button"
              data-autofocus={v.id === firstAvailable?.id || undefined}
              disabled={!allowOversell && v.stock_quantity <= 0}
              onClick={() => onPick(v)}
              className="flex min-h-14 w-full items-center justify-between gap-4 rounded-lg border border-line-strong px-4 py-2 text-left transition-colors hover:border-accent hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="min-w-0">
                <span className="block text-base font-medium">{v.name}</span>
                <span className="block text-sm text-ink-muted">
                  {v.stock_quantity > 0 ? t('tile.left', { count: v.stock_quantity, n: formatNumber(v.stock_quantity, 3) }) : t('tile.out')}
                </span>
              </span>
              <span className="shrink-0 text-lg font-semibold tabular-nums">{money(v.sale_price)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
};
