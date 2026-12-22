import React, { useEffect, useId, useRef, useState } from 'react';
import clsx from 'clsx';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { Eye, UserPlus } from 'lucide-react';
import { logActivity, useSettingsStore, type LocalCustomer } from '@pulse/core-logic';
import { Badge, Button, Field, IconButton, Input, SearchInput, SkeletonRows } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { money } from '../../lib/format';
import { accountsByCustomer, bareNumber, createCustomer, liveCustomers, matchesCustomer, samePhone } from './data';

const SHOWN = 50;

interface CustomerPickerProps {
  onPick: (customer: LocalCustomer) => void;
  onViewProfile?: (customerId: string) => void;
  /** Id of the customer already chosen, to mark it in the list */
  selectedId?: string;
}

/**
 * Finds a customer by name, phone or email, with the arrow keys and Enter, and adds a new
 * one without leaving the dialog it is in. Used at the register, on layaway and for debt.
 */
export const CustomerPicker: React.FC<CustomerPickerProps> = ({ onPick, onViewProfile, selectedId }) => {
  const { t } = useTranslation('customers');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canAdd = usePermission('customers.edit');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [adding, setAdding] = useState(false);
  const listId = useId();
  const list = useRef<HTMLUListElement>(null);

  const data = useLiveQuery(async () => {
    const [customers, accounts] = await Promise.all([liveCustomers(workspaceId), accountsByCustomer(workspaceId)]);
    customers.sort((a, b) => a.name.localeCompare(b.name));
    return { customers, accounts };
  }, [workspaceId]);

  const matches = (data?.customers ?? []).filter((c) => matchesCustomer(c, query));
  const shown = matches.slice(0, SHOWN);
  // The "new customer" line is the last choice, so the arrows reach it too
  const count = shown.length + (canAdd ? 1 : 0);
  const current = Math.min(active, Math.max(0, count - 1));

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  if (adding) {
    return <QuickAdd typed={query} customers={data?.customers ?? []} onPick={onPick} onBack={() => setAdding(false)} />;
  }

  const choose = (index: number) => {
    if (index < shown.length) onPick(shown[index]);
    else if (canAdd) setAdding(true);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (count) setActive((current + (e.key === 'ArrowDown' ? 1 : count - 1)) % count);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (count) choose(current);
    }
  };

  return (
    <div className="space-y-3">
      <SearchInput
        data-autofocus
        autoFocus
        value={query}
        onChange={(value) => { setQuery(value); setActive(0); }}
        onKeyDown={onKeyDown}
        placeholder={t('picker.search')}
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={count ? `${listId}-${current}` : undefined}
      />
      {!data ? <SkeletonRows rows={4} className="!p-0" /> : (
        <ul ref={list} id={listId} role="listbox" aria-label={t('picker.results')} className="h-80 space-y-0.5 overflow-y-auto">
          {shown.map((customer, i) => {
            const owes = data.accounts.get(customer.id)?.current_balance ?? 0;
            const credit = customer.credit_balance ?? 0;
            return (
              <li key={customer.id} id={`${listId}-${i}`} role="option" aria-selected={i === current} className={clsx('flex items-center gap-1 rounded-lg', i === current ? 'bg-accent-soft' : 'hover:bg-surface-sunken')}>
                <button type="button" tabIndex={-1} onClick={() => onPick(customer)} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-medium text-ink">{customer.name}</span>
                    <span className="block truncate text-sm text-ink-muted">{customer.phone || customer.email || t('noContact')}</span>
                  </span>
                  {customer.id === selectedId && <Badge tone="accent">{t('picker.chosen')}</Badge>}
                  {credit > 0 && <Badge tone="good">{t('picker.credit', { amount: money(credit) })}</Badge>}
                  {owes > 0 && <Badge tone="warn">{t('picker.owes', { amount: money(owes) })}</Badge>}
                </button>
                {onViewProfile && (
                  <IconButton icon={Eye} size="lg" tabIndex={i === current ? 0 : -1} label={t('picker.profile', { name: customer.name })} onClick={() => onViewProfile(customer.id)} />
                )}
              </li>
            );
          })}
          {shown.length === 0 && (
            <li role="presentation" className="px-3 py-4 text-center text-sm text-ink-muted">
              {query ? t('picker.noMatch', { query }) : t('picker.none')}
            </li>
          )}
          {canAdd && (
            <li id={`${listId}-${shown.length}`} role="option" aria-selected={current === shown.length} className={clsx('rounded-lg', current === shown.length ? 'bg-accent-soft' : 'hover:bg-surface-sunken')}>
              <button type="button" tabIndex={-1} onClick={() => setAdding(true)} className="flex min-h-12 w-full items-center gap-2 px-3 text-left font-medium text-accent-ink">
                <UserPlus size={18} aria-hidden />
                {query.trim() ? t('picker.addTyped', { query: query.trim() }) : t('picker.add')}
              </button>
            </li>
          )}
        </ul>
      )}
      {matches.length > SHOWN && <p className="text-sm text-ink-faint">{t('picker.more', { count: matches.length - SHOWN })}</p>}
    </div>
  );
};

const QuickAdd: React.FC<{
  typed: string;
  customers: LocalCustomer[];
  onPick: (customer: LocalCustomer) => void;
  onBack: () => void;
}> = ({ typed, customers, onPick, onBack }) => {
  const { t } = useTranslation('customers');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const isPhone = /^\+?\d{3,}$/.test(bareNumber(typed.trim()));
  const [name, setName] = useState(isPhone ? '' : typed.trim());
  const [phone, setPhone] = useState(isPhone ? typed.trim() : '');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);
  const twin = phone.trim() ? customers.find((c) => c.phone && samePhone(c.phone, phone)) : undefined;

  useEffect(() => { (isPhone || !name ? first : second).current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setTried(true);
    if (!name.trim() || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const customer = await createCustomer(workspaceId, { name, phone });
      await logActivity('create', 'customer', t('log.created', { name: customer.name }), customer.id);
      onPick(customer);
    } catch (error) {
      console.error('Customer was not saved:', error);
      setFailed(true);
      setSaving(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    void save();
  };

  return (
    <div className="space-y-4">
      <p className="text-base font-semibold text-ink">{t('picker.newTitle')}</p>
      <Field label={t('form.name')} required error={tried && !name.trim() ? t('form.nameMissing') : undefined}>
        <Input ref={first} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onKeyDown} autoComplete="off" />
      </Field>
      <Field label={t('form.phone')}>
        <Input ref={second} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={onKeyDown} autoComplete="off" />
      </Field>
      {twin && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-warn-soft px-3 py-2">
          <p className="text-sm text-warn" role="alert">{t('form.phoneTaken', { name: twin.name })}</p>
          <Button size="sm" onClick={() => onPick(twin)}>{t('picker.useExisting', { name: twin.name })}</Button>
        </div>
      )}
      {failed && <p className="text-sm text-bad" role="alert">{t('error.save')}</p>}
      <div className="flex justify-end gap-2">
        <Button onClick={onBack} disabled={saving}>{t('back')}</Button>
        <Button variant="primary" icon={UserPlus} loading={saving} onClick={save}>{t('picker.save')}</Button>
      </div>
    </div>
  );
};
