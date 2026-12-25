const DATE_AND_TIME: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }

/** Write a date the way the app language does, whatever the system language is. */
export const formatDateTime = (
  value: Date | number,
  language: string,
  options: Intl.DateTimeFormatOptions = DATE_AND_TIME
): string => new Intl.DateTimeFormat(language, options).format(value)
