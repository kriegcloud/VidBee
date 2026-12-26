import { type TranslationDictionary, translationResources } from '@vidbee/i18n'
import { normalizeLanguageCode } from '@vidbee/i18n/languages'
import { dictionaryText } from '../lib/dictionary-text'
import { settingsManager } from '../settings.compatibility'

/** Translate a text into the language of the window, for files that must match its exports. */
export function windowText(key: string, values?: Record<string, unknown>): string {
  const text = (language: ReturnType<typeof normalizeLanguageCode>) => {
    const bundle = translationResources[language]
    const dictionary = (bundle as { translation?: TranslationDictionary }).translation
    return dictionaryText(dictionary, language, key, values)
  }
  return text(normalizeLanguageCode(settingsManager.get('language'))) ?? text('en') ?? key
}
