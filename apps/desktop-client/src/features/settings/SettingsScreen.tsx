import React, { useState } from 'react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { Bell, Building2, Database, Monitor, Printer, Receipt, ShoppingCart, type LucideIcon } from 'lucide-react';
import { useAuthStore } from '@pulse/core-logic';
import { Page } from '../../components/ui';
import type { ScreenProps } from '../../lib/navigation';
import { mayLeave } from '../../lib/unsaved';
import { BusinessSection } from './sections/BusinessSection';
import { ComputerSection } from './sections/ComputerSection';
import { DataSection } from './sections/DataSection';
import { NotificationsSection } from './sections/NotificationsSection';
import { PrinterSection } from './sections/PrinterSection';
import { ReceiptsTaxSection } from './sections/ReceiptsTaxSection';
import { TillSection } from './sections/TillSection';

type SectionId = 'business' | 'till' | 'printer' | 'receipts' | 'notifications' | 'computer' | 'data';

const SECTIONS: Array<{ id: SectionId; icon: LucideIcon }> = [
  { id: 'business', icon: Building2 },
  { id: 'till', icon: ShoppingCart },
  { id: 'printer', icon: Printer },
  { id: 'receipts', icon: Receipt },
  { id: 'notifications', icon: Bell },
  { id: 'computer', icon: Monitor },
  { id: 'data', icon: Database },
];

export const SettingsScreen: React.FC<Partial<ScreenProps>> = ({ onNavigate, params }) => {
  const { t } = useTranslation('settings');
  const canManage = useAuthStore((s) => s.hasPermission('settings.general'));
  // Language and theme are for everyone, the rest is the shop's business
  const sections = canManage ? SECTIONS : SECTIONS.filter((s) => s.id === 'computer');
  const [chosen, setChosen] = useState(params?.section);
  const active = sections.find((s) => s.id === chosen)?.id ?? sections[0].id;

  const open = async (id: SectionId) => {
    if (id !== active && (await mayLeave())) setChosen(id);
  };

  return (
    <Page title={t('title')}>
      <div className="grid max-w-4xl grid-cols-[12rem_minmax(0,1fr)] items-start gap-6">
        <nav aria-label={t('sections.label')} className="sticky top-0 space-y-1">
          {sections.map(({ id, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={id === active ? 'page' : undefined}
              onClick={() => void open(id)}
              className={clsx(
                'flex min-h-10 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors',
                id === active ? 'bg-accent-soft text-accent-ink' : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
              )}
            >
              <Icon size={18} className="shrink-0" aria-hidden />
              {t(`sections.${id}`)}
            </button>
          ))}
        </nav>
        <div className="min-w-0 space-y-4">
          {active === 'business' && <BusinessSection />}
          {active === 'till' && <TillSection />}
          {active === 'printer' && <PrinterSection onNavigate={onNavigate} />}
          {active === 'receipts' && <ReceiptsTaxSection onNavigate={onNavigate} />}
          {active === 'notifications' && <NotificationsSection />}
          {active === 'computer' && <ComputerSection canManage={canManage} />}
          {active === 'data' && <DataSection />}
        </div>
      </div>
    </Page>
  );
};
