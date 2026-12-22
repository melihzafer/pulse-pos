import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight, LogOut, Moon, PanelLeftClose, PanelLeftOpen, Search, Sun } from 'lucide-react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@pulse/core-logic';
import { IconButton } from '../components/ui';
import { GROUPS, PINNED, canOpen, type NavGroup, type NavItem } from '../lib/navigation';
import logo from '../assets/pulse.svg';

interface SidebarProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
  theme: 'light' | 'dark';
  onThemeToggle: () => void;
  onLogout: () => void;
  onSearch: () => void;
}

const STORAGE_KEY = 'pulse-menu';
interface MenuState { expanded: boolean; open: string[] }
const loadMenu = (): MenuState => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '');
    return { expanded: Boolean(saved.expanded), open: Array.isArray(saved.open) ? saved.open : [] };
  } catch {
    return { expanded: window.innerWidth >= 1200, open: ['stock', 'reports'] };
  }
};

/** Keeps the current screen in view in a long menu */
const showActive = (el: HTMLButtonElement | null) => el?.scrollIntoView({ block: 'nearest' });

const rowClass = (active: boolean) =>
  clsx(
    'flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-sm font-medium transition-colors focus-visible:outline-offset-[-2px]',
    active ? 'bg-accent-soft text-accent-ink' : 'text-ink-muted hover:bg-surface-sunken hover:text-ink'
  );

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, onTabChange, theme, onThemeToggle, onLogout, onSearch }) => {
  const { t } = useTranslation('nav');
  const { hasPermission, currentUser, currentCashier } = useAuthStore();
  const [menu, setMenu] = useState(loadMenu);
  const { expanded } = menu;
  const person = currentUser?.full_name ?? currentCashier?.full_name ?? '';

  useEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(menu)), [menu]);

  const visible = (items: NavItem[]) => items.filter((item) => canOpen(item, hasPermission));
  const groups = GROUPS.map((g) => ({ ...g, items: visible(g.items) })).filter((g) => g.items.length > 0);
  const activeGroup = groups.find((g) => g.items.some((i) => i.id === activeTab))?.id;

  // Show where you are: opening a screen from elsewhere also opens its group
  useEffect(() => {
    if (activeGroup) setMenu((m) => (m.open.includes(activeGroup) ? m : { ...m, open: [...m.open, activeGroup] }));
  }, [activeGroup]);

  const toggleGroup = (id: string) =>
    setMenu((m) => ({ ...m, open: m.open.includes(id) ? m.open.filter((g) => g !== id) : [...m.open, id] }));

  const link = (item: NavItem, indent = false) => (
    <button
      key={item.id}
      type="button"
      data-tab={item.id}
      ref={activeTab === item.id ? showActive : undefined}
      onClick={() => onTabChange(item.id)}
      aria-current={activeTab === item.id ? 'page' : undefined}
      aria-label={t(`screen.${item.label}`)}
      title={expanded ? undefined : t(`screen.${item.label}`)}
      className={clsx(rowClass(activeTab === item.id), !expanded && 'justify-center', indent && 'pl-10')}
    >
      {!indent && <item.icon size={18} className="shrink-0" aria-hidden />}
      {expanded && <span className="truncate">{t(`screen.${item.label}`)}</span>}
    </button>
  );

  return (
    <nav aria-label={t('mainMenu')} className={clsx('flex h-screen shrink-0 flex-col border-r border-line bg-surface', expanded ? 'w-56' : 'w-16')}>
      <div className={clsx('flex h-16 shrink-0 items-center', expanded ? 'justify-between pl-4 pr-2' : 'justify-center')}>
        {expanded && (
          <span className="flex items-center gap-2.5 text-base font-semibold text-ink">
            <img src={logo} alt="" className="h-7 w-7" />
            Pulse
          </span>
        )}
        <IconButton icon={expanded ? PanelLeftClose : PanelLeftOpen} label={t(expanded ? 'collapse' : 'expand')} onClick={() => setMenu((m) => ({ ...m, expanded: !m.expanded }))} />
      </div>

      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 pb-3">
        <button type="button" onClick={onSearch} aria-label={t('goTo')} title={expanded ? undefined : `${t('goTo')} (Ctrl+K)`} className={clsx(rowClass(false), !expanded && 'justify-center')}>
          <Search size={18} className="shrink-0" aria-hidden />
          {expanded && (
            <>
              <span className="flex-1 truncate">{t('goTo')}</span>
              <kbd className="font-sans text-xs text-ink-faint">Ctrl K</kbd>
            </>
          )}
        </button>
        {visible(PINNED).map((item) => link(item))}
        <div className="!my-2 h-px bg-line" />
        {groups.map((group) =>
          group.items.length === 1 ? (
            link(group.items[0])
          ) : expanded ? (
            <div key={group.id}>
              <button type="button" onClick={() => toggleGroup(group.id)} aria-expanded={menu.open.includes(group.id)} className={rowClass(false)}>
                <group.icon size={18} className="shrink-0" aria-hidden />
                <span className="flex-1 truncate">{t(`group.${group.id}`)}</span>
                <ChevronRight size={16} className={clsx('shrink-0 text-ink-faint transition-transform', menu.open.includes(group.id) && 'rotate-90')} aria-hidden />
              </button>
              {menu.open.includes(group.id) && <div className="space-y-0.5 pt-0.5">{group.items.map((item) => link(item, true))}</div>}
            </div>
          ) : (
            <Flyout key={group.id} group={group} activeTab={activeTab} onTabChange={onTabChange} />
          )
        )}
      </div>

      <div className={clsx('flex shrink-0 items-center border-t border-line p-2', expanded ? 'gap-1' : 'flex-col')}>
        {expanded && <span className="min-w-0 flex-1 truncate px-2 text-sm font-medium text-ink" title={person}>{person}</span>}
        <IconButton icon={theme === 'light' ? Moon : Sun} label={t(theme === 'light' ? 'darkMode' : 'lightMode')} onClick={onThemeToggle} />
        <IconButton icon={LogOut} label={t('signOut')} onClick={onLogout} />
      </div>
    </nav>
  );
};

