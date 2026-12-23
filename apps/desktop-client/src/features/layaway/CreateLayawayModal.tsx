import React, { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { Package, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { db, LAYAWAY, LayawayService, logActivity, roundMoney, sumMoney, usePerson, useSettingsStore, type LocalCustomer } from '@pulse/core-logic';
import { Button, confirm, EmptyState, Field, IconButton, Input, Modal, SearchInput, Textarea } from '../../components/ui';
import { useBusiness } from '../../hooks/useBusiness';
import { usePermission } from '../../hooks/usePermission';
import { amountText, formatNumber, locale, money, parseAmount } from '../../lib/format';
import { parseQuantity } from '../locations/quantity';
import { searchProducts, useRegisterProducts, type RegisterProduct } from '../pos/catalog';
import { useScanClaim } from '../pos/scanClaim';
import { CustomerPicker } from '../customers/CustomerPicker';
import { TenderChoice, type Tender } from '../customers/PaymentDialog';
import { layawayError } from './errors';
import { printLayawaySlip } from './slip';

interface CreateLayawayModalProps {
  /** Set when the order is started from a customer, who is then already chosen */
  customerId?: string;
  onClose: () => void;
  onCreated: (layawayId: string) => void;
}

interface Line {
  product: RegisterProduct;
  /** As typed */
  quantity: string;
}

type Step = 1 | 2 | 3;
const SHOWN = 40;
/** A click or Enter this soon after a step opens was meant for the step before it */
const SETTLE_MS = 500;

const fold = (text: string) => text.toLocaleLowerCase(locale());

/** Whole words first, then word starts: "cola" must offer the cola before the chocolate */
function bestFirst(products: RegisterProduct[], query: string): RegisterProduct[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return products;
  const score = (product: RegisterProduct) => {
    const parts = fold(product.name).split(/[^\p{L}\p{N}]+/u);
    return words.reduce((sum, word) => sum + (parts.includes(word) ? 0 : parts.some((part) => part.startsWith(word)) ? 1 : 2), 0);
  };
  return [...products].sort((a, b) => score(a) - score(b));
}

export const CreateLayawayModal: React.FC<CreateLayawayModalProps> = ({ customerId, onClose, onCreated }) => {
  const { t } = useTranslation('customers');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const person = usePerson();
  const shop = useBusiness();
  const canSell = usePermission('pos.sell');
  const { products, variants } = useRegisterProducts(workspaceId);
  const [step, setStep] = useState<Step>(customerId ? 2 : 1);
  const [customer, setCustomer] = useState<LocalCustomer | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [search, setSearch] = useState('');
  /** null follows the minimum, so it stays right when the items change */
  const [depositText, setDepositText] = useState<string | null>(null);
  const [method, setMethod] = useState<Tender>('cash');
  const [feeText, setFeeText] = useState(String(LAYAWAY.restockingFeePercent));
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const openedAt = useRef(0);
  /** A second Enter in the same tick still sees the old state */
  const busy = useRef(false);
  useEffect(() => { openedAt.current = performance.now(); }, [step]);
  const justOpened = () => performance.now() - openedAt.current < SETTLE_MS;

  useEffect(() => {
    if (!customerId) return;
    void db.customers.get(customerId).then((found) => {
      if (found && !found._deleted) setCustomer(found);
      else setStep(1);
    });
  }, [customerId]);

  const inStock = useMemo(() => products.filter((p) => p.stock_quantity > 0), [products]);
  const found = bestFirst(searchProducts(inStock, variants, search), search);
  // Weighed goods are typed to the gram
  const quantityOf = (line: Line) => parseQuantity(line.quantity);
  const lineError = (line: Line) => {
    const quantity = quantityOf(line);
    if (!(quantity > 0)) return t('layaway.badQuantity');
    return quantity > line.product.stock_quantity ? t('layaway.onlyStock', { count: line.product.stock_quantity }) : '';
  };
  const subtotal = (line: Line) => roundMoney((quantityOf(line) || 0) * line.product.sale_price);
  const total = sumMoney(lines.map(subtotal));
  const itemsReady = lines.length > 0 && total > 0 && lines.every((l) => !lineError(l));

  const minimum = LayawayService.minimumDeposit(total);
  const deposit = depositText === null ? minimum : parseAmount(depositText);
  const depositProblem = !(deposit >= minimum) || deposit <= 0
    ? t('layaway.atLeast', { amount: money(minimum), percent: LAYAWAY.minDepositPercent })
    : deposit > total ? t('pay.tooMuch', { amount: money(total) }) : '';
  const fee = parseAmount(feeText);
  const feeProblem = !(fee >= 0 && fee <= 100) ? t('layaway.badFee') : '';

  const add = (product: RegisterProduct) => {
    setLines((current) => {
      const line = current.find((l) => l.product.id === product.id);
      if (!line) return [...current, { product, quantity: '1' }];
      const next = Math.min(product.stock_quantity, (quantityOf(line) || 0) + 1);
      return current.map((l) => (l === line ? { ...l, quantity: String(next) } : l));
    });
    setSearch('');
  };

  const addByCode = (code: string) => {
    const hit = inStock.find((p) => p.barcode === code || p.sku === code);
    if (hit) add(hit);
    else toast.error(t('layaway.noCode', { code }));
  };
  useScanClaim((code) => { if (step === 2) addByCode(code); });

  const close = async () => {
    if (lines.length > 0) {
      const ok = await confirm({ title: t('layaway.discardTitle'), message: t('layaway.discardMessage'), confirmLabel: t('layaway.discard'), danger: true });
      if (!ok) return;
    }
    onClose();
  };

  const create = async () => {
    if (!canSell || !customer || !person || !itemsReady || depositProblem || feeProblem || busy.current || justOpened()) return;
    busy.current = true;
    setSaving(true);
    try {
      const { order, items, payment } = await LayawayService.createLayawayOrder(workspaceId, {
        customerId: customer.id,
        userId: person.id,
        items: lines.map((l) => ({ productId: l.product.id, quantity: quantityOf(l), unitPrice: l.product.sale_price })),
        depositAmount: deposit,
        paymentMethod: method,
        restockingFeePercent: fee,
        notes: note.trim() || undefined,
      });
      await logActivity('create', 'layaway', t('log.layawayCreated', { number: order.order_number, name: customer.name, total: money(order.total), amount: money(deposit) }), order.id);
      toast.success(t('layaway.created', { number: order.order_number }), {
        action: { label: t('slip.print'), onClick: () => void printLayawaySlip({ order, items, refunds: [], customer, shop, payment, t }) },
      });
      onCreated(order.id);
    } catch (error) {
      console.error('Layaway was not created:', error);
      toast.error(layawayError(error, t));
      busy.current = false;
      setSaving(false);
    }
  };

  const steps: Array<[Step, string, boolean]> = [
    [1, t('layaway.stepCustomer'), true],
    [2, t('layaway.stepItems'), Boolean(customer)],
    [3, t('layaway.stepPayment'), Boolean(customer) && itemsReady],
  ];

  return (
    <Modal
      open
      size="xl"
      title={t('layaway.new')}
      onClose={() => void close()}
      onSubmit={step === 3 ? create : undefined}
      dismissible={!saving}
      footer={
        <>
          {step === 1 ? <Button key="cancel" className="mr-auto" onClick={() => void close()}>{t('cancel')}</Button>
            : <Button key="back" className="mr-auto" disabled={saving} onClick={() => setStep(step === 3 ? 2 : 1)}>{t('back')}</Button>}
          {step > 1 && <p className="mr-2 text-sm text-ink-muted">{t('layaway.total')} <span className="ml-1 text-xl font-semibold tabular-nums text-ink">{money(total)}</span></p>}
          {step === 1 && customer && <Button key="next1" variant="primary" onClick={() => setStep(2)}>{t('next')}</Button>}
          {step === 2 && <Button key="next2" variant="primary" disabled={!itemsReady} onClick={() => setStep(3)}>{t('next')}</Button>}
          {step === 3 && (
            <Button key="create" type="submit" variant="primary" size="lg" loading={saving} onClick={(e) => { if (e.detail > 1) e.preventDefault(); }} disabled={Boolean(depositProblem || feeProblem)}>
              {depositProblem ? t('layaway.create') : t('layaway.createTake', { amount: money(deposit) })}
            </Button>
          )}
        </>
      }
    >
      <ol className="mb-4 flex gap-1 border-b border-line">
        {steps.map(([number, label, open]) => (
          <li key={number}>
            <button
              type="button"
              disabled={!open || saving}
              aria-current={step === number ? 'step' : undefined}
              onClick={() => setStep(number)}
              className={clsx('-mb-px flex h-10 items-center gap-2 border-b-2 px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50', step === number ? 'border-accent text-accent-ink' : 'border-transparent text-ink-muted')}
            >
              <span className="tabular-nums">{number}.</span>
              {label}
              {number === 1 && customer && <span className="max-w-40 truncate text-ink-faint">{customer.name}</span>}
            </button>
          </li>
        ))}
      </ol>

      {/* One height for all steps, so the dialog and its buttons do not jump between them */}
      <div className="min-h-[26rem]">
        {step === 1 && (
          <div className="mx-auto max-w-xl">
            <CustomerPicker selectedId={customer?.id} onPick={(picked) => { setCustomer(picked); setStep(2); }} />
          </div>
        )}

        {step === 2 && (
          <div className="grid grid-cols-2 gap-5">
            <div className="min-w-0 space-y-3">
              <SearchInput
                autoFocus
                value={search}
                onChange={setSearch}
                placeholder={t('layaway.searchProducts')}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  const code = search.trim();
                  const exact = inStock.find((p) => p.barcode === code || p.sku === code) ?? (code ? found[0] : undefined);
                  if (exact) add(exact);
                }}
              />
              <ul className="h-80 overflow-y-auto rounded-lg border border-line">
                {found.slice(0, SHOWN).map((product) => (
                  <li key={product.id} className="border-b border-line last:border-0">
                    <button type="button" onClick={() => { if (!justOpened()) add(product); }} className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-sunken focus-visible:outline-offset-[-2px]">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{product.name}</span>
                        <span className="block text-sm text-ink-muted">{t('layaway.inStock', { count: product.stock_quantity })}</span>
                      </span>
                      <span className="font-semibold tabular-nums">{money(product.sale_price)}</span>
                      <Plus size={18} className="text-accent-ink" aria-hidden />
                    </button>
                  </li>
                ))}
                {found.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-muted">{t('layaway.noProducts')}</li>}
                {found.length > SHOWN && <li className="px-3 py-2 text-center text-sm text-ink-faint">{t('picker.more', { count: found.length - SHOWN })}</li>}
              </ul>
            </div>
            <div className="min-w-0">
              {lines.length === 0 ? <EmptyState icon={Package} title={t('layaway.noItems')} hint={t('layaway.noItemsHint')} /> : (
                <ul className="max-h-[23rem] space-y-2 overflow-y-auto pr-1" aria-label={t('layaway.items')}>
                  {lines.map((line) => {
                    const error = lineError(line);
                    return (
                      <li key={line.product.id} className="border-b border-line pb-2 last:border-0">
                        <div className="flex items-center gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{line.product.name}</p>
                            <p className="text-sm text-ink-muted">{money(line.product.sale_price)}</p>
                          </div>
                          <Input
                            className="!w-20 text-right"
                            inputMode="decimal"
                            aria-label={t('layaway.quantityOf', { name: line.product.name })}
                            aria-invalid={error ? true : undefined}
                            value={line.quantity}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => setLines((current) => current.map((l) => (l === line ? { ...l, quantity: e.target.value } : l)))}
                          />
                          <span className="w-20 text-right font-semibold tabular-nums">{money(subtotal(line))}</span>
                          <IconButton tone="danger" icon={Trash2} label={t('layaway.removeItem', { name: line.product.name })} onClick={() => setLines((current) => current.filter((l) => l !== line))} />
                        </div>
                        {error && <p className="text-right text-sm text-bad" role="alert">{error}</p>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="grid grid-cols-2 gap-6">
            <div className="min-w-0 space-y-4">
              <Field label={t('layaway.firstPayment')} required error={depositProblem || undefined} hint={t('layaway.leftAfter', { amount: money(roundMoney(total - (deposit || 0))) })}>
                <Input
                  autoFocus
                  inputMode="decimal"
                  className="!h-12 text-right !text-xl"
                  value={depositText ?? amountText(minimum)}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setDepositText(e.target.value)}
                />
              </Field>
              <div className="grid grid-cols-3 gap-2">
                <Button onClick={() => setDepositText(null)}>{t('layaway.minimum', { percent: LAYAWAY.minDepositPercent })}</Button>
                <Button onClick={() => setDepositText(amountText(roundMoney(total / 2)))}>{t('layaway.half')}</Button>
                <Button onClick={() => setDepositText(amountText(total))}>{t('layaway.full')}</Button>
              </div>
              <TenderChoice value={method} onChange={setMethod} />
            </div>
            <div className="min-w-0 space-y-4">
              <ul className="max-h-36 space-y-1 overflow-y-auto text-sm">
                {lines.map((line) => (
                  <li key={line.product.id} className="flex justify-between gap-3">
                    <span className="min-w-0 truncate">{formatNumber(quantityOf(line), 2)} × {line.product.name}</span>
                    <span className="tabular-nums">{money(subtotal(line))}</span>
                  </li>
                ))}
              </ul>
              <p className="border-t border-line pt-2 text-sm text-ink-muted">{t('layaway.pricesInclude')}</p>
              <Field label={t('layaway.feePercent')} hint={t('layaway.feeHint')} error={feeProblem || undefined}>
                <Input inputMode="decimal" value={feeText} onChange={(e) => setFeeText(e.target.value)} />
              </Field>
              <Field label={t('layaway.note')}>
                <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
