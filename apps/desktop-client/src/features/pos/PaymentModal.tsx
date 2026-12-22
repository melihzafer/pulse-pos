import React, { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { Banknote, CreditCard, Gift, BookOpen, Ticket, Trash2, Wallet, X, type LucideIcon } from 'lucide-react';
import {
  db,
  eurToBgn,
  bgnToEur,
  formatMoney,
  roundMoney,
  sumMoney,
  SaleError,
  useCartStore,
  useSettingsStore,
  type CartItem,
  type CompletedSale,
  type SalePayment,
  type Tender,
} from '@pulse/core-logic';
import { Button, confirm, IconButton, Modal, Segmented } from '../../components/ui';
import { money, parseAmount } from '../../lib/format';
import { decimalSeparator } from './amountEntry';
import { GiftCardRedeemModal } from './GiftCardRedeemModal';
import { PaymentNumpad } from './PaymentNumpad';
import { useScanClaim } from './scanClaim';

interface PaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  total: number;
  items: CartItem[];
  onPay: (input: { payments: SalePayment[]; cashTendered?: number }) => Promise<CompletedSale>;
}

export const PaymentModal: React.FC<PaymentModalProps> = (props) =>
  // Mounted only while open, so every payment starts empty
  props.isOpen ? <PaymentDialog {...props} /> : null;

type Part = SalePayment & { id: string };
type Currency = 'EUR' | 'BGN';

const SHORTCUTS: Record<string, Tender | 'exact'> = {
  c: 'cash', k: 'card', v: 'food_voucher', g: 'gift_card', s: 'store_credit', a: 'on_account', e: 'exact',
};
/** A scanner sends its characters much closer together than a person can type */
const SCAN_GAP_MS = 50;
const NOTES = [5, 10, 20, 50, 100, 200, 500];

/** The next notes a customer is likely to hand over for this amount */
const likelyNotes = (amount: number) =>
  [...new Set(NOTES.map((note) => Math.ceil(amount / note) * note))]
    .filter((value) => value > amount)
    .sort((a, b) => a - b)
    .slice(0, 4);

const Key: React.FC<{ children: string; onAccent?: boolean }> = ({ children, onAccent }) => (
  <kbd className={clsx('rounded border px-1.5 font-sans text-xs font-medium', onAccent ? 'border-white/40' : 'border-line-strong text-ink-faint')}>{children}</kbd>
);

