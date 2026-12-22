import { DEFAULT_RECEIPT_TEMPLATE, type ReceiptComponent, type ReceiptTemplate } from './types';

const KEY = 'pulse-receipt-templates';

/**
 * Templates saved by older versions carry sample texts that were never the shop's own.
 * They become the matching shop fields, so nothing invented gets printed.
 */
function upgrade(component: ReceiptComponent): ReceiptComponent[] {
  if (component.type !== 'text') return [component];
  if (component.content === 'PULSE POS') return [{ ...component, type: 'field', field: 'store_name', content: undefined }];
  if (component.content === 'Thank you for your purchase!') return [{ ...component, type: 'field', field: 'receipt_footer', content: undefined }];
  return component.content === 'Visit us again soon!' ? [] : [component];
}

/** The shop's receipt designs. There is always at least one, and exactly one is the default. */
export function loadTemplates(defaultName: string): ReceiptTemplate[] {
  let saved: ReceiptTemplate[] = [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (Array.isArray(parsed)) saved = (parsed as ReceiptTemplate[]).filter((t) => t?.id && Array.isArray(t.components));
  } catch (error) {
    console.error('Receipt templates could not be read:', error);
  }
  if (saved.length === 0) return [{ ...DEFAULT_RECEIPT_TEMPLATE, name: defaultName }];
  const defaultId = (saved.find((t) => t.isDefault) ?? saved[0]).id;
  return saved.map((t) => ({ ...t, isDefault: t.id === defaultId, components: t.components.flatMap(upgrade) }));
}

export function saveTemplates(templates: ReceiptTemplate[]): void {
  localStorage.setItem(KEY, JSON.stringify(templates));
}

/** The design that is printed */
export const activeTemplate = (defaultName: string): ReceiptTemplate => {
  const templates = loadTemplates(defaultName);
  return templates.find((t) => t.isDefault) ?? templates[0];
};
