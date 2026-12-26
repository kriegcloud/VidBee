function lookup(dictionary: unknown, key: string): unknown {
  let value = dictionary
  for (const part of key.split('.')) {
    value = value && typeof value === 'object' ? Reflect.get(value, part) : undefined
  }
  return value
}

/**
 * Read one text of a dictionary for code that runs without the window's i18next. A count selects the
 * plural form of the language, as i18next does. Returns nothing when the dictionary lacks the text.
 */
export function dictionaryText(
  dictionary: unknown,
  language: string,
  key: string,
  values?: Record<string, unknown>
): string | undefined {
  const count = values?.count
  const counted =
    typeof count === 'number'
      ? lookup(dictionary, `${key}_${new Intl.PluralRules(language).select(count)}`)
      : undefined
  const text = typeof counted === 'string' ? counted : lookup(dictionary, key)
  return typeof text === 'string'
    ? text.replace(/\{\{(\w+)\}\}/g, (match, name: string) => String(values?.[name] ?? match))
    : undefined
}
