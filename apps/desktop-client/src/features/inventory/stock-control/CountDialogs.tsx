import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { StockReconciliationService, logActivity, sumMoney, type CountLine, type CountScope, type StockCount } from '@pulse/core-logic';
import { Button, DataTable, EmptyState, Field, Input, Modal, Select, confirm, type Column } from '../../../components/ui';
import { formatDateTime, money } from '../../../lib/format';
import { quantityText } from '../products/catalog';
import { differenceClass, signed, useStaffNames } from './shared';

const differences = (lines: CountLine[]) => lines.filter((l) => l.counted_at && l.variance !== 0);

/** The lines that differ, with what each one is worth at cost */
const DifferenceTable: React.FC<{ lines: CountLine[] }> = ({ lines }) => {
  const { t } = useTranslation('stock');
  const rows = differences(lines);
  const units = Math.round(rows.reduce((sum, l) => sum + l.variance, 0) * 1000) / 1000;
  const value = sumMoney(rows.map((l) => l.variance_value));
  const columns: Column<CountLine>[] = [
    { key: 'name', header: t('col.product'), cell: (l) => <span className="font-medium">{l.product_name}</span> },
    { key: 'system', header: t('col.system'), align: 'right', cell: (l) => quantityText(l.system_quantity) },
    { key: 'counted', header: t('col.counted'), align: 'right', cell: (l) => quantityText(l.counted_quantity) },
    { key: 'difference', header: t('col.difference'), align: 'right', cell: (l) => <span className={differenceClass(l.variance)}>{signed(l.variance)}</span> },
    { key: 'value', header: t('col.value'), align: 'right', cell: (l) => <span className={differenceClass(l.variance)}>{signed(l.variance_value, money)}</span> },
  ];
  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(l) => l.id}
      empty={<EmptyState title={t('review.none')} />}
      footer={
        <tr>
          <td className="h-12 px-4" colSpan={3}>{t('review.total')}</td>
          <td className="px-4 text-right tabular-nums">{signed(units)}</td>
          <td className="px-4 text-right tabular-nums">{signed(value, money)}</td>
        </tr>
      }
    />
  );
};

export const ReviewDialog: React.FC<{ count: StockCount; lines: CountLine[]; userId: string; onClose: () => void }> = ({ count, lines, userId, onClose }) => {
  const { t } = useTranslation('stock');
  const [saving, setSaving] = useState(false);
  const changes = differences(lines).length;
  const counted = lines.filter((l) => l.counted_at).length;
  const skipped = lines.length - counted;

  const apply = async () => {
    const ok = await confirm({
      title: changes ? t('review.confirmTitle', { count: changes }) : t('review.finishTitle'),
      message: changes ? t('review.confirmMessage') : t('review.finishMessage'),
      confirmLabel: changes ? t('review.apply', { count: changes }) : t('review.finish'),
    });
    if (!ok) return;
    setSaving(true);
    try {
      const adjustments = await StockReconciliationService.completeReconciliation(count.id, userId);
      await logActivity('stock_adjust', 'stock_count', t('log.applied', { counted, count: adjustments.length }), count.id);
      toast.success(adjustments.length ? t('review.applied', { count: adjustments.length }) : t('review.finished'));
    } catch (error) {
      console.error('Count was not applied:', error);
      toast.error(t('review.failed'));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="lg"
      flush
      title={t('review.title')}
      description={skipped ? `${t('count.progress', { counted, total: lines.length })}. ${t('review.skipped', { count: skipped })}` : t('count.progress', { counted, total: lines.length })}
      onClose={onClose}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('review.back')}</Button>
          <Button data-autofocus variant="primary" loading={saving} onClick={apply}>
            {changes ? t('review.apply', { count: changes }) : t('review.finish')}
          </Button>
        </>
      }
    >
      <DifferenceTable lines={lines} />
    </Modal>
  );
};

export const StartCountDialog: React.FC<{ workspaceId: string; locationId?: string; userId: string; onClose: () => void }> = ({ workspaceId, locationId, userId, onClose }) => {
  const { t } = useTranslation('stock');
  const [scope, setScope] = useState<CountScope>('all');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const sizes = useLiveQuery(async () => {
    const scopes: CountScope[] = ['all', 'favourites', 'low'];
    const lists = await Promise.all(scopes.map((s) => StockReconciliationService.getCandidates(workspaceId, s, locationId)));
    return { all: lists[0].length, favourites: lists[1].length, low: lists[2].length };
  }, [workspaceId, locationId]);

  const start = async () => {
    if (saving || !sizes?.[scope]) return;
    setSaving(true);
    try {
      const count = await StockReconciliationService.start({ workspaceId, locationId, startedBy: userId, scope, name });
      await logActivity('create', 'stock_count', t('log.started', { count: count.total_products }), count.id);
      onClose();
    } catch (error) {
      console.error('Count was not started:', error);
      toast.error(error instanceof Error && error.message === 'RECONCILIATION_IN_PROGRESS' ? t('start.alreadyRunning') : t('start.failed'));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="sm"
      title={t('start.title')}
      onClose={onClose}
      onSubmit={start}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('common.cancel', { ns: 'translation' })}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!sizes?.[scope]}>{t('start.action')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('start.what')} error={sizes && !sizes[scope] ? t('start.empty') : undefined}>
          <Select value={scope} onChange={(e) => setScope(e.target.value as CountScope)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void start(); } }} data-autofocus>
            {(['all', 'favourites', 'low'] as const).map((s) => (
              <option key={s} value={s}>{t(`scope.${s}`, { count: sizes?.[s] ?? 0 })}</option>
            ))}
          </Select>
        </Field>
        <Field label={t('start.name')} hint={t('start.nameHint')}>
          <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
};

export const PastCountDialog: React.FC<{ count: StockCount; onClose: () => void }> = ({ count, onClose }) => {
  const { t } = useTranslation('stock');
  const names = useStaffNames();
  const lines = useLiveQuery(() => StockReconciliationService.getCounts(count.id), [count.id]);
  const applied = count.status === 'completed';
  const who = names.get(count.completed_by ?? count.started_by);
  const when = formatDateTime(count.completed_at ?? count.started_at);
  return (
    <Modal
      open
      size="lg"
      flush={applied}
      title={count.name || t('history.countOf', { date: formatDateTime(count.started_at) })}
      description={[
        applied ? (who ? t('history.appliedBy', { date: when, name: who }) : t('history.appliedOn', { date: when })) : t('history.discardedNote'),
        t('count.progress', { counted: count.counted_products, total: count.total_products }),
      ].join('. ')}
      onClose={onClose}
      footer={<Button onClick={onClose}>{t('common.close', { ns: 'translation' })}</Button>}
    >
      {applied
        ? <DifferenceTable lines={[...(lines ?? [])].sort((a, b) => a.product_name.localeCompare(b.product_name))} />
        : <p className="text-sm text-ink-muted">{t('history.discardedDetail')}</p>}
    </Modal>
  );
};
