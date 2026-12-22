import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

import en from './locales/en.json';
import tr from './locales/tr.json';
import bg from './locales/bg.json';

// Each feature keeps its texts in locales/<language>/<namespace>.json and reads
// them with useTranslation('<namespace>'). The three big files are the shared base.
const files = import.meta.glob<Record<string, unknown>>('./locales/*/*.json', { eager: true, import: 'default' });
const resources: Record<string, Record<string, Record<string, unknown>>> = {
  en: { translation: en },
  tr: { translation: tr },
  bg: { translation: bg },
};
for (const [path, texts] of Object.entries(files)) {
  const [, language, namespace] = path.match(/locales\/(\w+)\/([\w-]+)\.json$/) ?? [];
  if (language && resources[language]) resources[language][namespace] = texts;
}

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: 'en',
    fallbackNS: 'translation',
    interpolation: {
      escapeValue: false, // react already safes from xss
    },
  });

const setLang = (language: string) => {
  document.documentElement.lang = language.slice(0, 2);
  void window.electronAPI?.setLanguage(language.slice(0, 2));
};
setLang(i18n.language ?? 'en');
i18n.on('languageChanged', setLang);

export default i18n;
