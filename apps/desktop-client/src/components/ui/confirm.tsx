import React, { useState } from 'react';
import { create } from 'zustand';
import { useTranslation } from 'react-i18next';
import { Modal } from './Modal';
import { Button } from './Button';
import { Field, Input } from './Field';

interface ConfirmOptions {
  title: string;
  /** What happens, and whether it can be undone */
  message?: string;
  /** The action itself, such as "Delete product". Never just "OK". */
  confirmLabel: string;
  danger?: boolean;
}
interface AskOptions {
  title: string;
  message?: string;
  label: string;
  confirmLabel: string;
  initialValue?: string;
  placeholder?: string;
  required?: boolean;
}
type Request =
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (ok: boolean) => void }
  | { kind: 'ask'; options: AskOptions; resolve: (text: string | null) => void };

const useQueue = create<{ queue: Request[] }>(() => ({ queue: [] }));
const push = (request: Request) => useQueue.setState((s) => ({ queue: [...s.queue, request] }));
const shift = () => useQueue.setState((s) => ({ queue: s.queue.slice(1) }));

/** Replaces window.confirm: `if (!(await confirm({...}))) return;` */
export const confirm = (options: ConfirmOptions) => new Promise<boolean>((resolve) => push({ kind: 'confirm', options, resolve }));
/** Replaces window.prompt, which does nothing in Electron. Resolves to null when cancelled. */
export const askText = (options: AskOptions) => new Promise<string | null>((resolve) => push({ kind: 'ask', options, resolve }));

/** Mounted once in App. */
export const ConfirmHost: React.FC = () => {
  const request = useQueue((s) => s.queue[0]);
  if (!request) return null;
  return request.kind === 'confirm'
    ? <ConfirmDialog key={request.options.title} request={request} />
    : <AskDialog key={request.options.title} request={request} />;
};

const ConfirmDialog: React.FC<{ request: Extract<Request, { kind: 'confirm' }> }> = ({ request }) => {
  const { t } = useTranslation();
  const { title, message, confirmLabel, danger } = request.options;
  const done = (ok: boolean) => { shift(); request.resolve(ok); };
  return (
    <Modal
      open
      size="sm"
      title={title}
      onClose={() => done(false)}
      footer={
        <>
          {/* A second Enter by habit must not delete anything */}
          <Button data-autofocus={danger || undefined} onClick={() => done(false)}>{t('common.cancel', 'Cancel')}</Button>
          <Button data-autofocus={!danger || undefined} variant={danger ? 'danger' : 'primary'} onClick={() => done(true)}>{confirmLabel}</Button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-ink-muted">{message}</p>
    </Modal>
  );
};

const AskDialog: React.FC<{ request: Extract<Request, { kind: 'ask' }> }> = ({ request }) => {
  const { t } = useTranslation();
  const { title, message, label, confirmLabel, initialValue = '', placeholder, required } = request.options;
  const [text, setText] = useState(initialValue);
  const done = (value: string | null) => { shift(); request.resolve(value); };
  const blocked = Boolean(required) && text.trim() === '';
  return (
    <Modal
      open
      size="sm"
      title={title}
      description={message}
      onClose={() => done(null)}
      onSubmit={() => { if (!blocked) done(text.trim()); }}
      footer={
        <>
          <Button onClick={() => done(null)}>{t('common.cancel', 'Cancel')}</Button>
          <Button type="submit" variant="primary" disabled={blocked}>{confirmLabel}</Button>
        </>
      }
    >
      <Field label={label} required={required}>
        <Input value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />
      </Field>
    </Modal>
  );
};
