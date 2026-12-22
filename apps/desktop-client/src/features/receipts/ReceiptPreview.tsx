import React, { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@pulse/core-logic';
import { PAPER, receiptCss, renderReceipt, type ReceiptSale, type ReceiptShop } from './receiptHtml';
import type { ReceiptTemplate } from './types';

/**
 * Shows print markup exactly as the printer gets it. A shadow root keeps the app's
 * styles away from it. The markup comes from our own renderers, which escape all text.
 */
export const HtmlPreview: React.FC<{ html: string; css: string; label: string; className?: string; style?: React.CSSProperties }> = ({ html, css, label, className, style }) => {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>:host { display: block; color: #000; }\n${css}</style>${html}`;
  }, [html, css]);
  return <div ref={host} role="img" aria-label={label} className={className} style={style} />;
};

/** The paper widths in CSS pixels, so the white margin around the print is true to size */
const SHEET = { '58mm': 219, '80mm': 302 } as const;

export const ReceiptPreview: React.FC<{ template: ReceiptTemplate; data: ReceiptSale; shop: ReceiptShop }> = ({ template, data, shop }) => {
  const { t } = useTranslation('receipts');
  const dualCurrency = useSettingsStore((s) => s.enableDualCurrencyDisplay);
  const width = SHEET[template.paperWidth];
  return (
    <HtmlPreview
      label={t('designer.paperLabel', { width: PAPER[template.paperWidth].widthMm })}
      html={renderReceipt(template, data, shop, { t, dualCurrency })}
      css={receiptCss(template.paperWidth)}
      className="mx-auto shrink-0 rounded-sm border border-line bg-white py-3 shadow-raised"
      style={{ width }}
    />
  );
};

export default ReceiptPreview;
