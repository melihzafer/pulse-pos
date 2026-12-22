import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Printer, Receipt } from 'lucide-react';
import { toast } from 'sonner';
import { useSettingsStore, type PrinterConfig } from '@pulse/core-logic';
import { Button, Field, Input, Panel, Segmented, Switch } from '../../../components/ui';
import type { ScreenProps } from '../../../lib/navigation';
import { testPrinter } from '../../../lib/print';
import { mayLeave } from '../../../lib/unsaved';
import { activeTemplate } from '../../receipts/templates';
import { FormPanel, logSetting, useSavedNote } from '../parts';

const HOST = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;
const DOTTED = /^\d+(\.\d+){3}$/;
const validAddress = (text: string) =>
  DOTTED.test(text) ? text.split('.').every((part) => Number(part) <= 255) : HOST.test(text);

export const PrinterSection: React.FC<{ onNavigate?: ScreenProps['onNavigate'] }> = ({ onNavigate }) => {
  const { t } = useTranslation(['settings', 'receipts']);
  const printer = useSettingsStore((s) => s.printer);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const [note, flash] = useSavedNote();
  const [testing, setTesting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const paper = activeTemplate(t('receipts:designer.defaultName')).paperWidth;
  const noAddress = printer.mode === 'network' && !printer.ip;

  const change = (changes: Partial<PrinterConfig>, log: string) => {
    updateSettings({ printer: { ...useSettingsStore.getState().printer, ...changes } });
    logSetting(log);
    flash();
  };

  /** Leaving network mode closes the address form, so typed but unsaved text is asked about */
  const switchMode = async (mode: PrinterConfig['mode']) => {
    if (mode === printer.mode || (dirty && !(await mayLeave()))) return;
    change({ mode }, `Receipt printer: ${mode}`);
  };

  const test = async () => {
    setTesting(true);
    const result = await testPrinter();
    setTesting(false);
    if (result.ok) toast.success(t('printer.testSent'));
    else if (!result.cancelled) toast.error(result.message);
  };

  return (
    <>
      <Panel title={t('printer.title')} actions={note}>
        <div className="space-y-4">
          <div>
            <Segmented
              label={t('printer.mode')}
              value={printer.mode}
              onChange={(mode) => void switchMode(mode)}
              options={[{ value: 'system', label: t('printer.system') }, { value: 'network', label: t('printer.network') }]}
            />
            <p className="mt-2 text-sm text-ink-muted">{t(printer.mode === 'system' ? 'printer.systemHint' : 'printer.networkHint')}</p>
          </div>
          <div className="border-t border-line pt-2">
            <Switch
              label={t('printer.autoPrint')}
              hint={t('printer.autoPrintHint')}
              checked={printer.autoPrint}
              onChange={(autoPrint) => change({ autoPrint }, `Print after every sale ${autoPrint ? 'on' : 'off'}`)}
            />
          </div>
        </div>
      </Panel>

      {printer.mode === 'network' && <AddressForm printer={printer} onDirty={setDirty} />}

      <Panel title={t('printer.checkTitle')}>
        <p className="text-sm text-ink-muted">{t('printer.paper', { width: paper })}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button icon={Printer} loading={testing} disabled={dirty || noAddress} onClick={test}>{t('printer.test')}</Button>
          {onNavigate && <Button icon={Receipt} onClick={() => onNavigate('receipt-designer')}>{t('receipts.designer')}</Button>}
        </div>
        {(dirty || noAddress) && <p className="mt-2 text-sm text-ink-faint">{t(dirty ? 'printer.saveFirst' : 'printer.addressFirst')}</p>}
      </Panel>
    </>
  );
};

const AddressForm: React.FC<{ printer: PrinterConfig; onDirty: (dirty: boolean) => void }> = ({ printer, onDirty }) => {
  const { t } = useTranslation('settings');
  const [ip, setIp] = useState(printer.ip);
  const [port, setPort] = useState(String(printer.port));
  const [errors, setErrors] = useState<{ ip?: string; port?: string }>({});
  const dirty = ip.trim() !== printer.ip || port.trim() !== String(printer.port);
  React.useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  const save = () => {
    const address = ip.trim();
    const number = Number(port);
    const next = {
      ip: validAddress(address) ? undefined : t('printer.ipInvalid'),
      port: Number.isInteger(number) && number > 0 && number <= 65535 ? undefined : t('printer.portInvalid'),
    };
    setErrors(next);
    if (next.ip || next.port) return false;
    useSettingsStore.getState().updateSettings({ printer: { ...useSettingsStore.getState().printer, ip: address, port: number } });
    setIp(address);
    setPort(String(number));
    logSetting(`Receipt printer address: ${address}:${number}`);
    return true;
  };

  return (
    <FormPanel title={t('printer.addressTitle')} dirty={dirty} onSave={save}>
      <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-4">
        <Field label={t('printer.ip')} error={errors.ip} required>
          <Input value={ip} placeholder="192.168.1.100" onChange={(e) => setIp(e.target.value)} />
        </Field>
        <Field label={t('printer.port')} error={errors.port} required>
          <Input inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} />
        </Field>
      </div>
    </FormPanel>
  );
};
