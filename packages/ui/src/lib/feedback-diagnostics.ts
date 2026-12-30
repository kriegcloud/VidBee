import { hideSignIns } from '@vidbee/task-queue/classifier'

export interface FeedbackAppInfo {
  appVersion?: string | null
  osVersion?: string | null
  diagnostics?: Record<string, string | number | boolean | null | undefined>
}

interface FeedbackTask {
  id: string
  title?: string
  type?: string
  status?: string
  createdAt?: number
  startedAt?: number
  completedAt?: number
  origin?: string
  taskKind?: string
  attempt?: number
  maxAttempts?: number
  internalStatus?: string
  statusReason?: string | null
  errorCategory?: string
  resolvedFormatId?: string
  selectedFormat?: {
    format_id?: string
    formatId?: string
    ext?: string
    width?: number
    height?: number
    fps?: number
    vcodec?: string
    acodec?: string
    protocol?: string
    language?: string
  }
}

export interface FeedbackDiagnostics {
  appInfo?: FeedbackAppInfo
  error?: string | null
  sourceUrl?: string | null
  ytDlpCommand?: string | null
  ytDlpLog?: string | null
  task?: FeedbackTask
  stage?: 'metadata' | 'download' | 'general'
  language?: string
  userAgent?: string
}

export const FEEDBACK_REPORT_FILENAME = 'vidbee-diagnostics.txt'
export const FEEDBACK_GITHUB_URL = 'https://github.com/nexmoe/VidBee/issues/new/choose'
export const FEEDBACK_EMAIL = 'team@vidbee.org'
const MAILTO_PREFIX = `mailto:${FEEDBACK_EMAIL}?subject=VidBeep%20feedback&body=`
const MAX_MAILTO_LENGTH = 1900
/** A name with one of these words in it stands for a secret. */
const SENSITIVE_WORD =
  'token|password|secret|signature|credential|api.?key|authorization|cookie|session|key-pair-id'
