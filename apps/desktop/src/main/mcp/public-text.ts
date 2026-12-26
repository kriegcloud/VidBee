import { removeSignIns, sanitizeOutput } from '@vidbee/task-queue-legacy'

const SECRET_PARAMETER =
  /token|secret|session|passw|credential|policy|expires|signature|api[-_]?key|(?:^|[-_])(?:sig|auth|oauth|key|hash)$/i
const MAX_REASON = 1000

/** Options of yt-dlp whose value is, or can hold, a sign-in. */
const SECRET_OPTION =
  /^--(?=[a-z-]+$)(?:[a-z-]*?(?:header|username|password|twofactor|token|secret|certificate|downloader-args|extractor-args|postprocessor-args)|(?:exec|netrc-cmd|ap-mso)$)/
const SECRET_SHORT_OPTION = /^-[up2]/
/** Options whose value is a proxy. Its host stays, because it can be the reason of a failure. */
const PROXY_OPTION = /^--(?:geo-verification-)?proxy$/
/** The quoting of formatYtDlpCommand: an argument is bare, or in double quotes with escapes. */
const QUOTED = /"((?:\\[\s\S]|[^"\\])*)"/g
/** A line that repeats a command. A name in quotes can start with one dash, as in "-Live- in Berlin.mp4". */
const COMMAND_LINE = /\s(?:--?|[["']+--)[a-z]/i
const NEXT_ARGUMENT = /\s*((?:"(?:\\[\s\S]|[^"\\])*"|[^\s"])+)\s*/y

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

/**
 * The addresses of a text without their sign-ins. The sign-ins go first: a password can hold a quote or an
 * angle bracket, where the address would end. The mark in place of a password whose end is a guess stays.
 */
const cleanAddresses = (text: string) =>
  removeSignIns(text).replace(
    /https?:\/\/(<redacted>@)?[^\s"'<>]+/gi,
    (address, mark: string | undefined) => {
      const page = publicPageUrl(mark ? address.replace(mark, '') : address)
      return (mark ? page?.replace('://', `://${mark}`) : page) ?? '<address>'
    }
  )

/**
 * A proxy without its sign-in, which is everything up to the last "@". A proxy can have no scheme, so no rule
 * for addresses finds each one. Takes the value or the whole option.
 */
const withoutProxySignIn = (argument: string) =>
  argument.replace(/^((?:--[a-z-]+=)?(?:\w+:\/\/)?)[\s\S]*@/, '$1')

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
  const kept = errors.length ? errors : lines.filter((line) => !COMMAND_LINE.test(line))
  // The addresses go first: a mark for removed text would end them.
  const reason = sanitizeOutput(cleanAddresses(kept.join('\n'))).trim()
  return reason ? reason.slice(0, MAX_REASON) : undefined
}

/** The arguments of a command as they are written, or nothing when a quote stays open. */
function readArguments(command: string): readonly string[] | undefined {
  const found: string[] = []
  let end = 0
  while (end < command.length) {
    NEXT_ARGUMENT.lastIndex = end
    const argument = NEXT_ARGUMENT.exec(command)?.[1]
    if (argument === undefined) {
      return
    }
    found.push(argument)
    end = NEXT_ARGUMENT.lastIndex
  }
  return found
}

/** The value of an argument, without the quotes around it or a part of it. */
const withoutQuotes = (argument: string) =>
  argument.replace(QUOTED, (_, text: string) => text.replace(/\\([\s\S])/g, '$1'))

/** Writes a changed argument the way formatYtDlpCommand does. */
const withQuotes = (value: string) =>
  /[\s"'\\]/.test(value) ? `"${value.replace(/(["\\])/g, '\\$1')}"` : value

/** The yt-dlp command the window shows, without any sign-in; undefined if it cannot be read. */
export function publicCommand(command: string): string | undefined {
  let secretNext = false
  let proxyNext = false
  const safe = readArguments(command)?.map((argument) => {
    const value = withoutQuotes(argument)
    if (secretNext) {
      secretNext = false
      return '<redacted>'
    }
    const option = value.replace(/[=][\s\S]*$/, '')
    if (proxyNext || PROXY_OPTION.test(option)) {
      proxyNext = !proxyNext && option === value
      const proxy = withoutProxySignIn(value)
      return proxy === value ? argument : withQuotes(proxy)
    }
    if (SECRET_OPTION.test(option)) {
      secretNext = option === value
      return secretNext ? option : `${option}=<redacted>`
    }
    if (SECRET_SHORT_OPTION.test(value)) {
      secretNext = value.length === 2
      return secretNext ? value : `${value.slice(0, 2)}<redacted>`
    }
    return argument
  })
  return safe && sanitizeOutput(cleanAddresses(safe.join(' ')))
}
