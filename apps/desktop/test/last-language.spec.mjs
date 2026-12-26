import { afterEach, beforeEach, expect, it, vi } from '@effect/vitest'
import i18next from 'i18next'
import { SHARE_CAPTURE_HASH } from '../src/shared/types/share-card'

const KEY = 'vidbee:last-language'
let saved
let writes

/** Loads the window's language module as a new start does. */
const start = async (localStorage) => {
  vi.resetModules()
  vi.stubGlobal('localStorage', localStorage)
  return await import('../src/renderer/src/i18n')
}

beforeEach(() => {
  saved = {}
  writes = []
  vi.stubGlobal('document', { documentElement: {} })
})
afterEach(() => {
  // Every start shares one i18next, so the listeners of a test must not hear the next one.
  i18next.off('languageChanged')
  vi.unstubAllGlobals()
})

const storage = {
  getItem: (key) => saved[key] ?? null,
  setItem: (key, value) => {
    saved[key] = value
    writes.push(value)
  }
}

it('has the texts of the last language before the window shows anything', async () => {
  saved[KEY] = 'de'
  const { default: i18n, lastLanguageLoad } = await start(storage)
  expect(lastLanguageLoad).toBeInstanceOf(Promise)
  await lastLanguageLoad
  expect(i18n.language).toBe('de')
  expect(i18n.t('settings.general')).toBe('Allgemein')
  expect(document.documentElement).toMatchObject({ dir: 'ltr', lang: 'de' })
  expect(writes).toEqual(['de'])
})

it('does not make an English window wait, and remembers each later choice', async () => {
  const { default: i18n, lastLanguageLoad } = await start(storage)
  expect(lastLanguageLoad).toBeUndefined()
  expect(i18n.t('settings.general')).toBe('General')
  await i18n.changeLanguage('ar')
  expect(saved[KEY]).toBe('ar')
  expect(document.documentElement.dir).toBe('rtl')
  await i18n.changeLanguage('en')
  expect(saved[KEY]).toBe('en')
})

it('starts in English when the storage holds an unknown language or cannot be used', async () => {
  saved[KEY] = 'xx'
  expect((await start(storage)).lastLanguageLoad).toBeUndefined()
  const refuse = () => {
    throw new Error('denied')
  }
  const { default: i18n, lastLanguageLoad } = await start({ getItem: refuse, setItem: refuse })
  expect(lastLanguageLoad).toBeUndefined()
  await i18n.changeLanguage('de')
  expect(i18n.t('settings.general')).toBe('Allgemein')
})

it('leaves the hidden capture window in English and the remembered language alone', async () => {
  saved[KEY] = 'ar'
  vi.stubGlobal('location', { hash: `#${SHARE_CAPTURE_HASH}` })
  const { default: i18n, lastLanguageLoad } = await start(storage)
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(lastLanguageLoad).toBeUndefined()
  expect(i18n.language).toBe('en')
  expect(document.documentElement.dir).toBe('ltr')
  expect(writes).toEqual([])
})
