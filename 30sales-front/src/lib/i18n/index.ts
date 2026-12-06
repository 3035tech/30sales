import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

export type SupportedLocale = 'pt-BR' | 'en';

const storedLocale = window.localStorage.getItem('30sales-locale');
const browserLocale = navigator.language.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en';
const initialLocale: SupportedLocale = storedLocale === 'pt-BR' || storedLocale === 'en' ? storedLocale : browserLocale;

document.documentElement.lang = initialLocale;

async function loadLocale(locale: SupportedLocale) {
  return locale === 'pt-BR'
    ? (await import('./translations/pt-BR')).default
    : (await import('./translations/en')).default;
}

export const initialized = (async () => {
  const resources = await loadLocale(initialLocale);
  await i18n.use(initReactI18next).init({
    resources: { [initialLocale]: resources },
    lng: initialLocale,
    fallbackLng: initialLocale,
    interpolation: { escapeValue: false },
  });
})();

export async function changeLocale(locale: SupportedLocale) {
  await initialized;
  if (!i18n.hasResourceBundle(locale, 'translation')) {
    const resources = await loadLocale(locale);
    i18n.addResourceBundle(locale, 'translation', resources.translation, true, true);
  }
  await i18n.changeLanguage(locale);
}

i18n.on('languageChanged', (locale) => {
  window.localStorage.setItem('30sales-locale', locale);
  document.documentElement.lang = locale;
});

export default i18n;
