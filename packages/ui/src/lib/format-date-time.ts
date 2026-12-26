const DATE_AND_TIME: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }
const RENEW_AFTER_MS = 60_000

let kept:
  | {
      readonly format: Intl.DateTimeFormat
      readonly language: string
      readonly madeAt: number
      readonly offset: number
      readonly options: Intl.DateTimeFormatOptions
    }
  | undefined

/**
 * Write a date the way the app language does, whatever the system language is. Building a formatter costs far more
 * than using it, so the cards of a page share the last one. It keeps the time zone it was built with, so it is renewed
 * when the system's clock moves to another offset, and after a minute for a zone with the same offset.
 */
export const formatDateTime = (
  value: Date | number,
  language: string,
  options: Intl.DateTimeFormatOptions = DATE_AND_TIME
): string => {
  const now = new Date()
  const offset = now.getTimezoneOffset()
  if (
    !kept ||
    kept.language !== language ||
    kept.options !== options ||
    kept.offset !== offset ||
    Math.abs(now.getTime() - kept.madeAt) > RENEW_AFTER_MS
  ) {
    kept = {
      format: new Intl.DateTimeFormat(language, options),
      language,
      madeAt: now.getTime(),
      offset,
      options
    }
  }
  return kept.format.format(value)
}
