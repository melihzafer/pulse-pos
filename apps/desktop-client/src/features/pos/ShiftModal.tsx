import React, { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { ArrowDownToLine, ArrowUpFromLine, Printer } from 'lucide-react';
import { toast } from 'sonner';
import {
  db, DrawerService, logActivity, useAuthStore, useSettingsStore, usePerson,
  type CashTransaction, type PeriodSummary,
} from '@pulse/core-logic';
import { Button, confirm, Field, Input, Modal, Segmented, SkeletonRows, Textarea } from '../../components/ui';
import { formatDateTime, formatTime, money, parseAmount } from '../../lib/format';
import { printPage } from '../../lib/print';
import { useBusiness } from '../../hooks/useBusiness';
import { countedTotal, DenominationCounter, type Counts } from '../dashboard/DenominationCounter';
import {
  cashLines, closeShift, differenceOf, differenceText, differenceTone, REPORT_CSS, reportHtml, saveShiftNote,
  usePeopleNames, type ShiftSnapshot, type StoredShift,
} from '../dashboard/shiftReport';

interface ShiftModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Goes straight to counting, for "Close shift" buttons outside this window */
  startWith?: 'close';
}

/** Above this the drawer difference has to be explained */
const NOTE_LIMIT = 1;
const MAX_AMOUNT = 1_000_000;

export const ShiftModal: React.FC<ShiftModalProps> = ({ isOpen, ...rest }) => (isOpen ? <ShiftDialog {...rest} /> : null);

/** A blind count is final, so a repeated Enter must land on Cancel. Only dangerous questions do that by themselves. */
const confirmFromCancel = (options: Parameters<typeof confirm>[0]) => {
  const answer = confirm(options);
  window.setTimeout(() => [...document.querySelectorAll('[role=dialog]')].at(-1)?.querySelector<HTMLElement>('footer button')?.focus(), 50);
  return answer;
};

type View = 'main' | 'pay_in' | 'pay_out' | 'count' | 'review';

const Lines: React.FC<{ rows: { key: string; label: string; value: string; strong?: boolean; tone?: string }[] }> = ({ rows }) => (
  <dl className="divide-y divide-line text-sm">
    {rows.map((r) => (
      <div key={r.key} className="flex items-baseline justify-between gap-4 py-1.5">
        <dt className={r.strong ? 'font-semibold text-ink' : 'text-ink-muted'}>{r.label}</dt>
        <dd className={`text-right tabular-nums ${r.strong ? 'text-base font-semibold' : ''} ${r.tone ?? 'text-ink'}`}>{r.value}</dd>
      </div>
    ))}
  </dl>
);

