import React from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/ui';

interface ShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/** Keep in step with the key handler in POSScreen */
const SHORTCUTS: Array<{ keys: string[]; action: string }> = [
  { keys: ['F1'], action: 'search' },
  { keys: ['Enter'], action: 'addFromSearch' },
  { keys: ['F2'], action: 'customer' },
  { keys: ['F4', 'F6'], action: 'park' },
  { keys: ['F7'], action: 'parked' },
  { keys: ['F9', 'F5'], action: 'pay' },
  { keys: ['Esc'], action: 'close' },
  { keys: ['Ctrl+K'], action: 'screens' },
  { keys: ['?'], action: 'help' },
];

export const ShortcutsHelpModal: React.FC<ShortcutsModalProps> = ({ isOpen, onClose }) => {
  const { t } = useTranslation('pos');
  return (
    <Modal open={isOpen} onClose={onClose} title={t('shortcuts.title')} description={t('shortcuts.hint')} size="sm">
      <dl className="divide-y divide-line">
        {SHORTCUTS.map(({ keys, action }) => (
          <div key={action} className="flex items-center justify-between gap-4 py-2.5">
            <dt className="text-sm">{t(`shortcuts.${action}`)}</dt>
            <dd className="flex shrink-0 gap-1">
              {keys.map((key) => (
                <kbd key={key} className="min-w-9 rounded-md border border-line-strong px-2 py-0.5 text-center font-sans text-sm font-medium">{key}</kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
};
