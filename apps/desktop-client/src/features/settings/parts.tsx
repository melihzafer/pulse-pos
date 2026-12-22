import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { toast } from 'sonner';
import { logActivity } from '@pulse/core-logic';
import { Button, Panel } from '../../components/ui';
import { useUnsavedChanges } from '../../lib/unsaved';

/** A short "Saved" next to a panel title, for settings that apply at once */
export function useSavedNote() {
  const { t } = useTranslation('settings');
  const [shown, setShown] = useState(false);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const flash = () => {
    setShown(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setShown(false), 2000);
  };
  const note = (
    <span role="status" className="flex items-center gap-1 text-sm text-ink-muted">
      {shown && <><Check size={16} className="text-good" aria-hidden />{t('saved')}</>}
    </span>
  );
  return [note, flash] as const;
}

/** A change to what this computer remembers, with its line in the activity log */
export const logSetting = (details: string) => void logActivity('settings_change', 'settings', details);

interface FormPanelProps {
  title: string;
  description?: string;
  dirty: boolean;
  /** Returns false when a field needs attention */
  onSave: () => boolean | Promise<boolean>;
  children: React.ReactNode;
}

/** A panel of typed fields: kept until Save, and leaving asks first. */
export const FormPanel: React.FC<FormPanelProps> = ({ title, description, dirty, onSave, children }) => {
  const { t } = useTranslation('settings');
  const [saving, setSaving] = useState(false);
  useUnsavedChanges(dirty);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || !dirty) return;
    setSaving(true);
    try {
      if (await onSave()) toast.success(t('savedToast', { name: title }));
    } catch (error) {
      console.error('Settings were not saved:', error);
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel title={title} description={description}>
      <form noValidate onSubmit={submit} className="space-y-4">
        {children}
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={saving} disabled={!dirty}>{t('save')}</Button>
        </div>
      </form>
    </Panel>
  );
};
