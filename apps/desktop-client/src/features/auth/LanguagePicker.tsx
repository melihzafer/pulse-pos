import React from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '@pulse/core-logic';
import { Segmented } from '../../components/ui';

type Language = 'en' | 'tr' | 'bg';

/** Each language is written in itself, so it can be found by someone who reads only that one */
const NAMES: Record<Language, string> = { en: 'English', tr: 'Türkçe', bg: 'Български' };

export const LanguagePicker: React.FC = () => {
  const { t, i18n } = useTranslation('staff');
  const current = (['en', 'tr', 'bg'] as const).find((l) => i18n.language?.startsWith(l)) ?? 'en';
  return (
    <Segmented<Language>
      label={t('language')}
      value={current}
      onChange={(language) => {
        useSettingsStore.getState().updateSettings({ language });
        void i18n.changeLanguage(language);
      }}
      options={(Object.keys(NAMES) as Language[]).map((value) => ({ value, label: NAMES[value] }))}
    />
  );
};