/** These names are too short or too common for that, so they count as a whole and only in a query. */
const SENSITIVE_NAME = 'sig|key|jwt|auth|pass|pwd|policy|hdnts|hdnea'
const SENSITIVE_QUERY_KEY = new RegExp(`${SENSITIVE_WORD}|^(?:${SENSITIVE_NAME})$`, 'i')
/** A value in quotes, as a command or a Python list prints it. A log can be cut before the closing quote. */
const QUOTED = String.raw`"(?:\\.|[^"\\\r\n])*"?|'(?:\\.|[^'\\\r\n])*'?`
const PROXY_OPTION = '--(?:geo-verification-)?proxy'
const SIGN_IN_OPTION = '--(?:username|password|twofactor|video-password|ap-username|ap-password)'
/** What stands between an option and its value, in a command or in the list of arguments that yt-dlp prints. */
const BEFORE_VALUE = String.raw`(?:=|[ \t]+|["'],\s*)`
const PROXY_ARGUMENT = new RegExp(`(${PROXY_OPTION}${BEFORE_VALUE})(${QUOTED}|\\S+)`, 'gi')
/** The same for the user name and password of a page. */
const SIGN_IN_ARGUMENT = new RegExp(
  String.raw`(${SIGN_IN_OPTION}${BEFORE_VALUE})(?!\[REDACTED\])(?:${QUOTED}|\S+)`,
  'gi'
)
/** One character of an option and its value that stand in the same quotes. The value can hold a space. */
const IN_QUOTES = String.raw`(?:\\.|(?!\1)[^\\\r\n])`
/** Its sign-in has a length limit so that a long line without an "@" takes no longer to read. */
const QUOTED_PROXY_ARGUMENT = new RegExp(
  String.raw`(["'])(${PROXY_OPTION}=(?:\w+:\/\/)?)${IN_QUOTES}{0,500}@`,
  'gi'
)
const QUOTED_SIGN_IN_ARGUMENT = new RegExp(`(["'])(${SIGN_IN_OPTION}=)${IN_QUOTES}*`, 'gi')
/** The debug log of yt-dlp repeats the proxy for each kind of address. */
const PROXY_MAP = /\bProxy map: \{[^\r\n]*/gi

/** The start of a query or fragment, also in an address that is a query value: %3F is "?" and %26 is "&". */
const QUERY_START = '[?&;#]|%(?:25)*(?:3F|26|23)'
/** The name of a secret. Its length has a limit so that a long line takes no longer to read. */
const SECRET_KEY = String.raw`(?:(?<![\w.-])|${QUERY_START})[\w.-]{0,40}(?:${SENSITIVE_WORD})[\w.-]{0,40}|(?:${QUERY_START})(?:${SENSITIVE_NAME})`
/** One character of a value. A quote or a bracket belongs to it unless the text around it goes on there. */
const VALUE_CHARACTER = String.raw`(?:[^\s&"'\`<>]|["'\`<>](?![\s,:;)}\]]|$))`
/** Secrets as "name=value", and the same where "=" is written as %3D and ends at a %26 of the same level. */
const SECRET_VALUES = [
  new RegExp(String.raw`((?:${SECRET_KEY})=)(?!\[REDACTED)${VALUE_CHARACTER}+`, 'gi'),
  new RegExp(String.raw`((?:${SECRET_KEY})%((?:25)*)3D)(?:(?!%\2(?:26))${VALUE_CHARACTER})+`, 'gi')
]

/**
 * Hide the sign-in of a proxy, which is everything up to the last "@".
 *
 * A proxy can have no scheme and its password can hold a quote, so no rule for addresses would find it.
 */
const hideProxySignIn = (proxy: string): string =>
  proxy.replace(/^(["']?(?:\w+:\/\/)?).*@/, '$1REDACTED@')

/** Hide the sensitive query values of one address. */
function redactQuery(address: string): string {
  try {
    const url = new URL(address)
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEY.test(key)) {
        url.searchParams.set(key, 'REDACTED')
      }
    }
    return url.toString()
  } catch {
    return address
  }
}

/** Remove credentials from diagnostic text while retaining useful error and command context. */
export function redactFeedbackText(value: string): string {
  const withoutArguments = value
    .replace(QUOTED_SIGN_IN_ARGUMENT, '$1$2[REDACTED]')
    .replace(QUOTED_PROXY_ARGUMENT, '$1$2REDACTED@')
    .replace(SIGN_IN_ARGUMENT, '$1[REDACTED]')
    .replace(PROXY_ARGUMENT, (_, option: string, proxy: string) => option + hideProxySignIn(proxy))
    .replace(PROXY_MAP, (map) => map.replace(new RegExp(QUOTED, 'g'), hideProxySignIn))
  const withoutQueries = hideSignIns(withoutArguments)
    .replaceAll('<redacted>', 'REDACTED')
    .replace(/\b(?:https?|ftps?|socks(?:4a?|5h?)?):\/\/[^\s<>"'`]+/gi, redactQuery)
  // An address in a text ends at a quote, and an address in a query or a fragment has values of its own.
  return SECRET_VALUES.reduce((text, secret) => text.replace(secret, '$1REDACTED'), withoutQueries)
    .replace(
      /((?:proxy-authorization|authorization|set-cookie|cookie|x-api-key|x-auth-token)\s*:\s*)[^\r\n]+/gi,
      '$1[REDACTED]'
    )
    .replace(/(\/Users\/|\/home\/|[A-Z]:\\Users\\)[^/\\\s]+/gi, '$1[USER]')
}

/** Format recorded task timestamps without inventing values for older history records. */
function formatTimestamp(value?: number): string | undefined {
  if (value === undefined || !Number.isFinite(value)) {
    return undefined
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

/** Keep private source paths, signed links and local filenames out of agent messages. */
export function redactDownloadFailure(text: string): string {
  return redactFeedbackText(text)
    .replace(/\b(?:https?|ftps?|socks(?:4a?|5h?)?):\/\/[^\s<>"'`]+/gi, '[URL]')
    .replace(/(?:\/home\/|\/Users\/|[A-Z]:\\Users\\)[^\r\n]*/gi, '[local path]')
    // Paths may contain spaces. Drop the rest of that line, keeping later log entries.
    .replace(/(^|[\s=:"'(\[])(?:file:\/\/|\/(?=\S)|[A-Z]:[\\/]|\\\\)[^\r\n]*/gim, '$1[local path]')
}

export interface FailureTask extends FeedbackTask {
  url: string
  error?: string | null
  captureCode?: string
  attemptId?: string
  previousAttempts?: string
  mediaId?: string
  parentId?: string | null
  batchId?: string
  sourceMediaKind?: string
}

export function mediaIdentifier(task: FailureTask) {
  return task.mediaId ?? /^(?:onlyfans|fansly)_.+_(\d+)_/.exec(task.id)?.[1]
}

/** Older tasks used auth-required as a catch-all. Preserve that value separately. */
export function failureCode(task: FailureTask) {
  if (task.captureCode) {
    return task.captureCode
  }
  const message = task.error ?? ''
  if (
    /target page, context or browser has been closed|browser (?:has been |was )?(?:closed|disconnected)/i.test(
      message
    )
  ) {
    return 'browser-closed'
  }
  if (/page (?:has been |was )?closed/i.test(message)) {
    return 'page-closed'
  }
  if (/page\.goto:.*timeout|navigation timeout/i.test(message)) {
    return 'navigation-timeout'
  }
  if (
    /not (?:in the |on the )?(?:saved )?map|not mapped|map this available media|map it using the dedicated browser/i.test(
      message
    )
  ) {
    return 'mapping-missing'
  }
  if (
    /stale map|mapping.stale|saved profile identity does not match|remap the profile/i.test(message)
  ) {
    return 'mapping-stale'
  }
  if (/HTTP 429|asked to slow down/i.test(message)) {
    return 'rate-limited'
  }
  if (/HTTP 403/i.test(message)) {
    return 'access-denied'
  }
  if (/downloaded file is incomplete/i.test(message)) {
    return 'transfer-incomplete'
  }
  if (/publish media|publication failed/i.test(message)) {
    return 'publication-failed'
  }
  if (/media is locked|post without (?:its|this) media/i.test(message)) {
    return 'media-unavailable'
  }
  return task.errorCategory ?? 'unknown'
}

export function failureHint(task: FailureTask) {
  switch (failureCode(task)) {
    case 'browser-closed':
    case 'page-closed':
      return 'download.diagnostics.closed'
    case 'navigation-timeout':
      return 'download.diagnostics.timeout'
    case 'media-not-mapped':
    case 'profile-not-linked':
    case 'profile-identity-mismatch':
    case 'mapping-missing':
    case 'mapping-stale':
      return 'download.diagnostics.remap'
    default:
      return undefined
  }
}

export function stableSource(url: string) {
  if (!URL.canParse(url)) {
    return undefined
  }
  const source = new URL(url)
  if (
    !/^https?:$/.test(source.protocol) ||
    source.username ||
    source.password ||
    (source.pathname === '/' && !source.search) ||
    /(?:^|\.)(?:cdn\d*|cloudfront|ofcdn|b-cdn)\./i.test(source.hostname) ||
    /\.(?:mp4|webm|m3u8|mpd|jpe?g|png|webp)$/i.test(source.pathname) ||
    [...source.searchParams.keys()].some((key) => SENSITIVE_QUERY_KEY.test(key)) ||
    redactFeedbackText(source.href) !== source.href
  ) {
    return undefined
  }
  return url
}

export type LogState = 'available' | 'missing' | 'unavailable' | 'read-failed'

const clean = (value: string | undefined | null) =>
  value
    ? redactDownloadFailure(value)
        .replace(/[\r\n]+/g, ' ')
        .slice(0, 300)
    : undefined

/** Only allowlisted fields leave the local detail view. */
export function failureSnapshot(
  task: FailureTask,
  log: string,
  state: LogState,
  app?: FeedbackAppInfo
) {
  const site =
    /^https?:/i.test(task.url) && URL.canParse(task.url) ? new URL(task.url).hostname : undefined
  const error = redactDownloadFailure(task.error?.trim() || 'No error message recorded')
  const output = redactDownloadFailure(log.trim())
  const timeline = output
    .split('\n')
    .filter((line) => line.startsWith('[capture]'))
    .slice(-34)
    .map((line) => line.slice(0, 240))
  const result = timeline.findLast((line) => line.startsWith('[capture] op=result '))
  const captureCode = result?.match(/\bcode=([a-z-]{1,64})\b/)?.[1]
  const mapping = timeline.find((line) => line.startsWith('[capture] op=mapping '))
  const details = {
    captureCode,
    postId: mapping?.match(/\bpost=(\d+)\b/)?.[1],
    taskId: clean(task.id),
    site,
    stage: error.startsWith('page.goto:') ? 'browser navigation' : undefined,
    detectedFailure: captureCode ?? clean(failureCode(task)),
    kind: clean(task.taskKind),
    type: clean(task.sourceMediaKind ?? task.type),
    origin: clean(task.origin),
    status: clean(task.status),
    category: clean(task.errorCategory),
    reason: clean(task.statusReason),
    attempt: task.attempt,
    maxAttempts: task.maxAttempts,
    attemptId: clean(task.attemptId),
    parentId: clean(task.parentId),
    batchId: clean(task.batchId),
    mediaId: clean(task.mediaId ?? mapping?.match(/\bmedia=(\d+)\b/)?.[1] ?? mediaIdentifier(task)),
    created: formatTimestamp(task.createdAt),
    started: formatTimestamp(task.startedAt),
    finished: formatTimestamp(task.completedAt),
    appVersion: clean(app?.appVersion),
    os: clean(app?.osVersion),
    commit: clean(app?.diagnostics?.commit?.toString()),
    captureVersion: clean(app?.diagnostics?.captureVersion?.toString()),
    chromium: clean(app?.diagnostics?.chromiumVersion?.toString())
  }
  const previousAttempts = redactDownloadFailure(task.previousAttempts ?? '').slice(-1600)
  const data = {
    reportVersion: 2,
    details,
    error: error.length > 2000 ? `${error.slice(0, 2000)}…` : error,
    logState: state,
    timeline,
    previousAttempts,
    output: output.slice(-8000),
    truncated: output.length > 8000
  }
  const report = [
    'VidBeep download failure v2',
    data.error,
    '',
    ...Object.entries(details)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}: ${String(value)}`),
    data.truncated && timeline.length > 0 && `Capture timeline\n${timeline.join('\n')}`,
    previousAttempts && `Previous attempts\n${previousAttempts}`,
    `Log state: ${state}`,
    data.truncated ? 'Downloader output (last 8000 characters)' : 'Downloader output',
    data.output || (state === 'missing' ? 'No downloader output recorded' : 'Output unavailable')
  ]
    .filter(Boolean)
    .join('\n')
  return { data, report, fullOutput: output }
}

interface SavedFailure {
  item?: Partial<FailureTask> & { ytDlpLog?: string }
  failed: boolean
}

/** Keep a late history response from replacing the evidence of a different attempt. */
export function snapshotFromRead(
  task: FailureTask & { ytDlpLog?: string },
  saved: SavedFailure,
  preview: boolean,
  app?: FeedbackAppInfo
) {
  const { item } = saved
  const stale =
    item &&
    ((item.id !== undefined && item.id !== task.id) ||
      (item.status !== undefined && item.status !== 'error') ||
      (item.completedAt !== undefined &&
        task.completedAt !== undefined &&
        item.completedAt !== task.completedAt) ||
      (item.attemptId !== undefined &&
        task.attemptId !== undefined &&
        item.attemptId !== task.attemptId) ||
      (item.attempt !== undefined && task.attempt !== undefined && item.attempt !== task.attempt))
  const current = stale ? undefined : item
  const log = current?.ytDlpLog?.trim() ? current.ytDlpLog : (task.ytDlpLog ?? '')
  const state =
    saved.failed || stale
      ? 'read-failed'
      : log.trim()
        ? 'available'
        : preview || !item
          ? 'unavailable'
          : 'missing'
  return failureSnapshot(
    { ...task, ...current, error: current?.error || task.error },
    log,
    state,
    app
  )
}

export function downloadFailureReport(task: FailureTask, log: string) {
  return failureSnapshot(task, log, log.trim() ? 'available' : 'missing').report
}

export function groupFailures<T extends FailureTask>(tasks: readonly T[]) {
  return Object.values(
    Object.groupBy(
      tasks.filter((task) => task.status === 'error'),
      (task) => {
        const site = URL.canParse(task.url) ? new URL(task.url).hostname : ''
        const code = failureCode(task)
        const signature = code === 'unknown' ? clean(task.error)?.replace(/\d{5,}/g, '#') : ''
        return JSON.stringify([site, task.taskKind, code, signature])
      }
    )
  ).filter((group): group is T[] => Boolean(group?.length))
}

export function groupedFailureReport(snapshots: ReturnType<typeof failureSnapshot>[]) {
  const groups = groupFailures(
    snapshots.map((snapshot) => ({
      ...snapshot.data.details,
      id: snapshot.data.details.taskId ?? '',
      url: snapshot.data.details.site ? `https://${snapshot.data.details.site}` : '',
      taskKind: snapshot.data.details.kind,
      errorCategory: snapshot.data.details.category,
      error: snapshot.data.error,
      snapshot
    }))
  )
  const lines = [
    'VidBeep grouped failures v2',
    `Tasks: ${snapshots.length}`,
    `Groups: ${groups.length}`
  ]
  for (const group of groups) {
    const first = group[0]
    if (!first) {
      continue
    }
    lines.push(
      '',
      `${first.snapshot.data.details.site} / ${failureCode(first)} (${group.length})`,
      first.error.slice(0, 500)
    )
    for (const item of group) {
      lines.push(`${item.id} | attempt ${item.attempt ?? '?'} | ${item.snapshot.data.logState}`)
    }
    lines.push(first.snapshot.data.output.slice(-800))
  }
  const text = lines.join('\n')
  return text.length > 14_000
    ? `${text.slice(0, 13_900)}\n[Report truncated. Select fewer tasks for complete details.]`
    : text
}

/** Build a complete report from an explicit allowlist of task and runtime fields. */
export function buildFeedbackReport(options: FeedbackDiagnostics, now = new Date()): string {
  const { appInfo, task } = options
  const format = task?.selectedFormat
  const environment = {
    appVersion: appInfo?.appVersion || 'Unknown',
    osVersion: appInfo?.osVersion || 'Unknown',
    ...appInfo?.diagnostics,
    language: options.language,
    userAgent: options.userAgent
  }
  const taskDetails = task
    ? {
        id: task.id,
        title: task.title,
        type: task.type,
        status: task.status,
        createdAt: formatTimestamp(task.createdAt),
        startedAt: formatTimestamp(task.startedAt),
        completedAt: formatTimestamp(task.completedAt),
        origin: task.origin,
        taskKind: task.taskKind,
        attempt: task.attempt,
        maxAttempts: task.maxAttempts,
        internalStatus: task.internalStatus,
        statusReason: task.statusReason,
        errorCategory: task.errorCategory,
        resolvedFormatId: task.resolvedFormatId,
        selectedFormat: format
          ? {
              id: format.format_id ?? format.formatId,
              ext: format.ext,
              width: format.width,
              height: format.height,
              fps: format.fps,
              vcodec: format.vcodec,
              acodec: format.acodec,
              protocol: format.protocol,
              language: format.language
            }
          : undefined
      }
    : null

  return redactFeedbackText(
    [
      'VidBeep diagnostic report',
      `Generated at: ${now.toISOString()}`,
      `Stage: ${options.stage ?? (task ? 'download' : 'general')}`,
      task ? `Task ID: ${task.id}` : null,
      `Error (original):\n${options.error?.trim() || 'Not provided'}`,
      `Source URL:\n${options.sourceUrl?.trim() || 'Not provided'}`,
      `Current environment:\n${JSON.stringify(environment, null, 2)}`,
      taskDetails ? `Task:\n${JSON.stringify(taskDetails, null, 2)}` : null,
      `yt-dlp command:\n${options.ytDlpCommand?.trim() || 'Not recorded for this task'}`,
      `Full yt-dlp log:\n${options.ytDlpLog?.trim() || 'Not recorded for this task'}`
    ]
      .filter(Boolean)
      .join('\n\n')
  )
}

/** Keep mail links within native handler limits and retain the full report for copy or export. */
export function buildFeedbackMail(report: string): { href: string; needsAttachment: boolean } {
  const intro = 'What happened and steps to reproduce:\n\n'
  /** Encode line breaks and reserved characters for a mail handler. */
  const encodeBody = (body: string): string =>
    MAILTO_PREFIX + encodeURIComponent(body.replace(/\r?\n/g, '\r\n'))
  const fullHref = encodeBody(intro + report)
  if (fullHref.length <= MAX_MAILTO_LENGTH) {
    return { href: fullHref, needsAttachment: false }
  }

  const instructions = `${intro}Please paste the full diagnostic report below or attach ${FEEDBACK_REPORT_FILENAME} before sending.\n\nDiagnostic summary:\n`
  const suffix = '\n\n[Summary shortened. The complete report is available in VidBeep.]'
  const characters = Array.from(report)
  let length = Math.min(characters.length, 1200)
  let href = encodeBody(instructions + characters.slice(0, length).join('') + suffix)
  while (href.length > MAX_MAILTO_LENGTH) {
    length = Math.floor(length * 0.8)
    href = encodeBody(instructions + characters.slice(0, length).join('') + suffix)
  }
  return { href, needsAttachment: true }
}
