import React from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@pulse/core-logic';
import { Field, Panel, Segmented, Select } from '../../../components/ui';
import { LocationSelector } from '../../../components/LocationSelector';
import { useTill } from '../../locations/till';
import { logSetting, useSavedNote } from '../parts';

// Each language is named in itself, so it can be found by someone who reads no other
const LANGUAGES = [['en', 'English'], ['tr', 'Türkçe'], ['bg', 'Български']];

const LOCK_MINUTES = [0, 1, 2, 5, 10, 30];

export const ComputerSection: React.FC<{ canManage: boolean }> = ({ canManage }) => {
  const { t, i18n } = useTranslation('settings');
  const { theme, language, autoLockMinutes, updateSettings } = useSettingsStore();
  const { till, changeTill } = useTill();
  const [note, flash] = useSavedNote();

  return (
    <>
      <Panel title={t('computer.title')} description={t('computer.description')} actions={note}>
        <div className="space-y-4">
          <Field label={t('computer.language')} className="max-w-xs">
            <Select
              value={(language || i18n.language).slice(0, 2)}
              onChange={(e) => { updateSettings({ language: e.target.value }); flash(); }}
            >
              {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </Select>
          </Field>
          <div>
            <p className="mb-1.5 text-sm font-medium text-ink">{t('computer.theme')}</p>
            <Segmented
              label={t('computer.theme')}
              value={theme}
              onChange={(value) => { updateSettings({ theme: value }); flash(); }}
              options={[{ value: 'light', label: t('computer.light') }, { value: 'dark', label: t('computer.dark') }]}
            />
          </div>
        </div>
      </Panel>
      {canManage && (
        <Panel title={t('computer.lockTitle')}>
          <Field label={t('computer.lock')} hint={t('computer.lockHint')} className="max-w-xs">
            <Select
              value={autoLockMinutes}
              onChange={(e) => {
                const minutes = Number(e.target.value);
                updateSettings({ autoLockMinutes: minutes });
                logSetting(`Automatic lock: ${minutes ? `${minutes} minutes` : 'off'}`);
                flash();
              }}
            >
              {LOCK_MINUTES.map((minutes) => (
                <option key={minutes} value={minutes}>{minutes ? t('computer.lockAfter', { minutes }) : t('computer.lockOff')}</option>
              ))}
            </Select>
          </Field>
        </Panel>
      )}
      {canManage && (
        <Panel title={t('computer.locationTitle')}>
          <Field label={t('computer.location')} hint={t('computer.locationHint')} className="max-w-xs">
            <LocationSelector
              selectedLocationId={till?.id}
              onLocationChange={async (id) => {
                if (await changeTill(id)) { logSetting('Changed the location of this till'); flash(); }
              }}
            />
          </Field>
        </Panel>
      )}
    </>
  );
};
