import { defaultLanguageCode, normalizeLanguageCode } from '@vidbee/i18n/languages'
import { createLazyI18nOptions, lazyLocaleBackend } from '@vidbee/i18n/lazy'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { isShareCaptureHash } from '../../compatibility/shared/types/share-card'

const LAST_LANGUAGE_KEY = 'vidbee:last-language'

const readLastLanguage = () => {
  try {
    return normalizeLanguageCode(globalThis.localStorage?.getItem(LAST_LANGUAGE_KEY))
  } catch {
    return defaultLanguageCode
  }
}

const rememberLanguage = (language: string) => {
  try {
    globalThis.localStorage?.setItem(LAST_LANGUAGE_KEY, language)
  } catch {
    // The next start then shows English until the settings arrive.
  }
}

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

// The hidden capture window never learns the settings and draws its picture in English.
const followsSettings = !isShareCaptureHash(globalThis.location?.hash ?? '')
const lastLanguage = followsSettings ? readLastLanguage() : defaultLanguageCode
/**
 * Settles when the texts of the last session's language are in place, and is undefined for English.
 * The settings still decide the language; this only keeps English text away until they arrive.
 */
export const lastLanguageLoad =
  lastLanguage === defaultLanguageCode
    ? undefined
    : i18n.changeLanguage(lastLanguage).then(
        () => undefined,
        () => undefined
      )
if (followsSettings) {
  i18n.on('languageChanged', rememberLanguage)
}

export default i18n
