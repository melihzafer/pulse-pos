import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { Ban, Gift, StickyNote } from 'lucide-react';
import { toast } from 'sonner';
import { db, GiftCardService, logActivity, sumMoney, useAuthStore, useSettingsStore, type GiftCard } from '@pulse/core-logic';
import { askText, Badge, Button, confirm, DataTable, EmptyState, IconButton, Modal, SearchInput, type Column, type Tone } from '../../components/ui';
import { formatDate, locale, money } from '../../lib/format';
import { useScanClaim } from './scanClaim';

interface GiftCardsDialogProps {
  open: boolean;
  onClose: () => void;
}

export const GiftCardsDialog: React.FC<GiftCardsDialogProps> = (props) => (props.open ? <CardsDialog {...props} /> : null);

type Row = GiftCard & { customer?: string };
type State = 'active' | 'used' | 'off';
const TONE: Record<State, Tone> = { active: 'good', used: 'neutral', off: 'warn' };
const stateOf = (card: GiftCard): State => (card.balance <= 0 ? 'used' : card.is_active ? 'active' : 'off');

const CardsDialog: React.FC<GiftCardsDialogProps> = ({ onClose }) => {
  const { t } = useTranslation('payment');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canManage = useAuthStore((s) => s.hasPermission('customers.credit'));
  const [search, setSearch] = useState('');
  const [attempt, setAttempt] = useState(0);

  useScanClaim(setSearch);

  const scanned = GiftCardService.normalizeCardNumber(search);
  // A card is as good as cash: without the permission, only a card whose whole number is known is read
  const onlyNumber = canManage ? '' : scanned;

  const cards = useLiveQuery(async (): Promise<Row[] | null> => {
    try {
      if (!canManage) {
        const card = await GiftCardService.getGiftCard(onlyNumber);
        return card && card.workspace_id === workspaceId ? [card] : [];
      }
      const found = await GiftCardService.getGiftCards(workspaceId);
      const customers = await db.customers.bulkGet(found.map((c) => c.sold_to_customer_id ?? ''));
      return found.map((card, i) => ({ ...card, customer: customers[i]?.name }));
    } catch (error) {
      console.error('Gift cards could not be loaded:', error);
      return null;
    }
  }, [workspaceId, attempt, canManage, onlyNumber]);

  const lower = (text: string) => text.toLocaleLowerCase(locale());
  const wanted = lower(search.trim());
  const rows = (cards ?? []).filter(
    (card) => !wanted || card.card_number.includes(scanned) || lower(`${card.customer ?? ''} ${card.notes ?? ''}`).includes(wanted)
  );
  const exact = (cards ?? []).find((card) => card.card_number === scanned);
  const outstanding = sumMoney((cards ?? []).filter((c) => stateOf(c) === 'active').map((c) => c.balance));

  const editNote = async (card: Row) => {
    if (!canManage) return;
    const note = await askText({
      title: t('cards.noteTitle'),
      message: card.card_number,
      label: t('cards.note'),
      placeholder: t('cards.notePlaceholder'),
      initialValue: card.notes ?? '',
      confirmLabel: t('cards.saveNote'),
    });
    if (note === null) return;
    try {
      await GiftCardService.setNotes(card.id, note);
      await logActivity('update', 'gift_card', t('cards.noteLog', { number: card.card_number }), card.id);
      toast.success(t('cards.noteSaved', { number: card.card_number }));
    } catch (error) {
      console.error('Note was not saved:', error);
      toast.error(t('common.saveFailed', { ns: 'translation' }));
    }
  };

  const deactivate = async (card: Row) => {
    if (!canManage) return;
    const values = { number: card.card_number, amount: money(card.balance) };
    const ok = await confirm({
      title: t('cards.deactivateTitle'),
      message: t('cards.deactivateMessage', values),
      confirmLabel: t('cards.deactivateConfirm'),
      danger: true,
    });
    if (!ok) return;
    try {
      await GiftCardService.deactivateGiftCard(card.id);
      await logActivity('update', 'gift_card', t('cards.log', values), card.id);
      toast.success(t('cards.deactivated', values));
    } catch (error) {
      console.error('Card was not deactivated:', error);
      toast.error(t('common.saveFailed', { ns: 'translation' }));
    }
  };

  const columns: Column<Row>[] = [
    {
      key: 'number',
      header: t('cards.number'),
      cell: (card) => (
        <>
          <span className="block whitespace-nowrap font-mono">{card.card_number}</span>
          {(card.customer || card.notes) && (
            <span className="block max-w-[14rem] truncate text-ink-muted" title={[card.customer, card.notes].filter(Boolean).join(', ')}>
              {[card.customer, card.notes].filter(Boolean).join(', ')}
            </span>
          )}
        </>
      ),
    },
    { key: 'issued', header: t('cards.issued'), cell: (c) => <span className="whitespace-nowrap">{formatDate(c.issued_date)}</span>, sortValue: (c) => c.issued_date },
    { key: 'value', header: t('cards.value'), align: 'right', cell: (c) => money(c.original_amount), sortValue: (c) => c.original_amount },
    { key: 'balance', header: t('cards.balance'), align: 'right', cell: (c) => <span className="font-semibold">{money(c.balance)}</span>, sortValue: (c) => c.balance },
    { key: 'status', header: t('cards.status'), cell: (c) => <Badge tone={TONE[stateOf(c)]}>{t(`cards.${stateOf(c)}`)}</Badge> },
  ];

  return (
    <Modal
      open
      size={canManage ? 'xl' : 'md'}
      title={t('cards.title')}
      description={t(canManage ? 'cards.description' : 'cards.checkDescription')}
      onClose={onClose}
      flush
      footer={
        <>
          {canManage && outstanding > 0 && <p className="mr-auto text-sm tabular-nums text-ink-muted">{t('cards.outstanding', { amount: money(outstanding) })}</p>}
          <Button onClick={onClose}>{t('common.close', { ns: 'translation' })}</Button>
        </>
      }
    >
      <div className={canManage ? 'flex h-[min(32rem,62vh)] flex-col' : 'flex flex-col'}>
        <div className="space-y-3 border-b border-line p-4">
          <SearchInput data-autofocus value={search} onChange={setSearch} placeholder={t(canManage ? 'cards.search' : 'cards.checkSearch')} />
          {exact && (
            <div className="flex items-center justify-between gap-4 rounded-lg bg-surface-sunken px-4 py-2" role="status">
              <span className="min-w-0 text-sm text-ink-muted">{t('cards.balanceOf', { number: exact.card_number })}</span>
              <span className="flex items-center gap-3">
                <Badge tone={TONE[stateOf(exact)]}>{t(`cards.${stateOf(exact)}`)}</Badge>
                <span className="text-2xl font-semibold tabular-nums">{money(exact.balance)}</span>
              </span>
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {cards === null ? (
            <EmptyState
              title={t('common.loadFailed', { ns: 'translation' })}
              action={<Button onClick={() => setAttempt((n) => n + 1)}>{t('cards.retry')}</Button>}
            />
          ) : !canManage ? (
            !exact && <EmptyState icon={Gift} title={t(scanned ? 'cards.checkNone' : 'cards.checkEmpty')} hint={t('cards.checkHint')} />
          ) : (
            <DataTable
              caption={t('cards.title')}
              columns={columns}
              rows={rows}
              rowKey={(card) => card.id}
              loading={cards === undefined}
              empty={
                wanted
                  ? <EmptyState title={t('cards.noMatch')} action={<Button onClick={() => setSearch('')}>{t('cards.clearSearch')}</Button>} />
                  : <EmptyState icon={Gift} title={t('cards.emptyTitle')} hint={t('cards.emptyHint')} />
              }
              actions={canManage ? (card) => (
                <>
                  <IconButton icon={StickyNote} label={t('cards.editNote', { number: card.card_number })} onClick={() => void editNote(card)} />
                  <IconButton
                    icon={Ban}
                    tone="danger"
                    disabled={stateOf(card) !== 'active'}
                    label={t('cards.deactivate', { number: card.card_number })}
                    onClick={() => void deactivate(card)}
                  />
                </>
              ) : undefined}
            />
          )}
        </div>
      </div>
    </Modal>
  );
};
