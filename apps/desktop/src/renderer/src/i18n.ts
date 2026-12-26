import { createLazyI18nOptions, lazyLocaleBackend } from '@vidbee/i18n/lazy'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

/** Keep document language and direction aligned with the selected UI locale. */
const syncLanguageDirection = () => {
  document.documentElement.lang = i18n.resolvedLanguage ?? i18n.language
  document.documentElement.dir = i18n.dir()
}

i18n.on('languageChanged', syncLanguageDirection)
// English is bundled; every other language loads when it is chosen.
void i18n
  .use(initReactI18next)
  .use(lazyLocaleBackend)
  .init(createLazyI18nOptions())
  .then(syncLanguageDirection)

export default i18n
