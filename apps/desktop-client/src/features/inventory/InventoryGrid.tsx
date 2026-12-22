import React, { useEffect, useRef, useState } from 'react';
import { History, Package, PackagePlus, Plus, SearchX, Star, Tags, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { logActivity, sumMoney, useAuthStore } from '@pulse/core-logic';
import { Badge, Button, Card, DataTable, EmptyState, IconButton, Page, SearchInput, Segmented, confirm, type Column } from '../../components/ui';
import { formatPercent, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { ProductModal } from './ProductModal';
import { StockAdjustmentModal } from './StockAdjustmentModal';
import { deleteProduct, quantityText, rangeText, useProductRows, type ProductRow } from './products/catalog';

type Filter = 'all' | 'low' | 'out';

export const InventoryGrid: React.FC<ScreenProps> = ({ onNavigate, params }) => {
  const { t } = useTranslation('products');
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const canCreate = hasPermission('inventory.create');
  const canEdit = hasPermission('inventory.edit');
  const canDelete = hasPermission('inventory.delete');
  const canAdjust = hasPermission('inventory.adjust');

  const rows = useProductRows();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>(params?.filter === 'low' || params?.filter === 'out' ? params.filter : 'all');
  const [editing, setEditing] = useState<{ id?: string; barcode?: string } | null>(() => {
    if (params?.new && canCreate) return {};
    return params?.id && canEdit ? { id: params.id } : null;
  });
  const [adjustingId, setAdjustingId] = useState(canAdjust ? params?.adjust : undefined);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => { search.current?.focus(); }, []);

  const all = rows ?? [];
  const needle = query.trim().toLowerCase();
  const found = all.filter(({ product, variants, extraBarcodes }) =>
    !needle ||
    [product.name, product.barcode, product.sku, ...extraBarcodes.map((b) => b.barcode), ...variants.flatMap((v) => [v.barcode, v.sku])]
      .some((text) => text?.toLowerCase().includes(needle)));
  const shown = found.filter((r) => (filter === 'low' ? r.low : filter === 'out' ? r.out : true));

  const atCost = sumMoney(all.map((r) => r.valueAtCost));
  const atPrice = sumMoney(all.map((r) => r.valueAtPrice));

  const editingRow = all.find((r) => r.product.id === editing?.id);
  const adjustingRow = all.find((r) => r.product.id === adjustingId);

  /** A scanned or typed code followed by Enter opens that product */
  const openMatch = () => {
    const exact = all.find(({ product, extraBarcodes, variants }) =>
      [product.barcode, product.sku, ...extraBarcodes.map((b) => b.barcode), ...variants.map((v) => v.barcode)]
        .some((code) => code?.toLowerCase() === needle));
    const match = exact ?? (shown.length === 1 ? shown[0] : undefined);
    if (needle && match && canEdit) {
      setEditing({ id: match.product.id });
      setQuery('');
    }
  };

  const remove = async ({ product, stock: sellable, unassigned }: ProductRow) => {
    const stock = sellable + unassigned;
    const ok = await confirm({
      title: t('delete.title', { name: product.name }),
      message: stock > 0 ? `${t('delete.stock', { quantity: quantityText(stock) })} ${t('delete.message')}` : t('delete.message'),
      confirmLabel: t('delete.confirm'),
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteProduct(product.id);
    } catch (error) {
      console.error('Product was not deleted:', error);
      toast.error(t('delete.failed', { name: product.name }));
      return;
    }
    await logActivity('delete', 'product', t('log.deleted', { name: product.name }), product.id);
    toast.success(t('delete.done', { name: product.name }));
  };

  const columns: Column<ProductRow>[] = [
    {
      key: 'name',
      header: t('col.name'),
      sortValue: (r) => r.product.name,
      cell: ({ product, variants }) => (
        <div className="min-w-[9rem]">
          <span className="flex items-center gap-1.5 font-medium">
            {product.name}
            {product.is_quick_key && <Star size={14} className="shrink-0 text-ink-faint" role="img" aria-label={t('row.favourite')} />}
            {product.age_restricted && <Badge>{t('badge.age')}</Badge>}
          </span>
          {variants.length > 0 && <span className="block text-ink-faint">{t('variantCount', { count: variants.length })}</span>}
        </div>
      ),
    },
    {
      key: 'barcode',
      header: t('col.barcode'),
      sortValue: (r) => r.product.barcode,
      cell: ({ product }) => <span className="font-mono text-ink-muted">{product.barcode || '–'}</span>,
    },
    {
      key: 'stock',
      header: t('col.stock'),
      align: 'right',
      sortValue: (r) => r.stock,
      cell: ({ stock, unassigned, low, out }) => (
        <>
          <span className="inline-flex items-center gap-2">
            {out ? <Badge tone="bad">{t('badge.out')}</Badge> : low && <Badge tone="warn">{t('badge.low')}</Badge>}
            {quantityText(stock)}
          </span>
          {unassigned > 0 && <span className="block whitespace-nowrap text-warn">{t('unassigned', { quantity: quantityText(unassigned) })}</span>}
        </>
      ),
    },
    ...(canEdit ? [{ key: 'cost', header: t('col.cost'), align: 'right' as const, sortValue: (r: ProductRow) => r.cost.min, cell: (r: ProductRow) => rangeText(r.cost, money) }] : []),
    { key: 'price', header: t('col.price'), align: 'right', sortValue: (r) => r.price.min, cell: (r) => rangeText(r.price, money) },
    ...(canEdit ? [{
      key: 'margin',
      header: t('col.margin'),
      align: 'right' as const,
      sortValue: (r: ProductRow) => r.margin?.min,
      cell: (r: ProductRow) => r.margin === undefined
        ? <span className="text-ink-faint">–</span>
        : <span className={r.margin.min < 0 ? 'text-bad' : undefined}>{rangeText(r.margin, formatPercent)}</span>,
    }] : []),
  ];

  const clearFilters = () => { setQuery(''); setFilter('all'); search.current?.focus(); };

  const empty = all.length === 0 ? (
    <EmptyState
      icon={Package}
      title={t('empty.title')}
      hint={t('empty.hint')}
      action={canCreate && <Button variant="primary" icon={Plus} onClick={() => setEditing({})}>{t('add')}</Button>}
    />
  ) : (
    <EmptyState
      icon={SearchX}
      title={t('noMatch.title')}
      hint={t('noMatch.hint')}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={clearFilters}>{t('noMatch.clear')}</Button>
          {canCreate && /^\d{6,}$/.test(needle) && found.length === 0 && (
            <Button variant="primary" icon={Plus} onClick={() => setEditing({ barcode: needle })}>{t('noMatch.addBarcode', { code: needle })}</Button>
          )}
        </div>
      }
    />
  );

  return (
    <Page
      title={t('title')}
      actions={canCreate && <Button variant="primary" icon={Plus} onClick={() => setEditing({})}>{t('add')}</Button>}
      toolbar={
        <>
          <SearchInput
            ref={search}
            value={query}
            onChange={setQuery}
            // Without preventDefault the same Enter would submit the dialog it opens
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); openMatch(); } }}
            placeholder={t('search')}
            className="w-80"
          />
          <Segmented<Filter>
            label={t('filter.label')}
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: t('filter.all'), count: found.length },
              { value: 'low', label: t('filter.low'), count: found.filter((r) => r.low).length },
              { value: 'out', label: t('filter.out'), count: found.filter((r) => r.out).length },
            ]}
          />
          {canEdit && all.length > 0 && (
            <p className="ml-auto text-sm tabular-nums text-ink-muted">{t('value', { cost: money(atCost), price: money(atPrice) })}</p>
          )}
        </>
      }
    >
      <Card padding="none" className="overflow-hidden">
        {/* Enter on a row opens a form dialog; the keypress must not reach it and save it at once */}
        <div onKeyDownCapture={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLTableRowElement) e.preventDefault(); }}>
          <DataTable
            caption={t('title')}
            columns={columns}
            rows={shown}
            rowKey={(r) => r.product.id}
            loading={!rows}
            empty={empty}
            initialSort={{ key: 'name' }}
            onRowClick={canEdit ? (r) => setEditing({ id: r.product.id }) : undefined}
            actions={(r) => (
              <>
                <IconButton size="sm" icon={canAdjust ? PackagePlus : History} label={t(canAdjust ? 'row.adjust' : 'row.history', { name: r.product.name })} onClick={() => setAdjustingId(r.product.id)} />
                <IconButton size="sm" icon={Tags} label={t('row.label', { name: r.product.name })} onClick={() => onNavigate('label-printing', { id: r.product.id })} />
                {canDelete && <IconButton size="sm" icon={Trash2} tone="danger" label={t('row.delete', { name: r.product.name })} onClick={() => void remove(r)} />}
              </>
            )}
          />
        </div>
      </Card>

      {editing && (!editing.id || editingRow) && (
        <ProductModal
          key={editing.id ?? 'new'}
          row={editingRow}
          initialBarcode={editing.barcode}
          onClose={() => { setEditing(null); search.current?.focus(); }}
          onAdjust={() => setAdjustingId(editing.id)}
          onVariants={() => onNavigate('variants', { id: editing.id ?? '' })}
        />
      )}

      <StockAdjustmentModal
        isOpen={Boolean(adjustingRow)}
        product={adjustingRow?.product}
        onClose={() => setAdjustingId(undefined)}
      />
    </Page>
  );
};