/** In the narrow menu a group opens its screens in a small menu beside it. */
const Flyout: React.FC<{ group: NavGroup; activeTab: string; onTabChange: (tab: string) => void }> = ({ group, activeTab, onTabChange }) => {
  const { t } = useTranslation('nav');
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [top, setTop] = useState<number | null>(null);
  const open = top !== null;
  const active = group.items.some((i) => i.id === activeTab);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!root.current?.contains(e.target as Node)) setTop(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setTop(null); button.current?.focus(); } };
    window.addEventListener('mousedown', close);
    window.addEventListener('focusin', close);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('focusin', close);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const toggle = () => {
    if (open) return setTop(null);
    const height = group.items.length * 38 + 48;
    setTop(Math.min(button.current!.getBoundingClientRect().top, window.innerHeight - height - 8));
  };

  return (
    <div ref={root}>
      <button ref={button} type="button" onClick={toggle} aria-expanded={open} aria-label={t(`group.${group.id}`)} title={t(`group.${group.id}`)} className={clsx(rowClass(active), 'justify-center')}>
        <group.icon size={18} aria-hidden />
      </button>
      {open && (
        <div style={{ top }} className="fixed left-[68px] z-40 w-56 space-y-0.5 rounded-xl border border-line bg-surface p-2 shadow-overlay">
          <p className="px-2.5 pb-1 pt-0.5 text-sm font-semibold text-ink">{t(`group.${group.id}`)}</p>
          {group.items.map((item) => (
            <button
              key={item.id}
              type="button"
              data-tab={item.id}
              aria-current={activeTab === item.id ? 'page' : undefined}
              onClick={() => { setTop(null); onTabChange(item.id); }}
              className={rowClass(activeTab === item.id)}
            >
              <item.icon size={18} className="shrink-0" aria-hidden />
              <span className="truncate">{t(`screen.${item.label}`)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
