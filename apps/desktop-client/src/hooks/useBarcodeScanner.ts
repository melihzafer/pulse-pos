import { useEffect, useRef } from 'react';
import { isModalOpen } from '../components/ui';

/** Scanners send a key every few milliseconds; people rarely stay under this for a whole code */
const KEY_GAP_MS = 50;
/** Some scanners pause a little before the closing Enter */
const ENTER_GAP_MS = 100;
const MIN_LENGTH = 3;

export interface ScanInfo {
  /** A dialog is open, so the code must not change anything behind it */
  blocked: boolean;
}

export interface BarcodeScannerOptions {
  onScan: (code: string, info: ScanInfo) => void;
  enabled?: boolean;
}

interface Snapshot {
  field: HTMLInputElement | HTMLTextAreaElement;
  value: string;
}

const snapshot = (target: EventTarget | null): Snapshot | null =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? { field: target, value: target.value } : null;

/** A scanner types into whatever has focus. Put that field back the way it was, so React sees it too. */
const restore = ({ field, value }: Snapshot) => {
  const prototype = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
};

/**
 * Listens for barcode scanners anywhere in the window. It runs in the capture phase and
 * swallows the closing Enter, so a scan never presses a focused button or sends a form.
 */
export function useBarcodeScanner({ onScan, enabled = true }: BarcodeScannerOptions): void {
  const handler = useRef(onScan);
  handler.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    let code = '';
    let last = 0;
    let before: Snapshot | null = null;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const gap = e.timeStamp - last;
      if (e.key === 'Enter') {
        const scanned = code.length >= MIN_LENGTH && gap <= ENTER_GAP_MS ? code : '';
        code = '';
        if (!scanned) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (before) restore(before);
        handler.current(scanned, { blocked: isModalOpen() });
        return;
      }
      if (e.key.length !== 1) return;
      if (gap > KEY_GAP_MS || !code) {
        code = '';
        before = snapshot(e.target);
      }
      code += e.key;
      last = e.timeStamp;
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [enabled]);
}

export default useBarcodeScanner;
