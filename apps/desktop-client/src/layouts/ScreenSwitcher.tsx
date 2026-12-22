import React, { useMemo, useState } from 'react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@pulse/core-logic';
import { Modal, SearchInput } from '../components/ui';
import { ALL_ITEMS, canOpen } from '../lib/navigation';

interface Props {
  open: boolean;
  onClose: () => void;
  onGo: (id: string) => void;
}

/** Ctrl+K: type part of a name, press Enter. */
export const ScreenSwitcher: React.FC<Props> = (props) => (props.open ? <Switcher {...props} /> : null);

const Switcher: React.FC<Props> = ({ onClose, onGo }) => {
  const { t, i18n } = useTranslation('nav');
  const { hasPermission } = useAuthStore();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);

  const matches = useMemo(() => {
    const plain = (s: string) => s.toLocaleLowerCase(i18n.language).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
    const needle = plain(query.trim());
    return ALL_ITEMS
      .filter((item) => canOpen(item, hasPermission))
      .map((item) => ({ item, name: t(`screen.${item.label}`) }))
      .filter(({ name }) => plain(name).includes(needle));
  }, [query, t, i18n.language, hasPermission]);

  const go = (id: string) => { onClose(); onGo(id); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => (matches.length ? (c + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length : 0));
    } else if (e.key === 'Enter' && matches[cursor]) {
      e.preventDefault();
      go(matches[cursor].item.id);
    }
  };

  return (
    <Modal open onClose={onClose} title={t('goTo')} size="sm" flush>
      <div onKeyDown={onKeyDown}>
        <div className="p-3">
          <SearchInput
            value={query}
            onChange={(v) => { setQuery(v); setCursor(0); }}
            placeholder={t('goToPlaceholder')}
            role="combobox"
            aria-expanded
            aria-controls="screen-list"
            aria-activedescendant={matches[cursor] && `screen-${matches[cursor].item.id}`}
          />
        </div>
        <ul id="screen-list" role="listbox" aria-label={t('goTo')} className="max-h-80 overflow-y-auto px-2 pb-2">
          {matches.map(({ item, name }, i) => (
            <li key={item.id} id={`screen-${item.id}`} role="option" aria-selected={i === cursor}>
              <button
                type="button"
                tabIndex={-1}
                ref={(el) => { if (i === cursor) el?.scrollIntoView({ block: 'nearest' }); }}
                onMouseMove={() => setCursor(i)}
                onClick={() => go(item.id)}
                className={clsx('flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm', i === cursor ? 'bg-accent-soft text-accent-ink' : 'text-ink')}
              >
                <item.icon size={18} aria-hidden />
                {name}
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className="px-3 py-6 text-center text-sm text-ink-muted">{t('noMatch', { query })}</li>}
        </ul>
      </div>
    </Modal>
  );
};
