import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Delete } from 'lucide-react';
import { Button, Input, Modal } from '../../components/ui';
import { calculate } from './calc';

const KEYS = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '.', '(', '+', ')'];

export const CalculatorModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useTranslation('cash');
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const result = calculate(text);
  // Answer with the decimal mark the person is typing with
  const shown = result === null ? '' : String(result).replace('.', text.includes(',') ? ',' : '.');

  const type = (next: string) => {
    setFailed(false);
    setText(next);
    input.current?.focus();
  };
  const equals = () => {
    if (result === null) setFailed(text.trim() !== '');
    else type(shown);
  };

  return (
    <Modal open size="sm" title={t('calculator.title')} onClose={onClose} onSubmit={equals}>
      <Input
        ref={input}
        data-autofocus
        inputMode="decimal"
        aria-label={t('calculator.sum')}
        aria-invalid={failed || undefined}
        className="!h-12 text-right text-xl tabular-nums"
        value={text}
        onChange={(e) => type(e.target.value)}
      />
      <p className={`mt-1 h-6 text-right text-sm tabular-nums ${failed ? 'text-bad' : 'text-ink-muted'}`} aria-live="polite">
        {failed ? t('calculator.invalid') : shown && shown !== text ? `= ${shown}` : ''}
      </p>
      <div className="mt-2 grid grid-cols-4 gap-2">
        {KEYS.map((key) => <Button key={key} size="lg" className="tabular-nums" onClick={() => type(text + key)}>{key}</Button>)}
        <Button size="lg" icon={Delete} onClick={() => type(text.slice(0, -1))} aria-label={t('calculator.erase')} />
        <Button size="lg" className="col-span-2" onClick={() => type('')}>{t('calculator.clear')}</Button>
        <Button size="lg" type="submit" variant="primary" className="col-span-4">=</Button>
      </div>
    </Modal>
  );
};
