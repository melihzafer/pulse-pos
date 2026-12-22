import React from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@pulse/core-logic';
import { Panel, Switch } from '../../../components/ui';
import { logSetting, useSavedNote } from '../parts';

export const TillSection: React.FC = () => {
  const { t } = useTranslation('settings');
  const settings = useSettingsStore();
  const [note, flash] = useSavedNote();

  const toggle = (key: 'enableShifts' | 'blindClose' | 'requirePayReason' | 'allowOversell') => ({
    label: t(`till.${key}`),
    hint: t(`till.${key}Hint`),
    checked: settings[key],
    onChange: (value: boolean) => {
      settings.updateSettings({ [key]: value });
      logSetting(`Till setting ${key}: ${value ? 'on' : 'off'}`);
      flash();
    },
  });

  return (
    <Panel title={t('till.title')} description={t('till.description')} actions={note}>
      <div className="divide-y divide-line [&>*]:!rounded-none [&>*]:py-3 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
        <Switch {...toggle('enableShifts')} />
        {settings.enableShifts && <Switch {...toggle('blindClose')} />}
        {settings.enableShifts && <Switch {...toggle('requirePayReason')} />}
        <Switch {...toggle('allowOversell')} />
      </div>
    </Panel>
  );
};
