#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { log } from '@vidbee/logger/script'
import { untranslatedDebt } from './untranslated-debt.js'

const currentFilePath = fileURLToPath(import.meta.url)
const currentDirPath = path.dirname(currentFilePath)
const localesDir = path.join(currentDirPath, '..', '..', '..', 'packages', 'i18n', 'src', 'locales')
const baseLocaleFile = 'en.json'

const readJson = (filePath) => {
  try {
    const raw = fs.readFileSync(filePath, 'utf8')
    return JSON.parse(raw)
  } catch (error) {
    log.error(`ERROR: Failed to read ${filePath}`)
    log.error(String(error))
    process.exit(1)
  }
}

/**
 * Flatten a locale object to its leaf values.
 * Empty strings stay in the map so callers can reject them instead of
 * treating a present-but-blank key as translated.
 * @param {unknown} value Locale node.
 * @param {string} prefix Key path built so far.
 * @param {Map<string, unknown>} leaves Collected leaf values.
 * @returns {Map<string, unknown>}
 */
const collectLeafValues = (value, prefix = '', leaves = new Map()) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      const next = prefix ? `${prefix}.${key}` : key
      if (child && typeof child === 'object' && !Array.isArray(child)) {
        collectLeafValues(child, next, leaves)
      } else {
        leaves.set(next, child)
      }
    }
    return leaves
  }

  if (prefix) {
    leaves.set(prefix, value)
  }

  return leaves
}

/**
 * A copied English sentence is not a translation. Short labels, brand names,
 * URLs, and format examples are allowed to match English. Placeholders do not count as text.
 * @param {unknown} value Leaf value.
 * @returns {boolean}
 */
const isTranslatableCopy = (value) => {
  if (typeof value !== 'string') {
    return false
  }
  const text = value.replace(/\{\{[^}]*\}\}/g, '').trim()
  if (text.length <= 12) {
    return false
  }
  if (/^https?:\/\//.test(text)) {
    return false
  }
  if (!/[A-Za-z]{3,}/.test(text)) {
    return false
  }
  return true
}

/** Region used for the plural rules where the file name alone is not the tag the app declares. */
const pluralTags = { pt: 'pt-BR', zh: 'zh-CN' }
const optionalPluralCategories = ['zero', 'two', 'few', 'many']
const pluralSuffix = '_other'

/**
 * Plural families of English, named without the category.
 * @param {Iterable<string>} keys English keys.
 * @returns {string[]}
 */
const pluralFamilies = (keys) =>
  [...keys]
    .filter((key) => key.endsWith(pluralSuffix))
    .map((key) => key.slice(0, -pluralSuffix.length))

/**
 * Plural forms a language needs beyond the ones English has.
 * The Parties work on another branch adds the forms under `parties`; drop that filter when it lands.
 * @param {string[]} families Family names.
 * @param {string} locale Locale file name without extension.
 * @returns {string[]}
 */
const requiredPluralForms = (families, locale) => {
  const { pluralCategories } = new Intl.PluralRules(pluralTags[locale] ?? locale).resolvedOptions()
  return families
    .filter((family) => !family.startsWith('parties.'))
    .flatMap((family) => pluralCategories.map((category) => `${family}_${category}`))
}

if (!fs.existsSync(localesDir)) {
  log.error(`ERROR: Locales directory not found: ${localesDir}`)
  process.exit(1)
}

const localeFiles = fs
  .readdirSync(localesDir)
  .filter((file) => file.endsWith('.json'))
  .sort()

if (!localeFiles.includes(baseLocaleFile)) {
  log.error(`ERROR: Base locale file not found: ${baseLocaleFile}`)
  process.exit(1)
}

const baseLocalePath = path.join(localesDir, baseLocaleFile)
const baseLocaleData = readJson(baseLocalePath)
const baseValues = collectLeafValues(baseLocaleData)
const families = pluralFamilies(baseValues.keys())
const allowedKeys = new Set([
  ...baseValues.keys(),
  ...families.flatMap((family) =>
    optionalPluralCategories.map((category) => `${family}_${category}`)
  )
])

let hasMissing = false
let hasUntranslated = false
let hasExtra = false

for (const file of localeFiles) {
  if (file === baseLocaleFile) {
    continue
  }

  const localePath = path.join(localesDir, file)
  const localeData = readJson(localePath)
  const localeValues = collectLeafValues(localeData)

  const requiredKeys = new Set([
    ...baseValues.keys(),
    ...requiredPluralForms(families, path.basename(file, '.json'))
  ])
  const missing = [...requiredKeys].filter((key) => !localeValues.has(key))
  const empty = [...localeValues]
    .filter(([, value]) => typeof value !== 'string' || value.trim() === '')
    .map(([key]) => key)
  const knownDebt = new Set(untranslatedDebt[file] ?? [])
  const untranslated = [...baseValues.keys()].filter((key) => {
    const source = baseValues.get(key)
    return localeValues.get(key) === source && isTranslatableCopy(source) && !knownDebt.has(key)
  })
  const staleDebt = [...knownDebt].filter((key) => localeValues.get(key) !== baseValues.get(key))
  const extra = [...localeValues.keys()].filter((key) => !allowedKeys.has(key))

  if (missing.length > 0 || empty.length > 0) {
    hasMissing = true
    log.error(`ERROR: Missing keys in ${file}`)
    for (const key of [...missing, ...empty]) {
      log.error(`  - ${key}`)
    }
  }

  if (untranslated.length > 0) {
    hasUntranslated = true
    log.error(`ERROR: Untranslated English copy in ${file}`)
    for (const key of untranslated) {
      log.error(`  - ${key}`)
    }
  }

  if (staleDebt.length > 0) {
    hasUntranslated = true
    log.error(`ERROR: ${file} translates keys still listed in untranslated-debt.js`)
    for (const key of staleDebt) {
      log.error(`  - ${key}`)
    }
  }

  if (extra.length > 0) {
    hasExtra = true
    log.error(`ERROR: Extra keys in ${file}`)
    for (const key of extra) {
      log.error(`  - ${key}`)
    }
  }
}

if (hasMissing || hasUntranslated || hasExtra) {
  process.exit(1)
}

log.log('OK: All locale files include every key from en.json.')
