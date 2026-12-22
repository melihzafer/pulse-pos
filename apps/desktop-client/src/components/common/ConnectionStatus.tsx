import React, { useEffect, useState } from 'react';
import clsx from 'clsx';
import { AlertCircle, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { syncService } from '@pulse/core-logic';

/** Quiet while all is well; colour appears only when the connection needs attention */
export const ConnectionStatus: React.FC = () => {
  const { t, i18n } = useTranslation('pos');
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<Date | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const refresh = () =>
      syncService.getSyncStatus().then((status) => {
        if (status.lastSync) setLastSyncTime(new Date(status.lastSync));
        return status;
      });
    const handlers: Record<string, () => void> = {
      online: () => setIsOnline(true),
      offline: () => setIsOnline(false),
      'sync-start': () => { setIsSyncing(true); setError(false); },
      'sync-end': () => { setIsSyncing(false); void refresh(); },
      'sync-error': () => { setError(true); setIsSyncing(false); },
      'sync-success': () => setError(false),
    };
    for (const [name, handler] of Object.entries(handlers)) window.addEventListener(name, handler);
    void refresh().then((status) => {
      setIsOnline(status.isOnline);
      setIsSyncing(status.isSyncing);
    });
    return () => {
      for (const [name, handler] of Object.entries(handlers)) window.removeEventListener(name, handler);
    };
  }, []);

  const state = !isOnline
    ? { icon: WifiOff, text: t('status.offline', 'Offline'), tone: 'text-bad', title: t('status.offlineHint', 'Sales are saved on this computer') }
    : isSyncing
      ? { icon: RefreshCw, text: t('status.syncing', 'Syncing...'), tone: 'text-ink-muted', title: undefined }
      : error
        ? { icon: AlertCircle, text: t('status.error', 'Sync problem'), tone: 'text-warn', title: t('status.errorHint', 'Sales are saved on this computer') }
        : {
            icon: Wifi,
            text: t('status.online', 'Online'),
            tone: 'text-ink-faint',
            title: lastSyncTime ? t('status.lastSync', { defaultValue: 'Last synced: {{time}}', time: lastSyncTime.toLocaleTimeString(i18n?.language, { hour: '2-digit', minute: '2-digit' }) }) : undefined,
          };
  const Icon = state.icon;

  return (
    <div role="status" title={state.title} className={clsx('flex items-center gap-1.5 whitespace-nowrap text-sm', state.tone)}>
      <Icon size={16} className={clsx(isSyncing && isOnline && 'animate-spin')} aria-hidden />
      <span>{state.text}</span>
    </div>
  );
};