const PaymentDialog: React.FC<PaymentModalProps> = ({ onClose, total: rawTotal, items, onPay }) => {
  const { t } = useTranslation('payment');
  const cartCustomer = useCartStore((s) => s.customer);
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const dual = useSettingsStore((s) => s.enableDualCurrencyDisplay);

  const [parts, setParts] = useState<Part[]>([]);
  const [entry, setEntry] = useState('');
  const [currency, setCurrency] = useState<Currency>('EUR');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** null: closed. Otherwise the number the gift card dialog starts with. */
  const [giftNumber, setGiftNumber] = useState<string | null>(null);
  const savingRef = useRef(false);
  /** True while the question about leaving is open: keys and scans belong to it */
  const asking = useRef(false);
  /** A quick amount is replaced by the next digit instead of being extended */
  const replaceNext = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const shortcutTimer = useRef<number>();
  const lastChar = useRef(0);

  const account = useLiveQuery(async () => {
    if (!cartCustomer) return null;
    const customer = await db.customers.get(cartCustomer.id);
    const debt = await db.customer_debt_accounts
      .where('customer_id').equals(cartCustomer.id)
      .filter((a) => a.workspace_id === workspaceId && a.status === 'active' && !('_deleted' in a && a._deleted))
      .first();
    return { credit: customer?.credit_balance ?? 0, debt };
  }, [cartCustomer?.id, workspaceId]);

  const total = roundMoney(rawTotal);
  const rest = roundMoney(total - sumMoney(parts.map((p) => p.amount)));
  const isBgn = currency === 'BGN';
  const restInCurrency = isBgn ? roundMoney(eurToBgn(rest)) : rest;
  const typed = parseAmount(entry);
  const hasTyped = Number.isFinite(typed) && typed > 0;
  const typedEur = !hasTyped ? 0 : isBgn ? roundMoney(bgnToEur(typed)) : typed;
  const tooMuch = typedEur > total + 1000;
  const covered = rest <= 0 || (!tooMuch && typedEur >= rest);
  const partialCash = !covered && !tooMuch && typedEur > 0;
  const change = covered && rest > 0 ? roundMoney(typedEur - rest) : 0;
  const missing = partialCash ? roundMoney(rest - typedEur) : 0;
  const changeBgn = isBgn && covered ? Math.max(0, roundMoney(typed - restInCurrency)) : roundMoney(eurToBgn(change));

  const separator = decimalSeparator();
  const toEntry = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2).replace('.', separator));

  const sellsGiftCard = items.some((item) => item.giftCard);
  const count = items.reduce((sum, item) => sum + (Number.isInteger(item.quantity) ? item.quantity : 1), 0);
  const paidBy = (method: Tender) => sumMoney(parts.filter((p) => p.method === method).map((p) => p.amount));
  const credit = account ? roundMoney(account.credit - paidBy('store_credit')) : 0;
  const debt = account?.debt;
  const freeLimit = !debt || debt.credit_limit <= 0
    ? Infinity
    : Math.max(0, roundMoney(debt.credit_limit - debt.current_balance - paidBy('on_account')));
  const showCredit = Boolean(account && account.credit > 0);
  const showAccount = Boolean(debt);

  const focusEntry = () => inputRef.current?.select();
  const edit = (next: string) => {
    if (!/^\d{0,13}([.,]\d{0,2})?$/.test(next)) return;
    replaceNext.current = false;
    setError(null);
    setEntry(next);
  };
  const addDigit = (digit: string) => edit(replaceNext.current ? digit : entry + digit);
  const addDecimal = () => edit(replaceNext.current || entry === '' ? `0${separator}` : entry + separator);
  const setQuick = (value: number) => {
    edit(toEntry(value));
    replaceNext.current = true;
    inputRef.current?.focus();
  };

  const pay = async (all: SalePayment[], handedOver: number) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    const payments = all.map(({ method, amount, reference }) => ({ method, amount, reference }));
    const cash = sumMoney(payments.filter((p) => p.method === 'cash').map((p) => p.amount));
    try {
      // A parked or swapped cart can still hold a gift that someone else has taken since
      const gifts = items.flatMap((item) => (item.redeemedFromPifId ? [item.redeemedFromPifId] : []));
      const stored = await db.pay_it_forward.bulkGet(gifts);
      if (new Set(gifts).size !== gifts.length || stored.some((gift) => gift?.status !== 'available')) {
        setError(t('errors.giftGone'));
        savingRef.current = false;
        setSaving(false);
        return;
      }
      // What was handed over is the earlier cash parts plus the cash of the last step
      await onPay({ payments, cashTendered: cash > 0 ? roundMoney(handedOver) : undefined });
    } catch (failure) {
      if (!(failure instanceof SaleError)) console.error('Sale was not stored:', failure);
      setError(t(failure instanceof SaleError ? `errors.${failure.code}` : 'errors.generic'));
      savingRef.current = false;
      setSaving(false);
    }
  };

  /** Cash handed over in two steps stays one payment */
  const withPart = (current: Part[], method: Tender, amount: number, reference?: string): Part[] => {
    const cash = method === 'cash' ? current.find((p) => p.method === 'cash') : undefined;
    return cash
      ? current.map((p) => (p === cash ? { ...p, amount: roundMoney(p.amount + amount) } : p))
      : [...current, { id: crypto.randomUUID(), method, amount, reference }];
  };

  const addPart = (method: Tender, amount: number, reference?: string) => {
    setParts((current) => withPart(current, method, amount, reference));
    setEntry('');
    setError(null);
    inputRef.current?.focus();
  };

  const submit = () => {
    if (savingRef.current) return;
    if (tooMuch) {
      setError(t('errors.tooMuch'));
      focusEntry();
    } else if (covered) {
      const cashBefore = paidBy('cash');
      void pay(rest > 0 ? withPart(parts, 'cash', rest) : parts, cashBefore + (rest > 0 ? typedEur : 0));
    } else if (partialCash) {
      addPart('cash', typedEur);
    } else {
      focusEntry();
    }
  };

  /** How much a payment key takes: the typed part, or everything that is left */
  const takes = (limit = Infinity) => roundMoney(Math.max(0, Math.min(hasTyped ? typedEur : rest, rest, limit)));

  const blocked = (method: Tender): boolean => {
    if (rest <= 0 || saving) return true;
    if (method === 'gift_card') return sellsGiftCard;
    if (method === 'store_credit') return !showCredit || credit <= 0;
    if (method === 'on_account') return !showAccount || freeLimit <= 0;
    return false;
  };

  const tap = (method: Tender) => {
    if (method === 'cash') return focusEntry();
    if (blocked(method)) return;
    if (tooMuch) return setError(t('errors.tooMuch'));
    if (method === 'gift_card') return setGiftNumber('');
    const amount = takes(method === 'store_credit' ? credit : method === 'on_account' ? freeLimit : Infinity);
    if (amount <= 0) return;
    // A card payment for everything that is left needs no second step
    if (method === 'card' && amount === rest) return void pay([...parts, { method, amount }], paidBy('cash'));
    addPart(method, amount);
  };

  const exact = () => {
    if (rest > 0) setQuick(restInCurrency);
  };

  /** Added payments are typed work, and money may already be taken on the card terminal */
  const requestClose = async () => {
    if (savingRef.current || asking.current) return;
    if (parts.length === 0) return onClose();
    asking.current = true;
    window.clearTimeout(shortcutTimer.current);
    const leave = await confirm({
      title: t('discard.title'),
      message: t('discard.message'),
      confirmLabel: t('discard.confirm'),
      danger: true,
    });
    asking.current = false;
    if (leave) onClose();
  };

  // A scan never completes or changes a payment; a gift card scan opens its lookup
  useScanClaim((code) => {
    window.clearTimeout(shortcutTimer.current);
    if (asking.current) return;
    if (/^GC\d{6,}$/i.test(code) && !blocked('gift_card')) setGiftNumber(code);
    else setError(t('errors.scanned'));
  });

  const handleKey = (e: KeyboardEvent) => {
    if (asking.current || giftNumber !== null || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter') {
      if (e.repeat || savingRef.current) e.preventDefault();
      else if (!(e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        submit();
      }
      return;
    }
    if (e.key.length !== 1) return;
    window.clearTimeout(shortcutTimer.current);
    const now = performance.now();
    const fast = now - lastChar.current < SCAN_GAP_MS;
    lastChar.current = now;

    if (/[a-z]/i.test(e.key)) {
      e.preventDefault();
      const action = SHORTCUTS[e.key.toLowerCase()];
      // Wait a moment: a letter followed at once by more characters is a scan, not a shortcut
      if (action && !fast && !e.repeat) shortcutTimer.current = window.setTimeout(() => latest.current.shortcut(action), SCAN_GAP_MS + 10);
    } else if (/[\d.,]/.test(e.key)) {
      const input = inputRef.current;
      if (!input) return;
      // Only focus and caret are set here. The key then types itself, so a scan can be taken back.
      const away = e.target !== input;
      if (away) input.focus();
      if (replaceNext.current && /\d/.test(e.key)) {
        input.select();
        replaceNext.current = false;
      } else if (away) {
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  };

  const shortcut = (action: Tender | 'exact') => (action === 'exact' ? exact() : tap(action));
  const latest = useRef({ handleKey, shortcut });
  latest.current = { handleKey, shortcut };

  useEffect(() => {
    const listener = (e: KeyboardEvent) => latest.current.handleKey(e);
    window.addEventListener('keydown', listener, true);
    return () => {
      window.removeEventListener('keydown', listener, true);
      window.clearTimeout(shortcutTimer.current);
    };
  }, []);

  const methodName = (method: Tender) => t(`method.${method}`);

  const tender = (method: Tender, icon: LucideIcon, key: string, detail?: React.ReactNode, amount?: number) => (
    <Button size="lg" icon={icon} disabled={blocked(method)} onClick={() => tap(method)} className="!h-auto min-h-11 w-full py-0.5">
      {/* Wraps instead of cutting off: the cashier has to read how much is available */}
      <span className="flex min-w-0 flex-1 items-center gap-2 whitespace-normal text-left leading-tight">
        <span className="min-w-0">{methodName(method)}</span>
        <Key>{key}</Key>
        <span className="ml-auto min-w-0 pl-1 text-right text-sm font-normal tabular-nums text-ink-muted">
          {detail ?? (amount !== undefined && rest > 0 ? money(amount) : null)}
        </span>
      </span>
    </Button>
  );

  const description = cartCustomer ? t('itemsFor', { count, name: cartCustomer.name }) : t('items', { count });

  return (
    <>
      <Modal
        open
        size="lg"
        title={t('title')}
        description={description}
        onClose={() => void requestClose()}
        dismissible={!saving}
        onSubmit={submit}
        footer={
          <>
            {/* In the footer, so it can never be scrolled out of sight */}
            {(error || tooMuch) && (
              <p role="alert" className="mr-auto min-w-0 flex-1 basis-56 text-sm font-medium text-bad">
                {error ?? t('errors.tooMuch')}
              </p>
            )}
            <Button size="lg" onClick={() => void requestClose()} disabled={saving}>{t('common.cancel', { ns: 'translation' })}</Button>
            <Button type="submit" variant="primary" size="xl" loading={saving} disabled={!covered && !partialCash} className="min-w-[18rem]" data-testid="payment-complete">
              {partialCash ? t('addCash', { amount: money(typedEur) }) : t('complete')}
              <Key onAccent>Enter</Key>
            </Button>
          </>
        }
      >
        <div data-testid="payment-modal">
          <div className="grid grid-cols-2 gap-5">
            <div className="flex min-w-0 flex-col gap-4">
              <div aria-live="polite">
                <p className="text-sm font-medium text-ink-muted">{rest > 0 ? t('toPay') : t('paidInFull')}</p>
                <p className="mt-1 text-5xl font-semibold tabular-nums text-ink" data-testid="payment-rest">{money(rest)}</p>
                <p className="mt-1 flex min-h-5 flex-wrap gap-x-4 text-sm tabular-nums text-ink-muted">
                  {dual && <span>{formatMoney(eurToBgn(rest), 'BGN')}</span>}
                  {parts.length > 0 && <span>{t('ofTotal', { total: money(total) })}</span>}
                </p>
              </div>

              {parts.length > 0 && (
                <ul aria-label={t('parts')} className="max-h-28 shrink-0 divide-y divide-line overflow-y-auto rounded-lg border border-line">
                  {parts.map((part) => (
                    <li key={part.id} className="flex items-center gap-2 py-1 pl-3 pr-1">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink">{methodName(part.method)}</span>
                        {part.reference && <span className="block truncate font-mono text-xs text-ink-faint">{part.reference}</span>}
                      </span>
                      <span className="text-base font-semibold tabular-nums">{money(part.amount)}</span>
                      <IconButton
                        icon={Trash2}
                        tone="danger"
                        disabled={saving}
                        label={t('removePart', { method: methodName(part.method) })}
                        onClick={() => {
                          setParts((current) => current.filter((p) => p.id !== part.id));
                          setError(null);
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex flex-col gap-1.5">
                <div>
                  <p className="text-sm font-medium text-ink">{t('payWith')}</p>
                  {/* Gives its room to the payment rows once there are some */}
                  {parts.length === 0 && <p className="text-sm text-ink-faint">{t('payWithHint')}</p>}
                </div>
                {tender('card', CreditCard, 'K', undefined, takes())}
                {tender('food_voucher', Ticket, 'V', undefined, takes())}
                {tender('gift_card', Gift, 'G', sellsGiftCard ? t('noGiftForGift') : undefined)}
                {showCredit && tender('store_credit', Wallet, 'S', t('available', { amount: money(credit) }))}
                {showAccount && tender('on_account', BookOpen, 'A', freeLimit === Infinity ? t('noLimit') : t('freeLimit', { amount: money(freeLimit) }))}
              </div>
            </div>

            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex min-h-10 items-center justify-between gap-2">
                <label htmlFor="payment-cash" className="flex items-center gap-2 text-sm font-medium text-ink">
                  <Banknote size={18} className="text-ink-muted" aria-hidden />
                  {t('cashReceived')}
                  <Key>C</Key>
                </label>
                {dual && (
                  <Segmented
                    label={t('currency')}
                    value={currency}
                    onChange={(next: Currency) => {
                      setCurrency(next);
                      setEntry('');
                      inputRef.current?.focus();
                    }}
                    options={[{ value: 'EUR', label: 'EUR' }, { value: 'BGN', label: 'BGN' }]}
                  />
                )}
              </div>

              <div className="relative">
                <input
                  id="payment-cash"
                  data-scan-field
                  ref={inputRef}
                  data-autofocus
                  data-testid="payment-amount-tendered"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={entry}
                  onChange={(e) => edit(e.target.value)}
                  placeholder={toEntry(restInCurrency > 0 ? restInCurrency : 0)}
                  disabled={saving}
                  className="field-control h-14 pl-12 pr-16 text-right text-2xl font-semibold placeholder:font-normal"
                />
                {entry && (
                  <IconButton icon={X} label={t('clear')} onClick={() => { edit(''); inputRef.current?.focus(); }} className="absolute left-1 top-2" />
                )}
                <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm text-ink-faint" aria-hidden>{currency}</span>
              </div>

              <div role="group" aria-label={t('quick')} className="grid grid-cols-3 gap-2">
                <Button size="lg" disabled={rest <= 0} onClick={exact} className="col-span-2 !px-2">
                  {t('exact')}
                  {rest > 0 && <span className="tabular-nums text-ink-muted">{toEntry(restInCurrency)}</span>}
                  <Key>E</Key>
                </Button>
                {likelyNotes(Math.max(0, restInCurrency)).map((note) => (
                  <Button key={note} size="lg" disabled={rest <= 0} onClick={() => setQuick(note)} className="tabular-nums !px-2">{note}</Button>
                ))}
              </div>

              <PaymentNumpad
                onDigit={(d) => { addDigit(d); inputRef.current?.focus(); }}
                onDecimal={() => { addDecimal(); inputRef.current?.focus(); }}
                onBackspace={() => { edit(entry.slice(0, -1)); inputRef.current?.focus(); }}
                decimalLabel={separator}
                backspaceLabel={t('backspace')}
                label={t('numpad')}
              />

              <div className="flex min-h-[4.5rem] items-center justify-between gap-3 rounded-lg bg-surface-sunken px-4 py-2" aria-live="polite">
                <span className="text-sm font-medium text-ink-muted">{missing > 0 ? t('missing') : t('change')}</span>
                <span className="text-right">
                  <span className={clsx('block text-3xl font-semibold tabular-nums', missing > 0 ? 'text-warn' : change > 0 ? 'text-good' : 'text-ink')} data-testid="payment-change">
                    {money(missing > 0 ? missing : change)}
                  </span>
                  {dual && change > 0 && <span className="block text-sm tabular-nums text-ink-muted">{formatMoney(changeBgn, 'BGN')}</span>}
                  {isBgn && hasTyped && change <= 0 && <span className="block text-sm tabular-nums text-ink-muted">{t('inEur', { amount: money(typedEur) })}</span>}
                </span>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      <GiftCardRedeemModal
        isOpen={giftNumber !== null}
        initialNumber={giftNumber ?? ''}
        onClose={() => setGiftNumber(null)}
        maxAmount={takes()}
        usedNumbers={parts.flatMap((p) => (p.method === 'gift_card' && p.reference ? [p.reference] : []))}
        onRedeem={(cardNumber, amount) => addPart('gift_card', amount, cardNumber)}
      />
    </>
  );
};
