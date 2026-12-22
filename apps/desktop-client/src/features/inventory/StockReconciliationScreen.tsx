import { useState } from 'react';
import { ClipboardCheck, Plus } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { StockReconciliationService, usePerson, useSettingsStore, type StockCount } from '@pulse/core-logic';
import { Button, Card, EmptyState, Modal, Page, Panel, SkeletonRows } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { CountView } from './stock-control/CountView';
import { CountHistory } from './stock-control/CountHistory';
import { PastCountDialog, StartCountDialog } from './stock-control/CountDialogs';

export function StockReconciliationScreen() {
  const { t } = useTranslation('stock');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const locationId = useSettingsStore((s) => s.locationId) || undefined;
  const person = usePerson();
  const canAdjust = usePermission('inventory.adjust');
  const [starting, setStarting] = useState(false);
  const [viewing, setViewing] = useState<StockCount>();
  const [showHistory, setShowHistory] = useState(false);

  const data = useLiveQuery(async () => {
    const counts = await StockReconciliationService.getReconciliations(workspaceId);
    const active = counts.find((c) => c.status === 'in_progress' && c.location_id === locationId);
    return {
      active,
      lines: active ? await StockReconciliationService.getCounts(active.id) : [],
      past: counts.filter((c) => c.status !== 'in_progress'),
    };
  }, [workspaceId, locationId]);

  const empty = (
    <EmptyState
      icon={ClipboardCheck}
      title={t('history.emptyTitle')}
      hint={t('history.emptyHint')}
      action={canAdjust && <Button variant="primary" icon={Plus} onClick={() => setStarting(true)}>{t('start.action')}</Button>}
    />
  );

  return (
    <>
      {data?.active && person && canAdjust ? (
        <CountView
          key={data.active.id}
          count={data.active}
          lines={data.lines}
          userId={person.id}
          onShowHistory={data.past.length ? () => setShowHistory(true) : undefined}
        />
      ) : (
        <Page
          title={t('count.title')}
          subtitle={t('count.explain')}
          actions={canAdjust && !!data?.past.length && <Button variant="primary" icon={Plus} onClick={() => setStarting(true)}>{t('start.action')}</Button>}
        >
          {!data ? (
            <Card padding="none"><SkeletonRows /></Card>
          ) : data.past.length ? (
            <Panel title={t('history.title')} flush>
              <CountHistory counts={data.past} onOpen={setViewing} empty={empty} />
            </Panel>
          ) : (
            <Card padding="none">{empty}</Card>
          )}
        </Page>
      )}

      {starting && person && <StartCountDialog workspaceId={workspaceId} locationId={locationId} userId={person.id} onClose={() => setStarting(false)} />}
      <Modal open={showHistory} size="lg" flush title={t('history.title')} onClose={() => setShowHistory(false)}>
        <CountHistory counts={data?.past ?? []} onOpen={setViewing} empty={empty} />
      </Modal>
      {viewing && <PastCountDialog count={viewing} onClose={() => setViewing(undefined)} />}
    </>
  );
}
