import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { StockTransferService, logActivity, signedInPerson, type Location, type StockLine } from '@pulse/core-logic';
import { Button, Field, IconButton, Input, Modal, SearchInput, Select } from '../../components/ui';
import { formatNumber } from '../../lib/format';
import { mayLeave, useUnsavedChanges } from '../../lib/unsaved';
import { usePermission } from '../../hooks/usePermission';
import { parseQuantity } from './quantity';
import { transferMessage } from './transferMessage';

interface Props {
  locations: Location[];
  tillId: string;
  workspaceId: string;
  onClose: () => void;
}

const SHOWN = 6;

export const NewTransferDialog: React.FC<Props> = ({ locations, tillId, workspaceId, onClose }) => {
  const { t } = useTranslation('settings');
  const canTransfer = usePermission('locations.transfer');
  const [from, setFrom] = useState(tillId);
  const [to, setTo] = useState(() => locations.find((l) => l.id !== tillId)?.id ?? '');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Array<{ key: string; quantity: string }>>([]);
  const [notes, setNotes] = useState('');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState<'save' | 'send' | null>(null);
  useUnsavedChanges(picked.length > 0);
  const searchBox = useRef<HTMLInputElement>(null);
  // State alone is too late for two clicks in the same moment
  const busy = useRef(false);
  const stock = useLiveQuery(async () => ({ from, lines: await StockTransferService.getStock(workspaceId, from) }), [workspaceId, from]);
  const lines = stock?.from === from ? stock.lines : undefined;

  const byKey = new Map(lines?.map((l) => [l.key, l]));
  const needle = search.trim().toLocaleLowerCase();
  const available = lines?.filter((l) => l.quantity > 0) ?? [];
  // Names that start with what was typed come first, so Enter takes the obvious one
  const starts = (l: StockLine) => Number(l.name.toLocaleLowerCase().startsWith(needle));
  const matches = needle
    ? available
      .filter((l) => l.name.toLocaleLowerCase().includes(needle) || l.codes.some((c) => c.code.toLocaleLowerCase().includes(needle)))
      .sort((a, b) => starts(b) - starts(a))
      .slice(0, SHOWN)
    : [];

  const add = (line: StockLine, units = 1) => {
    setPicked((list) => {
      const found = list.find((p) => p.key === line.key);
      if (!found) return [...list, { key: line.key, quantity: String(Math.min(units, line.quantity)) }];
      // Scanned again: one more
      return list.map((p) => (p === found ? { ...p, quantity: String(Math.round(((parseQuantity(p.quantity) || 0) + units) * 1000) / 1000) } : p));
    });
    setSearch('');
    setProblem('');
    searchBox.current?.focus();
  };

  /** Enter in the search box: a scanned code first, otherwise the first match */
  const enter = () => {
    for (const line of available) {
      const code = line.codes.find((c) => c.code.toLocaleLowerCase() === needle);
      if (code) return add(line, code.units);
    }
    if (matches[0]) add(matches[0]);
  };

  const amount = (p: { key: string; quantity: string }) => {
    const line = byKey.get(p.key);
    const quantity = parseQuantity(p.quantity);
    if (!(quantity > 0)) return { quantity, error: t('transfers.error.INVALID_QUANTITY') };
    if (line && quantity > line.quantity) return { quantity, error: t('transfers.only', { amount: formatNumber(line.quantity, 3) }) };
    return { quantity, error: undefined };
  };

  const nameOf = (id: string) => locations.find((l) => l.id === id)?.name ?? '';

  const save = async (send: boolean) => {
    if (!canTransfer) return;
    const person = signedInPerson();
    if (busy.current || !person) return;
    if (!to) return setProblem(t('transfers.chooseTo'));
    if (picked.length === 0) return setProblem(t('transfers.error.NO_ITEMS'));
    if (picked.some((p) => amount(p).error)) return setProblem(t('transfers.fixQuantities'));
    busy.current = true;
    setSaving(send ? 'send' : 'save');
    try {
      const transfer = await StockTransferService.createTransfer({
        workspaceId, fromLocationId: from, toLocationId: to, userId: person.id, notes, send,
        items: picked.map((p) => {
          const line = byKey.get(p.key);
          return { productId: line?.productId ?? p.key, variantId: line?.variantId, quantity: parseQuantity(p.quantity) };
        }),
      });
      await logActivity('create', 'stock_transfer', `${send ? 'Sent' : 'Created'} transfer ${transfer.transfer_number} from ${nameOf(from)} to ${nameOf(to)}`, transfer.id);
      toast.success(t(send ? 'transfers.sentToast' : 'transfers.createdToast', { number: transfer.transfer_number }));
      onClose();
    } catch (error) {
      busy.current = false;
      setSaving(null);
      setProblem(transferMessage(error, t));
    }
  };

  /** Picked products are typed work, so closing asks first. Leaving through the sidebar does too. */
  const close = async () => {
    if (await mayLeave()) onClose();
  };

  return (
    <Modal
      open
      size="lg"
      title={t('transfers.new')}
      onClose={() => void close()}
      onSubmit={() => void save(false)}
      dismissible={!saving}
      footer={
        <>
          {problem && <p role="alert" className="mr-auto text-sm text-bad">{problem}</p>}
          <Button onClick={() => void close()} disabled={Boolean(saving)}>{t('cancel')}</Button>
          <Button type="submit" loading={saving === 'save'} disabled={!canTransfer || Boolean(saving)}>{t('transfers.create')}</Button>
          <Button variant="primary" loading={saving === 'send'} disabled={!canTransfer || Boolean(saving)} onClick={() => void save(true)}>{t('transfers.createAndSend')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('transfers.from')} required>
            <Select
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setPicked([]);
                if (e.target.value === to) setTo(from);
              }}
            >
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label={t('transfers.to')} required>
            <Select value={to} onChange={(e) => setTo(e.target.value)}>
              {locations.filter((l) => l.id !== from).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
        </div>

        {lines && available.length === 0 ? (
          <p className="rounded-lg bg-surface-sunken p-3 text-sm text-ink-muted">{t('transfers.nothingThere', { name: nameOf(from) })}</p>
        ) : (
          <div>
            <SearchInput
              ref={searchBox}
              data-autofocus
              value={search}
              onChange={setSearch}
              placeholder={t('transfers.addProduct')}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                enter();
              }}
            />
            {needle && (
              <ul className="mt-1 divide-y divide-line overflow-hidden rounded-lg border border-line">
                {matches.map((line) => (
                  <li key={line.key}>
                    <button type="button" onClick={() => add(line)} className="flex min-h-10 w-full items-center justify-between gap-4 px-3 py-2 text-left text-sm hover:bg-surface-sunken focus-visible:outline-offset-[-2px]">
                      <span className="min-w-0 truncate text-ink">{line.name}</span>
                      <span className="shrink-0 tabular-nums text-ink-muted">{t('transfers.inStock', { amount: formatNumber(line.quantity, 3) })}</span>
                    </button>
                  </li>
                ))}
                {matches.length === 0 && <li className="px-3 py-2 text-sm text-ink-muted">{t('transfers.noProduct')}</li>}
              </ul>
            )}
          </div>
        )}

        {picked.length > 0 && (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-ink-muted">
                <th scope="col" className="h-9 text-left font-medium">{t('transfers.product')}</th>
                <th scope="col" className="w-28 px-3 text-right font-medium">{t('transfers.available')}</th>
                <th scope="col" className="w-32 text-right font-medium">{t('transfers.quantity')}</th>
                <th scope="col" className="w-10"><span className="sr-only">{t('transfers.remove', { name: '' })}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {picked.map((p) => {
                const line = byKey.get(p.key);
                const { error } = amount(p);
                return (
                  <tr key={p.key}>
                    <td className="py-2 text-ink">
                      {line?.name}
                      {error && <span className="block text-bad">{error}</span>}
                    </td>
                    <td className="px-3 text-right tabular-nums text-ink-muted">{formatNumber(line?.quantity ?? 0, 3)}</td>
                    <td className="py-2">
                      <Input
                        className="text-right tabular-nums"
                        inputMode="decimal"
                        aria-label={t('transfers.quantityOf', { name: line?.name ?? '' })}
                        aria-invalid={error ? true : undefined}
                        value={p.quantity}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          setProblem('');
                          setPicked((list) => list.map((x) => (x.key === p.key ? { ...x, quantity: e.target.value } : x)));
                        }}
                        // Back to the search box, ready for the next scan
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); searchBox.current?.focus(); } }}
                      />
                    </td>
                    <td className="text-right">
                      <IconButton icon={X} label={t('transfers.remove', { name: line?.name ?? '' })} onClick={() => setPicked((list) => list.filter((x) => x.key !== p.key))} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        <Field label={t('transfers.notes')}>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
};
