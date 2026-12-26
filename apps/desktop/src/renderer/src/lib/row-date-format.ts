import { formatDateTime } from '@vidbee/ui/lib/format-date-time'

const ROW_DATE: Intl.DateTimeFormatOptions = {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
}

/** The short date of a library row in the language of the app. */
export const formatRowDate = (date: Date, language: string): string =>
  Number.isNaN(date.getTime()) ? String(date) : formatDateTime(date, language, ROW_DATE)