const ShiftDialog: React.FC<Omit<ShiftModalProps, 'isOpen'>> = ({ onClose, startWith }) => {
  const { t } = useTranslation('cash');
  const person = usePerson();
  const business = useBusiness();
  const nameOf = usePeopleNames();
  const { workspaceId, locationId, blindClose, requirePayReason, enableDualCurrencyDisplay } = useSettingsStore();
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const canWorkShift = hasPermission('pos.sell') || hasPermission('pos.open_drawer');
  const canMoveCash = hasPermission('pos.open_drawer');

  const shift = useLiveQuery<StoredShift | null>(async () => (await DrawerService.getOpenShift(workspaceId)) ?? null, [workspaceId]);
  const summary = useLiveQuery<PeriodSummary | null>(async () => (shift ? DrawerService.summarizeShift(shift) : null), [shift?.id]);
  const movements = useLiveQuery<CashTransaction[]>(
    async () => (shift ? (await db.cash_transactions.where('shift_id').equals(shift.id).toArray())
      .filter((m) => (m.method ?? 'cash') === 'cash')
      .sort((a, b) => b.created_at.localeCompare(a.created_at)) : []),
    [shift?.id],
  );

  const [view, setView] = useState<View>(startWith === 'close' ? 'count' : 'main');
  const [amount, setAmount] = useState('');
  // Kept apart from the pay in/out amount so that going back does not lose a count
  const [countText, setCountText] = useState('');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'total' | 'pieces'>('total');
  const [counts, setCounts] = useState<Counts>({});
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ amount?: string; reason?: string; note?: string }>({});
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [closed, setClosed] = useState<{ shift: StoredShift; report: ShiftSnapshot } | null>(null);

  const show = (next: View) => { setErrors({}); setView(next); };

  useEffect(() => {
    // Keeps the keyboard inside the step that has just appeared
    const id = window.setTimeout(() => document.querySelector<HTMLElement>('[role=dialog] [data-step-focus]')?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [view, mode, shift?.id, summary !== undefined && summary !== null, closed]);

  const run = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      await work();
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      if (code === 'NOT_ENOUGH_CASH') setErrors({ amount: t('move.notEnough') });
      else if (code === 'SHIFT_ALREADY_OPEN') toast.error(t('open.already'));
      else if (code === 'SHIFT_NOT_OPEN') toast.error(t('close.already'));
      else {
        console.error(error);
        toast.error(t('saveFailed'));
      }
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  /** Reads the amount field. Zero is a real count but not a real pay-in. */
  const readAmount = (allowZero: boolean, text = amount): number | null => {
    const value = parseAmount(text);
    if (Number.isNaN(value) || (!allowZero && value === 0)) setErrors({ amount: t(allowZero ? 'amountRequired' : 'amountPositive') });
    else if (value > MAX_AMOUNT) setErrors({ amount: t('amountTooLarge') });
    else return value;
    return null;
  };

  const openShift = () => run(async () => {
    if (!canWorkShift) return;
    const value = readAmount(true);
    if (value === null) return;
    const location = locationId || (await db.locations.filter((l) => !l._deleted).first())?.id;
    const opened = await DrawerService.openShift({ workspaceId, userId: person?.id, locationId: location, startCash: value });
    await logActivity('create', 'shift', `Shift opened with ${money(opened.start_cash)}`, opened.id);
    toast.success(t('open.done', { amount: money(opened.start_cash) }));
    onClose();
  });

  const saveMovement = (type: 'pay_in' | 'pay_out') => run(async () => {
    if (!canMoveCash) return;
    const value = readAmount(false);
    if (value === null) return;
    if (requirePayReason && !reason.trim()) {
      setErrors({ reason: t('move.reasonRequired') });
      return;
    }
    const movement = await DrawerService.recordMovement({ workspaceId, type, amount: value, reason: reason.trim() || undefined, userId: person?.id });
    await logActivity('create', 'cash', `${type === 'pay_in' ? 'Paid in' : 'Paid out'} ${money(movement.amount)}${movement.reason ? `: ${movement.reason}` : ''}`, movement.id);
    toast.success(t(type === 'pay_in' ? 'move.savedIn' : 'move.savedOut', { amount: money(movement.amount) }));
    setAmount('');
    setReason('');
    show('main');
  });

  const counted = mode === 'pieces' ? countedTotal(counts) : parseAmount(countText);

  const finish = () => run(async () => {
    if (!canWorkShift) return;
    if (!shift || Number.isNaN(counted)) return;
    // With blind close the difference is unknown until the count is stored, so the note comes afterwards
    if (!blindClose && summary && Math.abs(differenceOf(counted, summary.cash.expected)) > NOTE_LIMIT && !note.trim()) {
      setErrors({ note: t('close.noteRequired') });
      return;
    }
    setClosed(await closeShift(shift.id, counted, note));
    setNote('');
    setErrors({});
  });

  const submitCount = async () => {
    if (!canWorkShift) return;
    const empty = mode === 'pieces' ? !Object.values(counts).some(Boolean) : countText.trim() === '';
    if (empty) return setErrors({ amount: t(mode === 'pieces' ? 'close.countSomething' : 'amountRequired') });
    if (mode === 'total' && readAmount(true, countText) === null) return;
    if (!blindClose) return show('review');
    // A blind count has no review step, so the number is named once before it becomes final
    const sure = await confirmFromCancel({
      title: t('close.confirmTitle', { amount: money(counted) }),
      message: t('close.confirmMessage'),
      confirmLabel: t('close.action'),
    });
    if (sure) await finish();
  };

  const typed = [amount, reason, countText, note, ...Object.values(counts)].some((text) => text.trim() !== '');
  /** Escape, a click outside and the close button must not throw typed work away unasked */
  const leave = async () => {
    if (typed && !(await confirm({
      title: t('discard.title'),
      message: t('discard.message'),
      confirmLabel: t('discard.action'),
      danger: true,
    }))) return;
    onClose();
  };

  const print = async () => {
    if (!closed) return;
    const result = await printPage({
      title: t('z.title'),
      paper: 'receipt',
      css: REPORT_CSS,
      html: reportHtml(t, {
        shopName: business.business_name ?? '',
        title: t('print.shiftReport'),
        period: `${formatDateTime(closed.shift.start_time)} – ${formatDateTime(closed.shift.end_time)}`,
        summary: closed.report.summary,
        cancelled: closed.report.cancelled,
        showMoneyDrawer: true,
        drawer: { counted: closed.shift.end_cash_actual, note: closed.shift.notes },
        dualCurrency: enableDualCurrencyDisplay,
      }),
    });
    if (!result.ok && !result.cancelled) toast.error(result.message);
  };

  const cancelButton = <Button onClick={leave} disabled={saving}>{t('common.close', { ns: 'translation' })}</Button>;
  const backButton = (to: View) => (
    <Button onClick={() => { setAmount(''); setReason(''); show(to); }} disabled={saving}>{t('back')}</Button>
  );

  // After closing
  if (closed) {
    const expected = closed.report.summary.cash.expected;
    const actual = closed.shift.end_cash_actual ?? 0;
    const difference = differenceOf(actual, expected);
    const needsNote = Math.abs(difference) > NOTE_LIMIT && !closed.shift.notes;
    const storeNote = () => run(async () => {
      if (!canWorkShift) return;
      if (!note.trim()) {
        setErrors({ note: t('close.noteRequired') });
        return;
      }
      await saveShiftNote(closed.shift.id, note);
      setClosed({ ...closed, shift: { ...closed.shift, notes: note.trim() } });
      setErrors({});
    });
    return (
      <Modal
        open
        title={t('close.doneTitle')}
        onClose={onClose}
        dismissible={!saving && !needsNote}
        onSubmit={needsNote ? storeNote : onClose}
        footer={
          needsNote ? <Button type="submit" variant="primary" loading={saving}>{t('close.saveNote')}</Button> : (
            <>
              <Button icon={Printer} onClick={print}>{t('print.button')}</Button>
              <Button type="submit" variant="primary" data-step-focus>{t('done')}</Button>
            </>
          )
        }
      >
        <Lines rows={[
          { key: 'expected', label: t('cash.expected'), value: money(expected) },
          { key: 'counted', label: t('cash.counted'), value: money(actual) },
          { key: 'difference', label: t('cash.difference'), value: differenceText(t, difference), strong: true, tone: differenceTone(difference) },
        ]} />
        {closed.shift.notes && <p className="mt-3 text-sm text-ink-muted">{t('cash.note')}: {closed.shift.notes}</p>}
        {needsNote && (
          <Field label={t('cash.note')} required error={errors.note} hint={t('close.noteHint')} className="mt-4">
            <Textarea data-step-focus value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        )}
      </Modal>
    );
  }

  if (shift === undefined) {
    return <Modal open title={t('shift.title')} onClose={onClose}><SkeletonRows rows={3} className="!p-0" /></Modal>;
  }

  // No open shift
  if (shift === null) {
    return (
      <Modal
        open
        size="sm"
        title={t('open.title')}
        onClose={onClose}
        dismissible={!saving}
        onSubmit={canWorkShift ? openShift : undefined}
        footer={<>{cancelButton}{canWorkShift && <Button type="submit" variant="primary" loading={saving}>{t('open.action')}</Button>}</>}
      >
        {canWorkShift ? (
          <Field label={t('open.float')} hint={t('open.floatHint')} error={errors.amount} required>
            <Input data-step-focus inputMode="decimal" className="text-right tabular-nums" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        ) : <p className="text-sm text-ink-muted">{t('open.notAllowed')}</p>}
      </Modal>
    );
  }

  if ((view === 'pay_in' || view === 'pay_out') && canMoveCash) {
    return (
      <Modal
        open
        size="sm"
        title={t(view === 'pay_in' ? 'move.inTitle' : 'move.outTitle')}
        onClose={leave}
        dismissible={!saving}
        onSubmit={() => saveMovement(view)}
        footer={<>{backButton('main')}<Button type="submit" variant="primary" loading={saving}>{t(view === 'pay_in' ? 'move.payIn' : 'move.payOut')}</Button></>}
      >
        <div className="space-y-4">
          <Field label={t('move.amount')} error={errors.amount} required>
            <Input data-step-focus inputMode="decimal" className="text-right tabular-nums" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label={t('move.reason')} error={errors.reason} required={requirePayReason} hint={t(view === 'pay_in' ? 'move.inHint' : 'move.outHint')}>
            <Input value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
      </Modal>
    );
  }

  if (view === 'count' && canWorkShift) {
    return (
      <Modal
        open
        title={t('close.title')}
        description={t(blindClose ? 'close.blindIntro' : 'close.intro')}
        onClose={leave}
        dismissible={!saving}
        onSubmit={submitCount}
        footer={<>{backButton('main')}<Button type="submit" variant="primary" loading={saving}>{t(blindClose ? 'close.action' : 'close.check')}</Button></>}
      >
        <Segmented
          label={t('close.how')}
          value={mode}
          onChange={(next) => { setErrors({}); setMode(next); }}
          options={[{ value: 'total', label: t('close.byTotal') }, { value: 'pieces', label: t('close.byPieces') }]}
          className="mb-4"
        />
        {mode === 'total' ? (
          <Field label={t('close.counted')} error={errors.amount} required>
            <Input data-step-focus inputMode="decimal" className="text-right text-base tabular-nums" placeholder="0.00" value={countText} onChange={(e) => setCountText(e.target.value)} />
          </Field>
        ) : (
          <>
            <DenominationCounter counts={counts} onChange={setCounts} />
            <div className="mt-4 flex items-baseline justify-between border-t border-line-strong pt-3">
              <span className="font-semibold text-ink">{t('close.counted')}</span>
              <span className="text-xl font-semibold tabular-nums text-ink" aria-live="polite">{money(countedTotal(counts))}</span>
            </div>
            {errors.amount && <p role="alert" className="mt-2 text-sm text-bad">{errors.amount}</p>}
          </>
        )}
      </Modal>
    );
  }

  if (view === 'review' && canWorkShift && summary) {
    const difference = differenceOf(counted, summary.cash.expected);
    const needsNote = Math.abs(difference) > NOTE_LIMIT;
    return (
      <Modal
        open
        title={t('close.title')}
        onClose={leave}
        dismissible={!saving}
        onSubmit={finish}
        footer={<>{backButton('count')}<Button type="submit" variant="primary" loading={saving} data-step-focus>{t('close.action')}</Button></>}
      >
        <Lines rows={[
          { key: 'expected', label: t('cash.expected'), value: money(summary.cash.expected) },
          { key: 'counted', label: t('cash.counted'), value: money(counted) },
          { key: 'difference', label: t('cash.difference'), value: differenceText(t, difference), strong: true, tone: differenceTone(difference) },
        ]} />
        <Field label={t('cash.note')} required={needsNote} error={errors.note} hint={needsNote ? t('close.noteHint') : undefined} className="mt-4">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </Modal>
    );
  }

  // During the shift
  return (
    <Modal
      open
      title={t('shift.title')}
      description={t('shift.openedBy', { time: formatDateTime(shift.start_time), name: nameOf(shift.user_id) })}
      onClose={leave}
      footer={<>{cancelButton}{canWorkShift && <Button variant="primary" data-step-focus onClick={() => show('count')}>{t('shift.close')}</Button>}</>}
    >
      {blindClose ? (
        <>
          <Lines rows={[{ key: 'opening', label: t('cash.opening'), value: money(shift.start_cash) }]} />
          <p className="mt-2 text-sm text-ink-muted">{t('shift.blind')}</p>
        </>
      ) : summary ? (
        <Lines rows={[
          ...cashLines(t, summary.cash).map((l) => ({ ...l, value: money(l.value) })),
          { key: 'expected', label: t('shift.shouldBe'), value: money(summary.cash.expected), strong: true },
        ]} />
      ) : <SkeletonRows rows={4} className="!p-0" />}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">{t('move.title')}</h3>
        {canMoveCash && (
          <div className="flex gap-2">
            <Button size="sm" icon={ArrowDownToLine} onClick={() => { setAmount(''); setReason(''); show('pay_in'); }}>{t('move.payIn')}</Button>
            <Button size="sm" icon={ArrowUpFromLine} onClick={() => { setAmount(''); setReason(''); show('pay_out'); }}>{t('move.payOut')}</Button>
          </div>
        )}
      </div>
      {movements && movements.length > 0 ? (
        <ul className="mt-2 max-h-48 divide-y divide-line overflow-y-auto border-y border-line text-sm">
          {movements.map((m) => (
            <li key={m.id} className="flex items-baseline gap-3 py-2">
              <span className="shrink-0 tabular-nums text-ink-faint">{formatTime(m.created_at)}</span>
              <span className="min-w-0 flex-1">
                <span className="text-ink">{t(`source.${m.source && m.source !== 'manual' ? m.source : m.type}`)}</span>
                <span className="block truncate text-ink-muted">{[m.reason, m.user_id ? nameOf(m.user_id) : ''].filter(Boolean).join(', ')}</span>
              </span>
              <span className="shrink-0 tabular-nums text-ink">{money(m.type === 'pay_in' ? m.amount : -m.amount)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm text-ink-faint">{t('move.none')}</p>}
    </Modal>
  );
};
