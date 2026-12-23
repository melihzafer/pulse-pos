import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { CheckCircle2, Minus, Plus, ScanLine, SearchX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { StockReconciliationService, logActivity, type CountLine, type StockCount } from '@pulse/core-logic';
import { Button, Card, DataTable, EmptyState, IconButton, Page, SearchInput, Segmented, confirm, type Column, Modal } from '../../../components/ui';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import { quantityText } from '../products/catalog';
import { CountInput, differenceClass, signed } from './shared';
import { lineKey, useCountCatalog, type CodeMatch } from './countCatalog';
import { ReviewDialog } from './CountDialogs';

type Filter = 'todo' | 'different' | 'all';
type Notice = { kind: 'unknown'; code: string } | { kind: 'variants' } | { kind: 'outside'; match: CodeMatch; name: string };

interface Props {
  count: StockCount;
  lines: CountLine[];
  userId: string;
  onShowHistory?: () => void;
}

export const CountView: React.FC<Props> = ({ count, lines, userId, onShowHistory }) => {
  const { t, i18n } = useTranslation('stock');
  const catalog = useCountCatalog();
  const [filter, setFilter] = useState<Filter>('todo');
  const [query, setQuery] = useState('');
  const [currentId, setCurrentId] = useState<string>();
  const [notice, setNotice] = useState<Notice>();
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const bigInput = useRef<HTMLInputElement>(null);
  const focusBig = useRef(false);
  // Saves run one after another, so a scan cannot overtake a typed number
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => { search.current?.focus(); }, []);
  useEffect(() => {
    if (focusBig.current) { focusBig.current = false; bigInput.current?.focus(); }
  });

  const save = (job: () => Promise<unknown>) => {
    queue.current = queue.current.then(job).catch((error) => {
      console.error('Count was not saved:', error);
      toast.error(t('count.saveFailed'));
    });
  };
  /** A new number for a line counted before the stock moved: a recount or a correction? */
  const [retyped, setRetyped] = useState<{ line: CountLine; value: number }>();
  /** Set at once, so that a scan or Review in the same tick sees the open question */
  const retyping = useRef(false);
  const closeRetype = () => { retyping.current = false; setRetyped(undefined); };
  const write = (line: CountLine, value: number | null, keepBaseline = false) =>
    save(() => StockReconciliationService.setCount(line.id, value, userId, keepBaseline));
  const setCount = (line: CountLine, value: number | null) => {
    setCurrentId(line.id);
    setNotice(undefined);
    const stock = catalog?.stock.get(lineKey(line));
    const moved = Boolean(line.counted_at) && stock !== undefined && stock !== line.system_quantity;
    if (moved && value !== null && value !== line.counted_quantity) { retyping.current = true; setRetyped({ line, value }); }
    else write(line, value);
  };
  const answer = (keepBaseline: boolean) => {
    if (retyped) write(retyped.line, retyped.value, keepBaseline);
    closeRetype();
  };
  const invalid = () => toast.error(t('count.invalid'));

  const sorted = [...lines].sort((a, b) => a.product_name.localeCompare(b.product_name, i18n.language));
  const counted = lines.filter((l) => l.counted_at).length;
  const different = lines.filter((l) => l.counted_at && l.variance !== 0);
  const needle = query.trim().toLowerCase();
  const codeOf = (line: CountLine) => catalog?.barcode.get(lineKey(line));
  const shown = needle
    ? sorted.filter((l) => l.product_name.toLowerCase().includes(needle) || codeOf(l)?.toLowerCase().includes(needle)
      || catalog?.codes.get(needle)?.some((m) => m.productId === l.product_id && m.variantId === l.variant_id))
    : sorted.filter((l) => (filter === 'todo' ? !l.counted_at : filter === 'different' ? l.counted_at && l.variance !== 0 : true));
  const current = lines.find((l) => l.id === currentId);
  /** A counted line keeps the stock it was compared with; the others show today's */
  const expected = (line: CountLine) => (line.counted_at ? line.system_quantity : catalog?.stock.get(lineKey(line)) ?? line.system_quantity);
  /** Units sold since the line was counted, when live stock has dropped below its baseline */
  const soldSince = (line: CountLine) => {
    if (!line.counted_at) return 0;
    const currentStock = catalog?.stock.get(lineKey(line));
    if (currentStock === undefined) return 0;
    return Math.round((line.system_quantity - currentStock) * 1000) / 1000;
  };

  const findLine = (match: CodeMatch) => lines.find((l) => l.product_id === match.productId && l.variant_id === match.variantId);

  /** The product a code stands for. Several matches or none are shown to the person instead. */
  const resolve = (code: string) => {
    const matches = catalog?.codes.get(code.toLowerCase()) ?? [];
    setNotice(undefined);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      setQuery(code);
      setNotice({ kind: 'variants' });
    } else setNotice({ kind: 'unknown', code });
    return undefined;
  };

  useBarcodeScanner({
    onScan: (code, { blocked }) => {
      if (blocked) return;
      // Leaving the field saves a number that was typed but not confirmed
      if (document.activeElement?.hasAttribute('data-count-input')) (document.activeElement as HTMLElement).blur();
      if (retyping.current) return; // answer first, then scan again
      const match = resolve(code);
      if (!match) return;
      const line = findLine(match);
      if (!line) {
        setNotice({ kind: 'outside', match, name: catalog?.names.get(match.productId) ?? code });
        return;
      }
      setQuery('');
      setCurrentId(line.id);
      save(() => StockReconciliationService.addScan(line.id, match.units, userId));
    },
  });

  const addOutside = async (match: CodeMatch) => {
    setNotice(undefined);
    save(async () => {
      const line = await StockReconciliationService.addLine(count.id, match.productId, match.variantId);
      setCurrentId(line.id);
      await StockReconciliationService.addScan(line.id, match.units, userId);
    });
  };

  const select = (line: CountLine) => {
    setCurrentId(line.id);
    setNotice(undefined);
    // Picking the current line again renders nothing new, so focus it right away
    if (line.id === currentId) bigInput.current?.focus();
    else focusBig.current = true;
  };

  /** Enter in the search box picks a product to type its number */
  const pickFromSearch = () => {
    const match = catalog?.codes.get(needle);
    const line = (match?.length === 1 ? findLine(match[0]) : undefined) ?? (shown.length === 1 ? shown[0] : undefined);
    if (!needle) return;
    if (line) {
      setQuery('');
      select(line);
    } else if (shown.length === 0 || (match?.length ?? 0) > 1) {
      resolve(query.trim());
    }
  };

  const discard = async () => {
    const ok = await confirm({
      title: t('count.discardTitle'),
      message: counted === 0 ? t('count.discardEmptyMessage') : t('count.discardMessage', { count: counted }),
      confirmLabel: t('count.discard'),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await queue.current;
      await StockReconciliationService.cancelReconciliation(count.id);
      await logActivity('delete', 'stock_count', t('log.discarded', { counted, total: lines.length }), count.id);
      toast.success(t('count.discarded'));
    } catch (error) {
      console.error('Count was not discarded:', error);
      toast.error(t('count.saveFailed'));
      setBusy(false);
    }
  };

  const nextInput = (input: HTMLInputElement) => {
    const inputs = [...(input.closest('tbody')?.querySelectorAll<HTMLInputElement>('[data-count-input]') ?? [])];
    const next = inputs[inputs.indexOf(input) + 1];
    if (next) next.focus();
    else search.current?.focus();
  };

  const columns: Column<CountLine>[] = [
    {
      key: 'name',
      header: t('col.product'),
      cell: (l) => {
        const sold = soldSince(l);
        return (
          <div>
            <span className={clsx('block', l.id === currentId ? 'font-semibold text-accent-ink' : 'font-medium')}>{l.product_name}</span>
            {codeOf(l) && <span className="block font-mono text-ink-faint">{codeOf(l)}</span>}
            {sold > 0 && <span className="block text-sm text-ink-muted">{t('count.soldSince', { value: quantityText(sold) })}</span>}
          </div>
        );
      },
    },
    { key: 'system', header: t('col.system'), align: 'right', cell: (l) => quantityText(expected(l)) },
    {
      key: 'counted',
      header: t('col.counted'),
      align: 'right',
      className: 'w-36',
      cell: (l) => (
        <CountInput
          value={l.counted_at ? l.counted_quantity : null}
          label={t('count.countedFor', { name: l.product_name })}
          onCommit={(value) => setCount(l, value)}
          onInvalid={invalid}
          onEnter={nextInput}
          className="ml-auto !w-28"
        />
      ),
    },
    {
      key: 'difference',
      header: t('col.difference'),
      align: 'right',
      className: 'w-32',
      cell: (l) => (l.counted_at ? <span className={differenceClass(l.variance)}>{signed(l.variance)}</span> : <span className="text-ink-faint">–</span>),
    },
  ];

  const percent = lines.length ? (counted / lines.length) * 100 : 0;

  return (
    <Page
      title={t('count.title')}
      subtitle={count.name ? t('count.runningNamed', { name: count.name }) : t('count.running')}
      actions={
        <>
          {onShowHistory && <Button variant="ghost" onClick={onShowHistory}>{t('history.title')}</Button>}
          <Button variant="danger-ghost" onClick={discard} disabled={busy}>{t('count.discard')}</Button>
          <Button variant="primary" onClick={async () => { await queue.current; if (!retyping.current) setReviewing(true); }} disabled={counted === 0 || busy}>
            {t('count.review')}
          </Button>
        </>
      }
      toolbar={
        <div className="w-full space-y-3">
          <Card padding="none" className="flex min-h-20 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-2">
            {current ? (
              <>
                <div className="min-w-0 flex-1" aria-live="polite">
                  <p className="truncate text-xl font-semibold text-ink">{current.product_name}</p>
                  <p className="text-sm text-ink-muted">
                    <span className="tabular-nums">{t('count.inSystem', { value: quantityText(expected(current)) })}</span>
                    {soldSince(current) > 0 && (
                      <span className="ml-4 tabular-nums text-ink-muted">{t('count.soldSince', { value: quantityText(soldSince(current)) })}</span>
                    )}
                    {current.counted_at && (
                      <span className={clsx('ml-4 tabular-nums', differenceClass(current.variance))}>
                        {current.variance === 0 ? t('count.matches') : t('count.differenceIs', { value: signed(current.variance) })}
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <IconButton
                    icon={Minus}
                    size="lg"
                    label={t('count.less')}
                    disabled={!current.counted_at || current.counted_quantity <= 0}
                    onClick={() => save(() => StockReconciliationService.addScan(current.id, -Math.min(1, current.counted_quantity), userId))}
                  />
                  <CountInput
                    key={current.id}
                    inputRef={bigInput}
                    value={current.counted_at ? current.counted_quantity : null}
                    label={t('count.countedFor', { name: current.product_name })}
                    onCommit={(value) => setCount(current, value)}
                    onInvalid={invalid}
                    onEnter={() => search.current?.focus()}
                    className="!h-12 !w-32 !text-2xl font-semibold"
                  />
                  <IconButton icon={Plus} size="lg" label={t('count.more')} onClick={() => save(() => StockReconciliationService.addScan(current.id, 1, userId))} />
                </div>
              </>
            ) : (
              <p className="flex items-center gap-3 text-ink-muted">
                <ScanLine size={24} strokeWidth={1.5} aria-hidden />
                {t('count.scanPrompt')}
              </p>
            )}
          </Card>

          {notice && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warn-soft px-4 py-2 text-sm text-warn">
              {notice.kind === 'unknown' ? t('count.unknownCode', { code: notice.code }) : notice.kind === 'variants' ? t('count.pickVariant') : t('count.outside', { name: notice.name })}
              {notice.kind === 'outside' && <Button size="sm" onClick={() => addOutside(notice.match)}>{t('count.addAndCount')}</Button>}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <SearchInput
              ref={search}
              value={query}
              onChange={(value) => { setQuery(value); setNotice(undefined); }}
              onKeyDown={(e) => { if (e.key === 'Enter') pickFromSearch(); }}
              placeholder={t('count.search')}
              className="w-72"
            />
            <Segmented
              label={t('count.show')}
              value={filter}
              onChange={(value) => { setFilter(value); setQuery(''); }}
              options={[
                { value: 'todo', label: t('filter.todo'), count: lines.length - counted },
                { value: 'different', label: t('filter.different'), count: different.length },
                { value: 'all', label: t('filter.all'), count: lines.length },
              ]}
            />
            <div className="ml-auto w-52">
              <p className="text-right text-sm tabular-nums text-ink-muted">{t('count.progress', { counted, total: lines.length })}</p>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={lines.length} aria-valuenow={counted} aria-label={t('count.progress', { counted, total: lines.length })}>
                <div className="h-full bg-accent" style={{ width: `${percent}%` }} />
              </div>
            </div>
          </div>
        </div>
      }
    >
      <Card padding="none">
        <DataTable
          columns={columns}
          rows={shown}
          rowKey={(l) => l.id}
          onRowClick={select}
          loading={!catalog}
          empty={
            needle ? (
              <EmptyState icon={SearchX} title={t('count.noMatch', { query: query.trim() })} action={<Button onClick={() => setQuery('')}>{t('count.clearSearch')}</Button>} />
            ) : filter === 'todo' ? (
              <EmptyState
                icon={CheckCircle2}
                title={t('count.allCounted')}
                hint={t('count.allCountedHint')}
                action={<Button variant="primary" onClick={() => setReviewing(true)}>{t('count.review')}</Button>}
              />
            ) : (
              <EmptyState title={t('count.noDifferent')} hint={t('count.noDifferentHint')} />
            )
          }
        />
      </Card>
      <p className="text-sm text-ink-faint">{t('count.leaveHint')}</p>

      {reviewing && <ReviewDialog count={count} lines={sorted} userId={userId} onClose={() => setReviewing(false)} />}
      <Modal
        open={retyped !== undefined}
        size="sm"
        title={t('count.retypeTitle')}
        onClose={closeRetype}
        footer={
          <>
            <Button onClick={() => answer(true)}>{t('count.retypeTypo')}</Button>
            <Button data-autofocus variant="primary" onClick={() => answer(false)}>{t('count.retypeRecount')}</Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink-muted">{t('count.retypeMessage', { name: retyped?.line.product_name })}</p>
      </Modal>
    </Page>
  );
};
