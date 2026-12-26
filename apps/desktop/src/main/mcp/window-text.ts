import { type TranslationDictionary, translationResources } from '@vidbee/i18n'
import { normalizeLanguageCode } from '@vidbee/i18n/languages'
import { settingsManager } from '../settings.compatibility'

function dictionary(language: string): unknown {
  const bundle = translationResources[normalizeLanguageCode(language)]
  return (bundle as { translation?: TranslationDictionary }).translation
}

function lookup(source: unknown, key: string): unknown {
  let value = source
  for (const part of key.split('.')) {
    value = value && typeof value === 'object' ? Reflect.get(value, part) : undefined
  }
  return value
}

/** Translate a text into the language of the window, for files that must match its exports. */
export function windowText(key: string, values?: Record<string, unknown>): string {
  const text = lookup(dictionary(settingsManager.get('language')), key)
  const found = typeof text === 'string' ? text : lookup(dictionary('en'), key)
  return (typeof found === 'string' ? found : key).replace(
    /\{\{(\w+)\}\}/g,
    (match, name: string) => String(values?.[name] ?? match)
  )
}
