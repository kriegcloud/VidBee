import { sanitizeOutput } from '@vidbee/task-queue-legacy'

const SECRET_PARAMETER =
  /token|secret|session|passw|credential|policy|expires|signature|api[-_]?key|(?:^|[-_])(?:sig|auth|oauth|key|hash)$/i
const MAX_REASON = 1000

/** Options of yt-dlp whose value is, or can hold, a sign-in. */
const SECRET_OPTION =
  /^--(?:[a-z-]*(?:header|username|password|twofactor|token|secret|certificate|downloader-args|extractor-args|postprocessor-args)[a-z-]*|exec|netrc-cmd|ap-mso)$/
const SECRET_SHORT_OPTION = /^-[up2]/
/** The quoting of formatYtDlpCommand: an argument is bare, or in double quotes with escapes. */
const ARGUMENT = /(?:"(?:\\[\s\S]|[^"\\])*"|[^\s"])+/g

/** The address of a page without the parameters that sign somebody in; what names the page stays. */
export function publicPageUrl(value: string | undefined): string | undefined {
  if (!(value && URL.canParse(value))) {
    return
  }
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol)) {
    return
  }
  url.username = ''
  url.password = ''
  url.hash = ''
  for (const key of [...url.searchParams.keys()]) {
    if (SECRET_PARAMETER.test(key)) {
      url.searchParams.delete(key)
    }
  }
  return url.href
}

/** The address of a picture as the window loads it. Its signature belongs to the picture alone. */
export function publicPictureUrl(value: string | undefined): string | undefined {
  return value && /^https?:\/\//i.test(value) ? value : undefined
}

const cleanAddresses = (text: string) =>
  text.replace(/https?:\/\/[^\s"'<>]+/gi, (address) => publicPageUrl(address) ?? '<address>')

/**
 * Why the host failed, for an agent. A failure can repeat the whole yt-dlp call and its log, so
 * only the error lines of yt-dlp count, or else the lines that hold no command.
 */
export function publicReason(error: unknown): string | undefined {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const lines = message
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const errors = lines.filter((line) => /\bERROR:/.test(line))
  const kept = errors.length ? errors : lines.filter((line) => !/\s--?[a-z]/i.test(line))
  // The addresses go first: a mark for removed text would end them.
  const reason = sanitizeOutput(cleanAddresses(kept.join('\n'))).trim()
  return reason ? reason.slice(0, MAX_REASON) : undefined
}

/** The yt-dlp command the window shows, without any sign-in; undefined if it cannot be read. */
export function publicCommand(command: string): string | undefined {
  if (command.replace(ARGUMENT, '').trim()) {
    return
  }
  let secretNext = false
  const safe = (command.match(ARGUMENT) ?? []).map((argument) => {
    if (secretNext) {
      secretNext = false
      return '<redacted>'
    }
    const option = argument.replace(/[=][\s\S]*$/, '')
    if (SECRET_OPTION.test(option)) {
      secretNext = option === argument
      return secretNext ? option : `${option}=<redacted>`
    }
    if (SECRET_SHORT_OPTION.test(argument)) {
      secretNext = argument.length === 2
      return secretNext ? argument : `${argument.slice(0, 2)}<redacted>`
    }
    return argument
  })
  return sanitizeOutput(cleanAddresses(safe.join(' ')))
}
