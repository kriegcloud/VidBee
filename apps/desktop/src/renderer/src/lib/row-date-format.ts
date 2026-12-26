const RENEW_AFTER_MS = 60_000
let format: Intl.DateTimeFormat | undefined
let madeAt = 0

/**
 * The short date of a library row. Building a formatter costs far more than using it, so rows share one. It keeps the
 * time zone it was built with, so it is renewed after a minute to follow a change of the system's time zone.
 */
export const formatRowDate = (date: Date): string => {
  if (Number.isNaN(date.getTime())) {
    return String(date)
  }
  const now = performance.now()
  if (!format || now - madeAt > RENEW_AFTER_MS) {
    format = new Intl.DateTimeFormat(undefined, {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })
    madeAt = now
  }
  return format.format(date)
}
