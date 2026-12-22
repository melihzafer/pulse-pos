import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { Boxes, History, PackagePlus, SearchX, Trash2 } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { BatchService, daysToExpiry, db, expiryDay, useSettingsStore, usePerson } from '@pulse/core-logic';
import { Button, Card, DataTable, EmptyState, IconButton, Page, SearchInput, Segmented, type Column } from '../../components/ui';
import { formatDate, money } from '../../lib/format';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { usePermission } from '../../hooks/usePermission';
import { quantityText } from './products/catalog';
import { BatchHistoryDialog, ReceiveBatchDialog, WriteOffDialog, type BatchRow, type Scan } from './stock-control/BatchDialogs';

type Filter = 'all' | 'soon' | 'expired' | 'used';

const SOON_DAYS = 30;

const inStock = ({ batch }: BatchRow) => batch.quantity > 0 && !batch.is_depleted;
const MATCHES: Record<Filter, (row: BatchRow) => boolean> = {
  all: inStock,
  soon: (r) => inStock(r) && r.days !== undefined && r.days >= 0 && r.days <= SOON_DAYS,
  expired: (r) => inStock(r) && r.days !== undefined && r.days < 0,
  used: (r) => !inStock(r),
};

export function BatchTrackingScreen() {
  const { t } = useTranslation('stock');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const locationId = useSettingsStore((s) => s.locationId) || undefined;
  const person = usePerson();
  const canAdjust = usePermission('inventory.adjust');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [receiving, setReceiving] = useState(false);
  const [scan, setScan] = useState<Scan>();
  const [writingOff, setWritingOff] = useState<BatchRow>();
  const [viewing, setViewing] = useState<BatchRow>();

  // Sales skip batches flagged as expired, so the flag is brought up to date on every visit
  useEffect(() => {
    BatchService.markExpiredBatches(workspaceId).catch((error) => console.error('Expired batches were not marked:', error));
  }, [workspaceId]);

  const data = useLiveQuery(async () => {
    const [batches, products, suppliers, barcodes] = await Promise.all([
      db.product_batches.where('workspace_id').equals(workspaceId).filter((b) => !b._deleted).toArray(),
      db.products.filter((p) => !p._deleted).toArray(),
      db.suppliers.toArray(),
      db.product_barcodes.filter((b) => !b._deleted).toArray(),
    ]);
    const byId = new Map(products.map((p) => [p.id, p]));
    const supplierNames = new Map(suppliers.map((s) => [s.id, s.name]));
    const rows = batches.flatMap((batch): BatchRow[] => {
      const product = byId.get(batch.product_id);
      if (!product) return [];
      return [{
        batch,
        product,
        supplier: batch.supplier_id ? supplierNames.get(batch.supplier_id) : undefined,
        days: batch.expiry_date ? daysToExpiry(batch.expiry_date) : undefined,
      }];
    });
    // Most urgent first; batches without a date come last
    rows.sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity) || a.product.name.localeCompare(b.product.name));
    return { rows, barcodes };
  }, [workspaceId]);

  useBarcodeScanner({
    onScan: (code, { blocked }) => {
      if (receiving) setScan({ code, at: Date.now() });
      else if (!blocked) setQuery(code);
    },
  });

  const rows = data?.rows ?? [];
  const needle = query.trim().toLowerCase();
  const found = rows.filter(({ batch, product }) =>
    !needle ||
    [product.name, product.barcode, product.sku, batch.batch_number, batch.lot_number, ...(data?.barcodes.filter((b) => b.product_id === product.id).map((b) => b.barcode) ?? [])]
      .some((text) => text?.toLowerCase().includes(needle)));
  const shown = found.filter(MATCHES[filter]);
  const count = (f: Filter) => found.filter(MATCHES[f]).length;

  const expiryText = (days: number) =>
    days < 0 ? t('expiry.ago', { count: -days }) : days === 0 ? t('expiry.today') : t('expiry.in', { count: days });

  const columns: Column<BatchRow>[] = [
    {
      key: 'product',
      header: t('col.product'),
      sortValue: (r) => r.product.name,
      cell: (r) => (
        <div>
          <span className="block font-medium">{r.product.name}</span>
          {r.supplier && <span className="block text-ink-faint xl:hidden">{r.supplier}</span>}
        </div>
      ),
    },
    { key: 'batch', header: t('col.batch'), sortValue: (r) => r.batch.batch_number, cell: (r) => <span className="font-mono text-ink-muted">{r.batch.batch_number || r.batch.lot_number || '–'}</span> },
    {
      key: 'expiry',
      header: t('col.expiry'),
      sortValue: (r) => r.days,
      cell: ({ batch, days }) =>
        days === undefined || !batch.expiry_date ? <span className="text-ink-faint">{t('expiry.none')}</span> : (
          <div>
            <span className={clsx('block whitespace-nowrap font-medium', days < 0 ? 'text-bad' : days <= SOON_DAYS && 'text-warn')}>{expiryText(days)}</span>
            <span className="block whitespace-nowrap text-ink-faint">{formatDate(`${expiryDay(batch.expiry_date)}T00:00`)}</span>
          </div>
        ),
    },
    {
      key: 'quantity',
      header: t('col.quantity'),
      align: 'right',
      sortValue: (r) => r.batch.quantity,
      cell: (r) => (
        <div>
          <span className="block">{quantityText(r.batch.quantity)}</span>
          <span className="block text-ink-faint xl:hidden">{money(r.batch.cost)}</span>
        </div>
      ),
    },
    // Below xl the cost and supplier move into other cells, so the row actions stay on screen
    { key: 'cost', header: t('col.cost'), className: 'hidden xl:table-cell', align: 'right', sortValue: (r) => r.batch.cost, cell: (r) => money(r.batch.cost) },
    { key: 'supplier', header: t('col.supplier'), className: 'hidden xl:table-cell', sortValue: (r) => r.supplier, cell: (r) => r.supplier ?? <span className="text-ink-faint">–</span> },
  ];

  const receive = canAdjust && (
    <Button variant="primary" icon={PackagePlus} onClick={() => { setScan(undefined); setReceiving(true); }}>{t('receive.title')}</Button>
  );

  return (
    <Page
      title={t('batches.title')}
      subtitle={t('batches.explain')}
      actions={receive}
      toolbar={
        <>
          <SearchInput value={query} onChange={setQuery} placeholder={t('batches.search')} className="w-72" />
          <Segmented
            label={t('batches.show')}
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: t('filter.all'), count: count('all') },
              { value: 'soon', label: t('filter.soon', { days: SOON_DAYS }), count: count('soon') },
              { value: 'expired', label: t('filter.expired'), count: count('expired') },
              { value: 'used', label: t('filter.used'), count: count('used') },
            ]}
          />
        </>
      }
    >
      <Card padding="none">
        <DataTable
          columns={columns}
          rows={shown}
          rowKey={(r) => r.batch.id}
          loading={!data}
          onRowClick={setViewing}
          actions={(row) => (
            <>
              <IconButton icon={History} label={t('batches.historyOf', { name: row.product.name })} onClick={() => setViewing(row)} />
              {canAdjust && inStock(row) && (
                <IconButton icon={Trash2} tone="danger" label={t('writeOff.title', { name: row.product.name })} onClick={() => setWritingOff(row)} />
              )}
            </>
          )}
          empty={
            rows.length === 0 ? (
              <EmptyState icon={Boxes} title={t('batches.emptyTitle')} hint={t('batches.emptyHint')} action={receive} />
            ) : needle || filter !== 'all' ? (
              <EmptyState
                icon={SearchX}
                title={t('batches.noMatch')}
                action={<Button onClick={() => { setQuery(''); setFilter('all'); }}>{t('batches.clear')}</Button>}
              />
            ) : (
              <EmptyState icon={Boxes} title={t('batches.allUsed')} hint={t('batches.emptyHint')} action={receive} />
            )
          }
        />
      </Card>

      {receiving && (
        <ReceiveBatchDialog workspaceId={workspaceId} locationId={locationId} userId={person?.id} scan={scan} onClose={() => setReceiving(false)} />
      )}
      {writingOff && <WriteOffDialog row={writingOff} userId={person?.id} onClose={() => setWritingOff(undefined)} />}
      {viewing && <BatchHistoryDialog row={viewing} onClose={() => setViewing(undefined)} />}
    </Page>
  );
}
