import React, { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import {
  ArrowDown, ArrowUp, Barcode, Calculator, ChevronDown, ChevronRight, Copy, Hash, Image, List, Minus, MoveVertical,
  Pencil, Plus, Printer, QrCode, Star, Trash2, Type, Wallet, type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { logActivity, useAuthStore, useSettingsStore } from '@pulse/core-logic';
import {
  askText, Badge, Button, confirm, Field, IconButton, Input, Modal, Page, Panel, Segmented, Select, SkeletonRows, Textarea,
} from '../../components/ui';
import { useBusiness } from '../../hooks/useBusiness';
import { useUnsavedChanges } from '../../lib/unsaved';
import { printDesign } from '../../lib/print';
import type { ScreenProps } from '../../lib/navigation';
import { ReceiptPreview } from './ReceiptPreview';
import { exampleSale, lastSale, shopOf } from './receiptData';
import { loadTemplates, saveTemplates } from './templates';
import { CONDITIONS, FIELD_GROUPS, PART_TYPES, type ReceiptComponent, type ReceiptTemplate } from './types';

const ICONS: Record<ReceiptComponent['type'], LucideIcon> = {
  text: Type, field: Hash, logo: Image, items: List, totals: Calculator, payments: Wallet,
  divider: Minus, spacer: MoveVertical, barcode: Barcode, qrcode: QrCode,
};
/** Parts whose look can be changed */
const ALIGNABLE: ReceiptComponent['type'][] = ['text', 'field', 'logo', 'barcode', 'qrcode'];
const TEXT_LIKE: ReceiptComponent['type'][] = ['text', 'field'];
/** Wide enough for the printed logo, small enough to store */
const LOGO_PIXELS = 384;

const newId = () => crypto.randomUUID();
const copyParts = (parts: ReceiptComponent[]) => parts.map((p) => ({ ...p, id: newId() }));
const same = (a: ReceiptTemplate, b: ReceiptTemplate) => JSON.stringify(a) === JSON.stringify(b);

async function readLogo(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, LOGO_PIXELS / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas');
  context.fillStyle = '#fff'; // transparent areas must not print black
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

export const ReceiptDesignerScreen: React.FC<Partial<ScreenProps>> = ({ onNavigate }) => {
  const { t } = useTranslation('receipts');
  const canEdit = useAuthStore((s) => s.hasPermission)('settings.general');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const business = useBusiness();
  const shop = useMemo(() => shopOf(business), [business]);

  const [templates, setTemplates] = useState(() => loadTemplates(t('designer.defaultName')));
  const [draft, setDraft] = useState(() => templates.find((x) => x.isDefault) ?? templates[0]);
  const [openPart, setOpenPart] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [source, setSource] = useState<'last' | 'example'>('last');
  const list = useRef<HTMLUListElement>(null);

  const saved = templates.find((x) => x.id === draft.id) ?? draft;
  const dirty = !same(saved, draft);
  useUnsavedChanges(dirty);

  const last = useLiveQuery(() => lastSale(workspaceId), [workspaceId]);
  const example = useMemo(() => exampleSale(t, workspaceId), [t, workspaceId]);
  const preview = source === 'last' && last ? last : example;

  const store = (next: ReceiptTemplate[], open: ReceiptTemplate) => {
    saveTemplates(next);
    setTemplates(next);
    setDraft(open);
  };
  const log = (action: 'create' | 'update' | 'delete', template: ReceiptTemplate, what: string) =>
    void logActivity(action, 'receipt_template', `${what}: ${template.name}`, template.id);

  const save = () => {
    if (!canEdit) return;
    if (!draft.name.trim()) return;
    const next = { ...draft, updatedAt: new Date().toISOString() };
    const known = templates.some((x) => x.id === next.id);
    store(known ? templates.map((x) => (x.id === next.id ? next : x)) : [...templates, next], next);
    log('update', next, 'Receipt design saved');
    toast.success(t('designer.saved', { name: next.name }));
  };

  /** Switching to another design drops the edits, so the person decides first */
  const mayDiscard = async () =>
    !dirty || confirm({ title: t('designer.discard.title'), message: t('designer.discard.message', { name: saved.name }), confirmLabel: t('designer.discard.confirm'), danger: true });

  const open = async (id: string) => {
    const next = templates.find((x) => x.id === id);
    if (!next) return;
    if (!(await mayDiscard())) return;
    setDraft(next);
    setOpenPart(null);
  };

  const add = (template: ReceiptTemplate, message: string) => {
    if (!canEdit) return;
    store([...templates, template], template);
    setOpenPart(null);
    log('create', template, 'Receipt design created');
    toast.success(t(message, { name: template.name }));
  };
  const duplicate = async () => {
    if (!canEdit) return;
    if (dirty && !(await confirm({ title: t('designer.duplicate'), message: t('designer.copyKeepsChanges', { name: saved.name }), confirmLabel: t('designer.duplicate') }))) return;
    const now = new Date().toISOString();
    add({ ...draft, id: newId(), name: t('designer.copyName', { name: draft.name }), isDefault: false, components: copyParts(draft.components), createdAt: now, updatedAt: now }, 'designer.duplicated');
  };
  const create = async () => {
    if (!canEdit) return;
    if (!(await mayDiscard())) return;
    const name = await askText({ title: t('designer.new.title'), message: t('designer.new.message'), label: t('designer.name'), confirmLabel: t('designer.new.confirm'), required: true });
    if (!name) return;
    const now = new Date().toISOString();
    const source = templates.find((x) => x.isDefault) ?? templates[0];
    add({ ...source, id: newId(), name, isDefault: false, components: copyParts(source.components), createdAt: now, updatedAt: now }, 'designer.created');
  };

  const rename = async () => {
    if (!canEdit) return;
    const name = await askText({ title: t('designer.rename.title'), label: t('designer.name'), confirmLabel: t('designer.rename.confirm'), initialValue: draft.name, required: true });
    if (!name || name === draft.name) return;
    const renamed = { ...saved, name };
    const next = templates.map((x) => (x.id === draft.id ? renamed : x));
    store(next, { ...draft, name });
    log('update', renamed, 'Receipt design renamed');
    toast.success(t('designer.renamed', { name }));
  };

  const setDefault = () => {
    if (!canEdit) return;
    const next = templates.map((x) => ({ ...x, isDefault: x.id === draft.id }));
    store(next, { ...draft, isDefault: true });
    log('update', draft, 'Default receipt design set');
    toast.success(t('designer.defaultSet', { name: draft.name }));
  };

  const remove = async () => {
    if (!canEdit) return;
    if (!(await confirm({ title: t('designer.delete.title', { name: saved.name }), message: t('designer.delete.message'), confirmLabel: t('designer.delete.confirm'), danger: true }))) return;
    let rest = templates.filter((x) => x.id !== draft.id);
    if (!rest.some((x) => x.isDefault)) rest = rest.map((x, i) => ({ ...x, isDefault: i === 0 }));
    store(rest, rest.find((x) => x.isDefault) ?? rest[0]);
    setOpenPart(null);
    log('delete', saved, 'Receipt design deleted');
    toast.success(t('designer.deleted', { name: saved.name }));
  };

  const testPrint = async () => {
    setPrinting(true);
    const result = await printDesign(draft, preview);
    setPrinting(false);
    if (result.ok) toast.success(t('designer.testSent'));
    else if (!result.cancelled) toast.error(result.message);
  };

  const setParts = (components: ReceiptComponent[]) => {
    if (!canEdit) return;
    setDraft((d) => ({ ...d, components }));
  };
  const updatePart = (id: string, updates: Partial<ReceiptComponent>) => {
    if (!canEdit) return;
    setDraft((d) => ({ ...d, components: d.components.map((p) => (p.id === id ? { ...p, ...updates } : p)) }));
  };

  const addPart = (type: ReceiptComponent['type']) => {
    if (!canEdit) return;
    const added: ReceiptComponent = {
      id: newId(), type, alignment: ALIGNABLE.includes(type) ? 'center' : 'left', fontSize: 'normal',
      ...(type === 'text' && { content: t('designer.newText') }),
      ...(type === 'field' && { field: 'store_name' as const }),
      ...(type === 'spacer' && { height: 10 }),
    };
    const at = draft.components.findIndex((p) => p.id === openPart);
    const parts = [...draft.components];
    parts.splice(at < 0 ? parts.length : at + 1, 0, added);
    setParts(parts);
    setOpenPart(added.id);
    setAdding(false);
  };

  const move = (index: number, by: -1 | 1) => {
    if (!canEdit) return;
    const parts = [...draft.components];
    const to = index + by;
    if (to < 0 || to >= parts.length) return;
    [parts[index], parts[to]] = [parts[to], parts[index]];
    setParts(parts);
  };

  // A new or moved part is scrolled into view
  useEffect(() => {
    list.current?.querySelector('[data-open="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [openPart, draft.components]);

  const partName = (p: ReceiptComponent) => {
    if (p.type === 'field' && p.field) return t(`field.${p.field}`);
    if (p.type === 'text' && p.content?.trim()) return p.content.trim();
    return t(`part.${p.type}`);
  };

  const missingShop = !shop.name || !shop.address;

  return (
    <Page
      title={t('designer.title')}
      actions={
        <>
          <Button icon={Printer} loading={printing} onClick={testPrint}>{t('designer.testPrint')}</Button>
          <Button variant="primary" disabled={!canEdit || !dirty} onClick={save}>{t('designer.save')}</Button>
        </>
      }
      toolbar={
        <>
          <Select aria-label={t('designer.design')} value={draft.id} onChange={(e) => void open(e.target.value)} className="!w-60">
            {templates.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Select>
          <div className="flex items-center gap-0.5">
            <IconButton icon={Plus} label={t('designer.new.title')} disabled={!canEdit} onClick={() => void create()} />
            <IconButton icon={Pencil} label={t('designer.rename.title')} disabled={!canEdit} onClick={() => void rename()} />
            <IconButton icon={Copy} label={t('designer.duplicate')} disabled={!canEdit} onClick={() => void duplicate()} />
            <IconButton icon={Trash2} tone="danger" label={templates.length > 1 ? t('designer.delete.confirm') : t('designer.delete.last')} disabled={!canEdit || templates.length <= 1} onClick={() => void remove()} />
          </div>
          {draft.isDefault
            ? <Badge tone="accent">{t('designer.isDefault')}</Badge>
            : <Button size="sm" icon={Star} disabled={!canEdit} onClick={setDefault}>{t('designer.makeDefault')}</Button>}
          <Segmented
            className="ml-auto"
            label={t('designer.paperWidth')}
            value={draft.paperWidth}
            onChange={(paperWidth) => setDraft((d) => ({ ...d, paperWidth }))}
            options={[{ value: '58mm', label: t('designer.mm', { width: 58 }) }, { value: '80mm', label: t('designer.mm', { width: 80 }) }]}
          />
          {dirty && <span className="text-sm text-warn" role="status">{t('designer.unsaved')}</span>}
        </>
      }
    >
      <div className="flex items-start gap-4">
        <Panel
          title={t('designer.parts')}
          description={t('designer.partsHint')}
          actions={<Button size="sm" icon={Plus} disabled={!canEdit} onClick={() => setAdding(true)}>{t('designer.addPart')}</Button>}
          flush
          className="min-w-0 flex-1"
        >
          <ul ref={list} className="divide-y divide-line">
            {draft.components.map((p, index) => {
              const expanded = openPart === p.id;
              const Icon = ICONS[p.type];
              const name = partName(p);
              return (
                <li key={p.id} data-open={expanded}>
                  <div
                    className={clsx('flex items-center gap-1 pr-2', expanded && 'bg-accent-soft')}
                    onKeyDown={(e) => {
                      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !canEdit) return;
                      e.preventDefault();
                      move(index, e.key === 'ArrowUp' ? -1 : 1);
                      const button = e.target as HTMLElement;
                      requestAnimationFrame(() => button.focus());
                    }}
                  >
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setOpenPart(expanded ? null : p.id)}
                      className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-3 text-left text-sm hover:bg-surface-sunken focus-visible:outline-offset-[-2px]"
                    >
                      {expanded ? <ChevronDown size={16} className="shrink-0 text-ink-faint" aria-hidden /> : <ChevronRight size={16} className="shrink-0 text-ink-faint" aria-hidden />}
                      <Icon size={16} className="shrink-0 text-ink-muted" aria-hidden />
                      <span className="truncate text-ink">{name}</span>
                      {p.showIf && <span className="ml-auto shrink-0 pl-2 text-ink-faint">{t(`condition.${p.showIf}`)}</span>}
                    </button>
                    <IconButton size="sm" icon={ArrowUp} label={t('designer.moveUp', { name })} disabled={!canEdit || index === 0} onClick={() => move(index, -1)} />
                    <IconButton size="sm" icon={ArrowDown} label={t('designer.moveDown', { name })} disabled={!canEdit || index === draft.components.length - 1} onClick={() => move(index, 1)} />
                    <IconButton size="sm" icon={Trash2} tone="danger" label={t('designer.removePart', { name })} disabled={!canEdit} onClick={() => { setParts(draft.components.filter((x) => x.id !== p.id)); setOpenPart(null); }} />
                  </div>
                  {expanded && (
                    <fieldset disabled={!canEdit} className="border-t border-line bg-surface-sunken/50 p-4">
                      <PartEditor part={p} onChange={(updates) => updatePart(p.id, updates)} />
                    </fieldset>
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>

        <aside aria-label={t('designer.preview')} className="sticky top-0 w-[334px] shrink-0 space-y-3">
          {last === undefined ? <SkeletonRows rows={8} /> : (
            <>
              <Segmented
                className="flex"
                label={t('designer.previewWith')}
                value={last ? source : 'example'}
                onChange={setSource}
                options={last
                  ? [{ value: 'last', label: t('designer.lastSale') }, { value: 'example', label: t('designer.exampleSale') }]
                  : [{ value: 'example', label: t('designer.exampleSale') }]}
              />
              <div className="max-h-[calc(100vh-17rem)] overflow-y-auto overflow-x-hidden rounded-xl bg-surface-sunken p-2" tabIndex={0}>
                <ReceiptPreview template={draft} data={preview} shop={shop} />
              </div>
              {missingShop && (
                <p className="text-sm text-ink-muted">
                  {t('designer.shopMissing')}{' '}
                  {onNavigate && (
                    <button type="button" className="rounded font-medium text-accent-ink hover:underline" onClick={() => onNavigate('settings', { section: 'business' })}>
                      {t('designer.openSettings')}
                    </button>
                  )}
                </p>
              )}
            </>
          )}
        </aside>
      </div>

      <Modal open={adding} onClose={() => setAdding(false)} title={t('designer.addPart')} description={t('designer.addHint')} size="md">
        <div className="grid grid-cols-2 gap-2">
          {PART_TYPES.map((type) => {
            const Icon = ICONS[type];
            return (
              <Button key={type} size="lg" icon={Icon} className="!justify-start" onClick={() => addPart(type)}>{t(`part.${type}`)}</Button>
            );
          })}
        </div>
      </Modal>
    </Page>
  );
};

const PartEditor: React.FC<{ part: ReceiptComponent; onChange: (updates: Partial<ReceiptComponent>) => void }> = ({ part, onChange }) => {
  const { t } = useTranslation('receipts');
  const [height, setHeight] = useState(String(part.height ?? 10));
  const file = useRef<HTMLInputElement>(null);

  const chooseLogo = async (chosen: File | undefined) => {
    if (!chosen) return;
    try {
      onChange({ content: await readLogo(chosen) });
    } catch (error) {
      console.error('Logo could not be read:', error);
      toast.error(t('editor.logoError'));
    }
  };

  return (
    <div className="grid grid-cols-2 gap-4">
      {part.type === 'text' && (
        <Field label={t('editor.text')} className="col-span-2">
          <Textarea rows={2} value={part.content ?? ''} onChange={(e) => onChange({ content: e.target.value })} />
        </Field>
      )}
      {part.type === 'field' && (
        <Field label={t('editor.field')} className="col-span-2" hint={t('editor.fieldHint')}>
          <Select value={part.field ?? ''} onChange={(e) => onChange({ field: e.target.value as ReceiptComponent['field'] })}>
            {Object.entries(FIELD_GROUPS).map(([group, fields]) => (
              <optgroup key={group} label={t(`fieldGroup.${group}`)}>
                {fields.map((f) => <option key={f} value={f}>{t(`field.${f}`)}</option>)}
              </optgroup>
            ))}
          </Select>
        </Field>
      )}
      {part.type === 'logo' && (
        <div className="col-span-2 flex flex-wrap items-center gap-2">
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={(e) => { void chooseLogo(e.target.files?.[0]); e.target.value = ''; }} />
          <Button icon={Image} onClick={() => file.current?.click()}>{part.content ? t('editor.changeLogo') : t('editor.chooseLogo')}</Button>
          {part.content && <Button variant="danger-ghost" onClick={() => onChange({ content: undefined })}>{t('editor.removeLogo')}</Button>}
          <p className="w-full text-sm text-ink-faint">{t('editor.logoHint')}</p>
        </div>
      )}
      {part.type === 'spacer' && (
        <Field label={t('editor.height')} hint={t('editor.heightHint')}>
          <Input
            inputMode="numeric"
            value={height}
            onChange={(e) => {
              const typed = e.target.value.replace(/\D/g, '');
              setHeight(typed);
              if (Number(typed) >= 2 && Number(typed) <= 80) onChange({ height: Number(typed) });
            }}
            onBlur={() => setHeight(String(part.height ?? 10))}
          />
        </Field>
      )}
      {ALIGNABLE.includes(part.type) && (
        <div>
          <p className="mb-1.5 text-sm font-medium text-ink">{t('editor.alignment')}</p>
          <Segmented
            label={t('editor.alignment')}
            size="lg"
            value={part.alignment ?? 'left'}
            onChange={(alignment) => onChange({ alignment })}
            options={[{ value: 'left', label: t('editor.left') }, { value: 'center', label: t('editor.center') }, { value: 'right', label: t('editor.right') }]}
          />
        </div>
      )}
      {TEXT_LIKE.includes(part.type) && (
        <>
          <Field label={t('editor.size')}>
            <Select value={part.fontSize ?? 'normal'} onChange={(e) => onChange({ fontSize: e.target.value as ReceiptComponent['fontSize'] })}>
              {(['small', 'normal', 'large', 'xlarge'] as const).map((s) => <option key={s} value={s}>{t(`editor.sizes.${s}`)}</option>)}
            </Select>
          </Field>
          <fieldset className="col-span-2 flex flex-wrap gap-x-6 gap-y-2">
            <legend className="mb-1.5 text-sm font-medium text-ink">{t('editor.style')}</legend>
            {(['bold', 'italic', 'underline'] as const).map((style) => (
              <label key={style} className="flex min-h-8 items-center gap-2 text-sm text-ink">
                <input type="checkbox" className="h-4 w-4 accent-accent" checked={Boolean(part[style])} onChange={(e) => onChange({ [style]: e.target.checked })} />
                {t(`editor.${style}`)}
              </label>
            ))}
          </fieldset>
        </>
      )}
      <Field label={t('editor.showWhen')}>
        <Select value={part.showIf ?? ''} onChange={(e) => onChange({ showIf: (e.target.value || undefined) as ReceiptComponent['showIf'] })}>
          <option value="">{t('condition.always')}</option>
          {CONDITIONS.map((c) => <option key={c} value={c}>{t(`condition.${c}`)}</option>)}
        </Select>
      </Field>
    </div>
  );
};

export default ReceiptDesignerScreen;
