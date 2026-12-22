import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@pulse/core-logic';
import { Input } from '../../../components/ui';
import { parseQuantity, quantityText } from '../products/catalog';

/** Names of everyone who can sign in, by id */
export const useStaffNames = () =>
  useLiveQuery(async () => {
    const [users, cashiers] = await Promise.all([db.users.toArray(), db.cashiers.toArray()]);
    return new Map([...cashiers, ...users].map((p) => [p.id, p.full_name || p.username]));
  }, []) ?? new Map<string, string>();

export const signed = (value: number, text: (abs: number) => string = quantityText) =>
  value === 0 ? text(0) : `${value > 0 ? '+' : '−'}${text(Math.abs(value))}`;

export const differenceClass = (value: number) => (value < 0 ? 'text-bad' : value > 0 ? 'text-warn' : 'text-ink-muted');

interface CountInputProps {
  /** null while not counted: the field stays empty and never turns into zero */
  value: number | null;
  onCommit: (value: number | null) => void;
  onInvalid: () => void;
  onEnter?: (input: HTMLInputElement) => void;
  label: string;
  className?: string;
  inputRef?: React.Ref<HTMLInputElement>;
}

/** Saves when the field is left or on Enter, never while typing. */
export const CountInput: React.FC<CountInputProps> = ({ value, onCommit, onInvalid, onEnter, label, className, inputRef }) => {
  const stored = value === null ? '' : quantityText(value);
  const [draft, setDraft] = useState<string | null>(null);
  // A ref as well, so a field that disappears can still save what was typed
  const pending = useRef<{ text: string; from: string } | null>(null);

  const commit = () => {
    const edit = pending.current;
    pending.current = null;
    setDraft(null);
    if (!edit || edit.text.trim() === edit.from) return;
    if (!edit.text.trim()) return onCommit(null);
    const parsed = parseQuantity(edit.text);
    if (Number.isNaN(parsed)) return onInvalid();
    onCommit(parsed);
  };
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => () => latest.current(), []);

  return (
    <Input
      ref={inputRef}
      data-count-input
      inputMode="decimal"
      autoComplete="off"
      aria-label={label}
      placeholder="–"
      value={draft ?? stored}
      className={clsx('text-right tabular-nums', className)}
      onFocus={(e) => e.target.select()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        pending.current = { text: e.target.value, from: pending.current?.from ?? stored };
        setDraft(e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          pending.current = null;
          setDraft(null);
          return;
        }
        if (e.key !== 'Enter') return;
        e.preventDefault();
        commit();
        onEnter?.(e.currentTarget);
      }}
    />
  );
};
