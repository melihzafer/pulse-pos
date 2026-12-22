/** Product labels as print markup. The screen preview and the printer use the same output. */
import { eurToBgn, formatMoney, type Product } from '@pulse/core-logic';
import { money } from '../../lib/format';
import { barcodeSvg, escapeHtml } from './receiptHtml';

export interface LabelSettings {
  width: number; // mm
  height: number; // mm
  showBarcode: boolean;
  showPrice: boolean;
  showName: boolean;
  showSku: boolean;
  fontSize: 'small' | 'medium' | 'large';
  copies: number;
  /** roll: a label printer, one label per page. a4: many labels on a sheet. */
  paper: 'roll' | 'a4';
}

export const DEFAULT_LABEL_SETTINGS: LabelSettings = {
  width: 50, height: 25, showBarcode: true, showPrice: true, showName: true, showSku: false, fontSize: 'medium', copies: 1, paper: 'roll',
};

export const LABEL_PRESETS = [[38, 25], [50, 25], [60, 40], [80, 50]] as const;
export const LABEL_LIMITS = { width: [20, 150], height: [15, 100], copies: [1, 999] } as const;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** All heights in mm */
const LINE = 1.15;
const BARS_GAP = 0.7; // margin above the bars plus room for rounding
const GOOD_BARS = 6;
const MIN_BARS = 5; // shorter bars are a gamble with a hand scanner
const MIN_SHRINK = 0.7; // smaller text cannot be read at arm's length
const MIN_MODULE = 0.17; // thinnest bar that still survives a label printer

/** Below this a name gets one line, so that the price and the bars keep their room */
const nameLinesFor = (height: number) => (height > 25 ? 2 : 1);
const paddingFor = (height: number) => (height > 20 ? 1 : 0.5);

function fontSizes({ height, fontSize }: LabelSettings) {
  const scale = { small: 0.85, medium: 1, large: 1.15 }[fontSize];
  const mm = (share: number, min: number, max: number) => clamp(height * share, min, max) * scale;
  return { name: mm(0.11, 2.3, 4.5), sku: mm(0.08, 1.9, 3), price: mm(0.21, 4, 11), second: mm(0.085, 2, 3.2), code: mm(0.08, 1.9, 2.8) };
}

export function labelCss(settings: LabelSettings): string {
  const { width, height, paper } = settings;
  const size = fontSizes(settings);
  const font = (mm: number) => `font-size: calc(${mm.toFixed(2)}mm * var(--shrink, 1))`;
  return `
.label { width: ${width}mm; height: ${height}mm; padding: ${paddingFor(height)}mm 1.5mm; box-sizing: border-box; overflow: hidden; display: flex; flex-direction: column;
  align-items: center; justify-content: center; background: #fff; color: #000; font-family: Arial, sans-serif; text-align: center; line-height: ${LINE}; }
.label .name { flex: none; max-width: 100%; ${font(size.name)}; font-weight: 700; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: ${nameLinesFor(height)}; overflow-wrap: anywhere; }
.label .sku, .label .price, .label .second, .label .code { flex: none; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.label .sku { ${font(size.sku)}; }
.label .price { ${font(size.price)}; font-weight: 700; }
.label .second { ${font(size.second)}; }
.label .bars { flex: 1 0 var(--bars, ${MIN_BARS}mm); min-height: 0; max-height: 14mm; width: 100%; display: flex; justify-content: center; margin-top: 0.5mm; }
.label .bars svg { height: 100%; }
.label .code { ${font(size.code)}; letter-spacing: 0.2mm; }
${paper === 'roll'
    ? '.label { break-after: page; } .label:last-child { break-after: auto; }'
    : `.label { display: inline-flex; vertical-align: top; margin: 0 1mm 1mm 0; border: 0.2mm dashed #999; break-inside: avoid; } body { line-height: 0; } .label { line-height: ${LINE}; }`}
`;
}

const symbolFor = (code: string) => barcodeSvg(code, 40, /^\d{13}$/.test(code) ? 'EAN13' : 'CODE128') || barcodeSvg(code, 40);
/** Width of a symbol in thinnest-bar units */
const unitsOf = (svg: string) => Number(/viewBox="0 0 ([\d.]+)/.exec(svg)?.[1] ?? 0) / 1.4;

type LabelProduct = Pick<Product, 'name' | 'sale_price' | 'barcode' | 'sku'>;

/**
 * Decides how much the text gives way so the bars stay scannable. When even that is
 * not enough, the bars are left out and `problem` says why.
 */
export function fitLabel(product: LabelProduct, settings: LabelSettings, dualCurrency: boolean) {
  const { width, height, showName, showSku, showPrice, showBarcode } = settings;
  const size = fontSizes(settings);
  const code = showBarcode ? product.barcode?.trim() : undefined;
  let svg = code ? symbolFor(code) : '';
  const text = LINE * (
    (showName ? size.name * nameLinesFor(height) : 0)
    + (showSku && product.sku ? size.sku : 0)
    + (showPrice ? size.price + (dualCurrency ? size.second : 0) : 0)
    + (code ? size.code : 0)
  );
  const room = height - 2 * paddingFor(height);
  const shrinkFor = (bars: number) => Math.min(1, (room - (bars ? bars + BARS_GAP : 0)) / (text || 1));

  let problem: 'tooShort' | 'tooNarrow' | undefined;
  let bars = svg ? GOOD_BARS : 0;
  if (svg && (width - 3) / unitsOf(svg) < MIN_MODULE) problem = 'tooNarrow';
  else if (svg && shrinkFor(bars) < MIN_SHRINK) {
    bars = MIN_BARS;
    if (shrinkFor(bars) < MIN_SHRINK) problem = 'tooShort';
  }
  if (problem) {
    svg = '';
    bars = 0;
  }
  return { svg, bars, shrink: shrinkFor(bars), problem };
}

/** Bars stretched to the space there is. Only their widths relative to each other carry the code. */
function bars(svg: string): string {
  const maxWidth = (unitsOf(svg) * 0.45).toFixed(1); // no wider than 0.45 mm per bar unit
  return `<div class="bars">${svg
    .replace(/ width="[^"]*"/, ` width="100%" style="max-width:${maxWidth}mm" preserveAspectRatio="none"`)
    .replace(/ height="[^"]*"/, ' height="100%"')}</div>`;
}

export function renderLabel(product: LabelProduct, settings: LabelSettings, texts: { sku: string; dualCurrency: boolean }): string {
  const { showName, showSku, showPrice, showBarcode } = settings;
  const code = product.barcode?.trim();
  const fit = fitLabel(product, settings, texts.dualCurrency);
  return `<div class="label" style="--shrink:${fit.shrink.toFixed(3)};--bars:${fit.bars}mm">${[
    showName ? `<div class="name">${escapeHtml(product.name)}</div>` : '',
    showSku && product.sku ? `<div class="sku">${escapeHtml(`${texts.sku} ${product.sku}`)}</div>` : '',
    showPrice ? `<div class="price">${escapeHtml(money(product.sale_price))}</div>` : '',
    showPrice && texts.dualCurrency ? `<div class="second">${escapeHtml(formatMoney(eurToBgn(product.sale_price), 'BGN'))}</div>` : '',
    fit.svg ? bars(fit.svg) : '',
    showBarcode && code ? `<div class="code">${escapeHtml(code)}</div>` : '',
  ].join('')}</div>`;
}
