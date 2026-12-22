import { toast } from 'sonner';
import type { WorkspaceSettings } from '@pulse/core-logic';
import { formatDateTime } from '../../lib/format';
import { escapeHtml, printPage } from '../../lib/print';

export interface Slip {
  /** What the paper is, such as "Layaway LAY-004" */
  title: string;
  shop: Partial<WorkspaceSettings>;
  /** Label and value pairs. A null draws a rule between groups. */
  rows: Array<[string, string] | null>;
  footer?: string;
}

const CSS = `.slip h1 { font-size: 1.15em; margin: 0 0 2px; text-align: center; }
.slip p { margin: 0; text-align: center; }
.slip table { width: 100%; border-collapse: collapse; }
.slip td { padding: 1px 0; vertical-align: top; }
.slip td + td { text-align: right; padding-left: 8px; white-space: nowrap; }
.slip hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }`;

/** A short paper for money that did not go through a sale: layaway and debt payments */
export async function printSlip({ title, shop, rows, footer }: Slip): Promise<void> {
  const head = [shop.business_name, shop.address, shop.phone].filter((line): line is string => Boolean(line));
  const body = rows
    .map((row) => (row ? `<tr><td>${escapeHtml(row[0])}</td><td>${escapeHtml(row[1])}</td></tr>` : '<tr><td colspan="2"><hr></td></tr>'))
    .join('');
  const html = `<div class="slip">${head.map((line, i) => (i === 0 ? `<h1>${escapeHtml(line)}</h1>` : `<p>${escapeHtml(line)}</p>`)).join('')}<hr><p><b>${escapeHtml(title)}</b></p><p>${escapeHtml(formatDateTime(new Date()))}</p><hr><table>${body}</table>${footer ? `<hr><p>${escapeHtml(footer)}</p>` : ''}</div>`;
  const result = await printPage({ title, html, css: CSS, paper: 'receipt' });
  if (!result.ok && !result.cancelled) toast.error(result.message);
}
