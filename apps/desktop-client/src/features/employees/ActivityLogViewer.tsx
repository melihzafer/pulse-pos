import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { History } from 'lucide-react';
import { ActivityLogActionSchema, AuthService, db, useSettingsStore, type LocalActivityLog } from '@pulse/core-logic';
import { Button, Card, EmptyState, Field, Input, Page, SearchInput, Select, SkeletonRows } from '../../components/ui';
import { RequirePermission } from '../../components/RequirePermission';
import { formatTime, toDateInput } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { weekdayDate } from './shared';

const PAGE_SIZE = 100;
/** Actions that undo or remove something stand out from the rest */
const ATTENTION = ['delete', 'void', 'refund', 'price_override'];
const NO_FILTERS = { person: '', action: '', type: '', from: '', to: '', search: '' };

export const ActivityLogViewer: React.FC<Partial<ScreenProps>> = () => (
  <RequirePermission permission={['settings.users', 'reports.view']} showAccessDenied>
    <Log />
  </RequirePermission>
);

const Log: React.FC = () => {
  const { t, i18n } = useTranslation('staff');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const filtered = Object.values(filters).some(Boolean);

  const set = (key: keyof typeof NO_FILTERS) => (value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setLimit(PAGE_SIZE);
  };

  const people = useLiveQuery(async () => {
    // Deleted people stay here: their past actions still need a name
    const [cashiers, users] = await Promise.all([db.cashiers.toArray(), db.users.toArray()]);
    return new Map([...cashiers, ...users].map((p) => [p.id, p.full_name || p.username]));
  }, []);
  const types = useLiveQuery(async () => (await db.activity_logs.orderBy('entity_type').uniqueKeys()).map(String), []);

  const words = useMemo(() => ({
    person: (id: string) => people?.get(id) ?? t('log.unknownPerson'),
    action: (action: string) => t(`action.${action}`),
    type: (type: string) => t(`type.${type}`, { defaultValue: type.replace(/_/g, ' ') }),
    details: (log: LocalActivityLog) => {
      // Sign-in lines are written by the core in English
      if (log.entity_type === 'failed_login' || log.action === 'logout') return '';
      if (log.action === 'login' && log.entity_type === 'user') return t(log.details?.includes('password') ? 'log.withPassword' : 'log.withPin');
      return log.details ?? '';
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the language changes what t returns
  }), [people, t, i18n.language]);

  const page = useLiveQuery(() => {
    const needle = filters.search.trim().toLocaleLowerCase();
    // Failed attempts are stored as 'login' too, but nobody signed in
    const signedInOnly = filters.action === 'login';
    return AuthService.getActivityPage({
      workspaceId,
      userId: filters.person,
      action: filters.action,
      entityType: filters.type,
      from: filters.from ? new Date(`${filters.from}T00:00:00`).toISOString() : undefined,
      to: filters.to ? new Date(`${filters.to}T23:59:59.999`).toISOString() : undefined,
      matches: needle || signedInOnly
        ? (log) => !(signedInOnly && log.entity_type === 'failed_login')
          && (!needle || [words.person(log.user_id), words.action(log.action), words.type(log.entity_type), words.details(log)].join(' ').toLocaleLowerCase().includes(needle))
        : undefined,
      limit,
    });
  }, [workspaceId, filters, limit, words]);

  const days = useMemo(() => {
    const grouped = new Map<string, LocalActivityLog[]>();
    for (const log of page?.rows ?? []) {
      const day = toDateInput(new Date(log.created_at));
      grouped.set(day, [...(grouped.get(day) ?? []), log]);
    }
    return [...grouped];
  }, [page]);

  const names = [...(people ?? [])].sort((a, b) => a[1].localeCompare(b[1]));

  return (
    <Page
      title={t('log.title')}
      actions={filtered ? <Button variant="ghost" onClick={() => { setFilters(NO_FILTERS); setLimit(PAGE_SIZE); }}>{t('clearFilters')}</Button> : undefined}
      toolbar={
        <div className="grid w-full grid-cols-3 gap-3 xl:grid-cols-6">
          <Field label={t('log.search')}>
            <SearchInput value={filters.search} onChange={set('search')} />
          </Field>
          <Field label={t('log.who')}>
            <Select value={filters.person} onChange={(e) => set('person')(e.target.value)}>
              <option value="">{t('log.anyone')}</option>
              {names.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </Select>
          </Field>
          <Field label={t('log.what')}>
            <Select value={filters.action} onChange={(e) => set('action')(e.target.value)}>
              <option value="">{t('log.anyAction')}</option>
              {ActivityLogActionSchema.options.map((a) => <option key={a} value={a}>{words.action(a)}</option>)}
            </Select>
          </Field>
          <Field label={t('log.item')}>
            <Select value={filters.type} onChange={(e) => set('type')(e.target.value)}>
              <option value="">{t('log.anyItem')}</option>
              {types?.map((type) => <option key={type} value={type}>{words.type(type)}</option>)}
            </Select>
          </Field>
          <Field label={t('log.from')}>
            <Input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set('from')(e.target.value)} />
          </Field>
          <Field label={t('log.to')}>
            <Input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set('to')(e.target.value)} />
          </Field>
        </div>
      }
    >
      <Card padding="none">
        {!page ? (
          <SkeletonRows />
        ) : page.rows.length === 0 ? (
          filtered ? (
            <EmptyState icon={History} title={t('log.noMatch')} action={<Button onClick={() => setFilters(NO_FILTERS)}>{t('clearFilters')}</Button>} />
          ) : (
            <EmptyState icon={History} title={t('log.empty')} hint={t('log.emptyHint')} />
          )
        ) : (
          <>
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">{t('log.title')}</caption>
              <thead>
                <tr className="border-b border-line text-left text-ink-muted">
                  <th scope="col" className="h-10 px-4 font-medium">{t('log.time')}</th>
                  <th scope="col" className="px-4 font-medium">{t('log.who')}</th>
                  <th scope="col" className="px-4 font-medium">{t('log.what')}</th>
                  <th scope="col" className="px-4 font-medium">{t('log.item')}</th>
                  <th scope="col" className="px-4 font-medium">{t('log.details')}</th>
                </tr>
              </thead>
              {days.map(([day, logs]) => (
                <tbody key={day} className="divide-y divide-line border-b border-line last:border-b-0">
                  <tr className="bg-surface-sunken">
                    <th scope="rowgroup" colSpan={5} className="h-9 px-4 text-left font-semibold text-ink">{weekdayDate(`${day}T12:00:00`, true)}</th>
                  </tr>
                  {logs.map((log) => (
                    <tr key={log.id} className="align-top">
                      <td className="w-px whitespace-nowrap px-4 py-2.5 tabular-nums text-ink-muted">{formatTime(log.created_at)}</td>
                      <td className="w-40 px-4 py-2.5 font-medium text-ink">{words.person(log.user_id)}</td>
                      <td className={`w-44 px-4 py-2.5 ${ATTENTION.includes(log.action) || log.entity_type === 'failed_login' ? 'text-bad' : 'text-ink'}`}>
                        {log.entity_type === 'failed_login' ? t('log.failedSignIn') : words.action(log.action)}
                      </td>
                      <td className="w-36 px-4 py-2.5 text-ink-muted">{log.entity_type === 'failed_login' ? words.type('user') : words.type(log.entity_type)}</td>
                      <td className="break-words px-4 py-2.5 text-ink-muted">{words.details(log)}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
            {page.hasMore && (
              <div className="border-t border-line p-3 text-center">
                <Button size="sm" variant="ghost" onClick={() => setLimit((n) => n + PAGE_SIZE)}>{t('log.loadMore')}</Button>
              </div>
            )}
          </>
        )}
      </Card>
    </Page>
  );
};
