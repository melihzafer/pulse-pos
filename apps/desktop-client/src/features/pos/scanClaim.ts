import { useEffect, useRef } from 'react';

/**
 * Lets a dialog take a barcode scan for itself: a gift card number, or a scan that must
 * not land in an amount. The register's own listener (hooks/useBarcodeScanner) puts
 * fields back and swallows the closing Enter while a dialog is open, so this one is
 * attached when the module loads, which makes it run first.
 */
type Claim = (code: string) => void;

/** Same limits as the register's listener */
const KEY_GAP_MS = 50;
const ENTER_GAP_MS = 100;
const MIN_LENGTH = 3;

const claims: React.MutableRefObject<Claim>[] = [];
let code = '';
let last = 0;
let field: { input: HTMLInputElement; value: string } | null = null;

/** Takes the scanned characters out of the field they were typed into, so React sees it too */
function restore() {
  if (!field) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field.input, field.value);
  field.input.dispatchEvent(new Event('input', { bubbles: true }));
}

function onKeyDown(e: KeyboardEvent) {
  if (claims.length === 0 || e.ctrlKey || e.metaKey) return;
  const gap = e.timeStamp - last;
  if (e.key === 'Enter') {
    const scanned = code.length >= MIN_LENGTH && gap <= ENTER_GAP_MS ? code : '';
    code = '';
    if (!scanned) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    restore();
    claims[claims.length - 1].current(scanned);
    return;
  }
  if (e.key.length !== 1) return;
  if (gap > KEY_GAP_MS || !code) {
    code = '';
    // Outside a field, the dialog may still move the typing into its own marked field
    const input = e.target instanceof HTMLInputElement ? e.target : document.querySelector<HTMLInputElement>('input[data-scan-field]');
    field = input ? { input, value: input.value } : null;
  }
  code += e.key;
  last = e.timeStamp;
}

if (typeof window !== 'undefined') window.addEventListener('keydown', onKeyDown, true);

/** While mounted, scans go to the newest caller only */
export function useScanClaim(onScan: Claim): void {
  const handler = useRef(onScan);
  handler.current = onScan;
  useEffect(() => {
    claims.push(handler);
    code = '';
    return () => {
      claims.splice(claims.indexOf(handler), 1);
    };
  }, []);
}
