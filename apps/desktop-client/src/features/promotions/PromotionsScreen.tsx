import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Plus, SearchX, Tag, Trash2 } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { db, generateId, logActivity, useAuthStore, useSettingsStore, type LocalPromotion } from '@pulse/core-logic';
import { Badge, Button, Card, DataTable, EmptyState, IconButton, Page, SearchInput, Select, confirm, type Column, type Tone } from '../../components/ui';
import { formatNumber, locale } from '../../lib/format';
import type { PickerProduct } from './ProductPicker';
import { PromotionEditor } from './PromotionEditor';
import { RowSwitch } from './RowSwitch';
import { STATUSES, isSupported, rulesOf, statusOf, type Status } from './model';
import { describe, periodText, productList } from './sentence';

const TONES: Record<Status, Tone> = { running: 'good', notNow: 'neutral', scheduled: 'accent', ended: 'neutral', off: 'neutral', unsupported: 'warn' };
/** Statuses change by the clock, not only when data changes */
const TICK_MS = 30_000;

export const PromotionsScreen: React.FC = () => {
  const { t } = useTranslation('promotions');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canEdit = useAuthStore((s) => s.hasPermission)('inventory.edit');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const [editing, setEditing] = useState<{ promotion?: LocalPromotion } | null>(null);
  const [now, setNow] = useState(() => new Date());
  const busy = useRef(new Set<string>());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const promotions = useLiveQuery(
    () => db.promotions.where('workspace_id').equals(workspaceId).filter((p) => !p._deleted).toArray(),
    [workspaceId]
  );
  const items = useLiveQuery(async (): Promise<PickerProduct[]> => {
    const [rows, barcodes] = await Promise.all([
      db.products.where('workspace_id').equals(workspaceId).filter((p) => !p._deleted).toArray(),
      db.product_barcodes.toArray(),
    ]);
    return rows
      .map((product) => ({
        product,
        codes: [product.barcode, product.sku, ...barcodes.filter((b) => b.product_id === product.id).map((b) => b.barcode)].filter((c): c is string => Boolean(c)),
      }))
      .sort((a, b) => a.product.name.localeCompare(b.product.name, locale()));
  }, [workspaceId]) ?? [];
  const products = useMemo(() => new Map(items.map((i) => [i.product.id, i.product])), [items]);

  /** One change per promotion at a time, so a double click cannot act twice */
  const once = async (promo: LocalPromotion, work: () => Promise<void>) => {
    if (busy.current.has(promo.id) || !canEdit) return;
    busy.current.add(promo.id);
    try {
      await work();
    } catch (error) {
      console.error('Promotion was not changed:', error);
      toast.error(t('toast.saveFailed', { name: promo.name }));
    } finally {
      busy.current.delete(promo.id);
    }
  };

  const toggle = (promo: LocalPromotion) => once(promo, async () => {
    const next = { ...promo, is_active: !promo.is_active };
    await db.promotions.update(promo.id, { is_active: next.is_active, _dirty: true, _synced: false });
    await logActivity('update', 'promotion', t(next.is_active ? 'log.on' : 'log.off', { name: promo.name }), promo.id);
    const status = statusOf(next);
    if (!next.is_active) toast.success(t('toast.off', { name: promo.name }));
    else if (status === 'running') toast.success(t('toast.on', { name: promo.name }));
    else toast.success(t('toast.onWaiting', { name: promo.name, status: t(`status.${status}`) }));
  });

  const duplicate = (promo: LocalPromotion) => once(promo, async () => {
    const copy: LocalPromotion = {
      ...promo,
      id: generateId(),
      name: t('copyName', { name: promo.name }),
      is_active: false,
      times_used: 0,
      created_at: new Date().toISOString(),
      _synced: false,
      _dirty: true,
    };
    await db.promotions.add(copy);
    await logActivity('create', 'promotion', t('log.copied', { name: copy.name, source: promo.name }), copy.id);
    toast.success(t('toast.copied', { name: copy.name }));
  });

  const remove = (promo: LocalPromotion) => once(promo, async () => {
    const ok = await confirm({
      title: t('delete.title', { name: promo.name }),
      message: t('delete.message'),
      confirmLabel: t('delete.confirm'),
      danger: true,
    });
    if (!ok) return;
    await db.promotions.update(promo.id, { _deleted: true, _dirty: true, _synced: false });
    await logActivity('delete', 'promotion', t('log.deleted', { name: promo.name }), promo.id);
    toast.success(t('toast.deleted', { name: promo.name }));
  });

  const all = promotions ?? [];
  const idsOf = (promo: LocalPromotion) => {
    if (promo.type !== 'bogo') return promo.target_variants ?? [];
    return [...new Set([promo.target_variants?.[0], rulesOf(promo).product_id].filter((id): id is string => Boolean(id)))];
  };
  const fold = (text: string) => text.toLocaleLowerCase(locale());
  const needle = fold(query.trim());
  const found = all.filter((p) => !needle || [p.name, p.description ?? '', ...idsOf(p).map((id) => products.get(id)?.name ?? '')].some((text) => fold(text).includes(needle)));
  const shown = found.filter((p) => filter === 'all' || statusOf(p, now) === filter);

  const columns: Column<LocalPromotion>[] = [
    {
      key: 'name',
      header: t('col.name'),
      sortValue: (p) => p.name,
      cell: (p) => (
        <div className="min-w-[11rem]">
          <span className="block font-medium">{p.name}</span>
          <span className="block text-ink-muted">{describe(t, p, products)}</span>
        </div>
      ),
    },
    {
      key: 'products',
      header: t('col.products'),
      className: 'hidden xl:table-cell max-w-[16rem]',
      cell: (p) => (isSupported(p) ? <span className="text-ink-muted">{idsOf(p).length ? productList(t, idsOf(p), products) : t('scope.all')}</span> : <span className="text-ink-faint">–</span>),
    },
    {
      key: 'period',
      header: t('col.period'),
      className: 'min-w-[9rem]',
      sortValue: (p) => p.end_date ?? p.start_date,
      cell: (p) => <span className="text-ink-muted">{periodText(t, p)}</span>,
    },
    {
      key: 'uses',
      header: t('col.uses'),
      align: 'right',
      sortValue: (p) => p.times_used ?? 0,
      cell: (p) => (p.max_uses ? t('uses', { used: formatNumber(p.times_used ?? 0), max: formatNumber(p.max_uses) }) : formatNumber(p.times_used ?? 0)),
    },
    {
      key: 'status',
      header: t('col.status'),
      sortValue: (p) => STATUSES.indexOf(statusOf(p, now)),
      cell: (p) => {
        const status = statusOf(p, now);
        return <Badge tone={TONES[status]}>{t(`status.${status}`)}</Badge>;
      },
    },
  ];

  const create = canEdit && <Button variant="primary" icon={Plus} onClick={() => setEditing({})}>{t('add')}</Button>;

  return (
    <Page
      title={t('title')}
      actions={create}
      toolbar={
        all.length > 0 && (
          <>
            <SearchInput value={query} onChange={setQuery} placeholder={t('search')} className="w-80" />
            <Select aria-label={t('filter.label')} value={filter} onChange={(e) => setFilter(e.target.value as Status | 'all')} className="!w-64">
              <option value="all">{t('filter.all', { count: found.length })}</option>
              {STATUSES.map((status) => {
                const count = found.filter((p) => statusOf(p, now) === status).length;
                return (status !== 'unsupported' || count > 0 || filter === status) && (
                  <option key={status} value={status}>{t('filter.one', { status: t(`status.${status}`), count })}</option>
                );
              })}
            </Select>
          </>
        )
      }
    >
      <Card padding="none" className="overflow-hidden">
        {/* Enter on a row opens a form dialog; the keypress must not reach it and save it at once */}
        <div onKeyDownCapture={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLTableRowElement) e.preventDefault(); }}>
          <DataTable
            caption={t('title')}
            columns={columns}
            rows={shown}
            rowKey={(p) => p.id}
            loading={!promotions}
            initialSort={{ key: 'status' }}
            onRowClick={canEdit ? (p) => (isSupported(p) ? setEditing({ promotion: p }) : toast.info(t('toast.unsupported', { name: p.name }))) : undefined}
            empty={all.length === 0 ? (
              <EmptyState icon={Tag} title={t('empty.title')} hint={t('empty.hint')} action={create} />
            ) : (
              <EmptyState
                icon={SearchX}
                title={t('noMatch.title')}
                hint={t('noMatch.hint')}
                action={<Button onClick={() => { setQuery(''); setFilter('all'); }}>{t('noMatch.clear')}</Button>}
              />
            )}
            actions={canEdit ? (p) => (
              <>
                {isSupported(p) && (
                  <>
                    <RowSwitch checked={p.is_active} label={t(p.is_active ? 'row.turnOff' : 'row.turnOn', { name: p.name })} onChange={() => void toggle(p)} />
                    <IconButton size="sm" icon={Copy} label={t('row.copy', { name: p.name })} onClick={() => void duplicate(p)} />
                  </>
                )}
                <IconButton size="sm" icon={Trash2} tone="danger" label={t('row.delete', { name: p.name })} onClick={() => void remove(p)} />
              </>
            ) : undefined}
          />
        </div>
      </Card>

      {editing && <PromotionEditor key={editing.promotion?.id ?? 'new'} promotion={editing.promotion} items={items} onClose={() => setEditing(null)} />}
    </Page>
  );
};
