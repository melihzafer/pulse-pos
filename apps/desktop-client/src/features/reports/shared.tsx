import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { db } from '@pulse/core-logic';
import { Button, EmptyState } from '../../components/ui';
import { formatDate } from '../../lib/format';
import { dayCount, type Range } from './period';

/** A live database query that reports failure instead of crashing the screen */
export function useLoaded<T>(query: () => Promise<T>, deps: unknown[]) {
  const [attempt, setAttempt] = useState(0);
  const result = useLiveQuery(async () => {
    try {
      return { value: await query() };
    } catch (error) {
      console.error('Report could not be read:', error);
      return { failed: true as const };
    }
  }, [...deps, attempt]);
  return {
    data: result && 'value' in result ? result.value : undefined,
    failed: Boolean(result && 'failed' in result),
    retry: () => setAttempt((n) => n + 1),
  };
}

export const LoadError: React.FC<{ onRetry: () => void }> = ({ onRetry }) => {
  const { t } = useTranslation('reports');
  return <EmptyState icon={AlertTriangle} title={t('error.title')} hint={t('error.hint')} action={<Button onClick={onRetry}>{t('error.retry')}</Button>} />;
};

/** Names of everyone who can sell, including removed accounts, for old records */
export function useStaffNames(): Map<string, string> {
  const names = useLiveQuery(async () => {
    const people = [...(await db.cashiers.toArray()), ...(await db.users.toArray())];
    return new Map(people.map((p) => [p.id, p.full_name || p.username]));
  }, []);
  return names ?? new Map();
}

export const rangeLabel = (range: Range) =>
  dayCount(range) === 1 ? formatDate(range.from) : `${formatDate(range.from)} - ${formatDate(range.to)}`;
