import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { IconButton } from './Button';

const WIDTHS = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' };
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Open dialogs, topmost last. Only the topmost one reacts to Escape and Tab. */
const stack: symbol[] = [];
/** True while any dialog is open. Global shortcuts and the barcode listener check it. */
export const isModalOpen = () => stack.length > 0;

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  size?: keyof typeof WIDTHS;
  /** Buttons. The main action goes last. */
  footer?: React.ReactNode;
  /** Set to false while saving, or when a click outside would lose typed work */
  dismissible?: boolean;
  /** When set, the dialog is a form: Enter in a field submits it */
  onSubmit?: () => void;
  /** Removes the body padding, for lists and tables that run edge to edge */
  flush?: boolean;
  children: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = (props) => (props.open ? createPortal(<Dialog {...props} />, document.body) : null);

const Dialog: React.FC<ModalProps> = ({ onClose, title, description, size = 'md', footer, dismissible = true, onSubmit, flush, children }) => {
  const { t } = useTranslation();
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const latest = useRef({ onClose, dismissible });
  latest.current = { onClose, dismissible };

  useEffect(() => {
    const me = Symbol('dialog');
    const before = document.activeElement as HTMLElement | null;
    stack.push(me);
    const root = panel.current!;
    if (!root.contains(document.activeElement)) {
      const first = root.querySelector<HTMLElement>('[autofocus],[data-autofocus]') ?? root.querySelector<HTMLElement>('[data-dialog-body] :is(input,select,textarea):not([disabled])') ?? root;
      first.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (latest.current.dismissible) latest.current.onClose();
      } else if (e.key === 'Tab') {
        const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === root)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
      }
    };
    // Capture phase, so a dialog handles Escape before any screen shortcut
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      stack.splice(stack.indexOf(me), 1);
      before?.focus?.();
    };
  }, []);

  const body = (
    <>
      <header className="flex items-start justify-between gap-4 border-b border-line py-3 pl-5 pr-3">
        <div className="min-w-0 py-1.5">
          <h2 id={titleId} className="text-lg font-semibold leading-snug text-ink">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
        </div>
        <IconButton icon={X} label={t('common.close', 'Close')} onClick={onClose} disabled={!dismissible} />
      </header>
      <div data-dialog-body className={clsx('min-h-0 flex-1 overflow-y-auto', !flush && 'p-5')}>{children}</div>
      {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer>}
    </>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex animate-overlay-in items-center justify-center bg-black/50 p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget && dismissible) onClose(); }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={clsx('flex max-h-full w-full animate-dialog-in flex-col overflow-hidden rounded-xl bg-surface text-ink shadow-overlay focus-visible:outline-none', WIDTHS[size])}
      >
        {onSubmit ? (
          <form noValidate className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); onSubmit(); }}>{body}</form>
        ) : body}
      </div>
    </div>
  );
};
