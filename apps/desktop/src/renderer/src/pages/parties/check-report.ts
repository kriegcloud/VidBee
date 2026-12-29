import * as HashSet from 'effect/HashSet'
import type { CheckAttempt, MapQueueState } from '../../../../shared/PartyMapQueue.model'
import { parsePartyProfile } from '../../../../shared/PartySourceUrls.model'

// Reports cross a privacy boundary. Render only recognized vocabulary and local aliases.
// A provider's free text, an account address and an opaque step key can all contain secrets.
const vocabulary =
  /^(?:spotlight|tweets|with_replies|following|followers|reposts|all|staleCursor|recovery|storageError|instagram|facebook|threads|x|vk|youtube|tiktok|snapchat|linkedin|vsco|pinterest|redgifs|onlyfans|fansly|posts|stories|highlights|tagged|reels|videos|photos|opened|purchased|gallery|messages|media|pins|shorts|streams|likes|profile|chat|feed|timeline|wall|albums|clips|saved|map|mapping|download|downloading|discovery|listing|inspect|account|accounts|queue|rateLimited|authRequired|unsupported|invalid|chatMissing|downloadFailed|previousFailure|failed|succeeded|discarded|incomplete|rate-limited|auth-required|not-found|network|binary-missing|unavailable|error|partial|cancelled|unscanned|idle|ready|empty|complete|ok|success|unknown|pending|none)$/i
const term = (value: string | null) => (value && vocabulary.test(value) ? value : 'unknown')
const reference = (id: string, fallback: number) =>
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ? id : String(fallback)

const safeHandle = (account: string) => {
  const match = /^@?([\p{L}\p{N}_.-]{1,64})$/u.exec(account)
  return match ? `@${match[1]}` : null
}

export type ReportAttempt =
  | CheckAttempt
  | (MapQueueState['errors'][number] & {
      incidentId: string
      attemptId: string
      partyId: string | null
      accountId: null
      stage: 'unknown' | 'download'
      saved: null
      outcome: 'failed'
      at: null
    })

// A restored checkpoint can outlive the log. Never invent a timestamp or a cause.
export function currentReport(
  queue: MapQueueState,
  history: readonly CheckAttempt[]
): readonly ReportAttempt[] {
  const steps = HashSet.fromIterable(
    queue.errors.flatMap((error) => (error.stepId ? [error.stepId] : []))
  )
  const incidents = HashSet.fromIterable(
    history
      .filter((item) => item.partyId === queue.partyId && HashSet.has(steps, item.stepId))
      .map((item) => item.incidentId)
  )
  const retained = history
    .filter((item) => item.partyId === queue.partyId && HashSet.has(incidents, item.incidentId))
    .sort((a, b) => a.at - b.at)
  const recorded = HashSet.fromIterable(retained.map((item) => item.stepId))
  const missing = queue.errors.filter(
    (error) => !(error.stepId && HashSet.has(recorded, error.stepId))
  )
  return [
    ...retained,
    ...missing.map(
      (error): ReportAttempt => ({
        ...error,
        incidentId: error.stepId ?? '',
        attemptId: '',
        partyId: queue.partyId,
        accountId: null,
        stage: error.downloadOnly ? 'download' : 'unknown',
        saved: null,
        outcome: 'failed',
        at: null
      })
    )
  ]
}

export function checkReport(attempts: readonly ReportAttempt[], version: string, names: boolean) {
  const accounts: string[] = []
  const incidents: string[] = []
  const lines = [
    `VidBeep ${/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version) ? version : 'unknown'}`,
    'Profile check · retained attempts (oldest first)',
    'Private or unrecognized fields are omitted. Earlier attempts may have expired.'
  ]
  for (const [index, item] of attempts.entries()) {
    const { label, incidentId } = item
    const profile = label && !label.site ? parsePartyProfile(label.account) : null
    const identity = JSON.stringify([
      item.partyId,
      label?.site ?? profile?.site,
      (profile?.account ?? label?.account)?.replace(/^@/, '').toLowerCase()
    ])
    if (!accounts.includes(identity)) {
      accounts.push(identity)
    }
    if (!incidents.includes(incidentId)) {
      incidents.push(incidentId)
    }
    const alias = `Account ${accounts.indexOf(identity) + 1}`
    const handle = names && label && safeHandle(profile?.account ?? label.account)
    const date = item.at === null ? null : new Date(item.at)
    lines.push(
      '',
      item.at === null
        ? `Checkpoint · Step ${reference(incidentId, index + 1)} · Attempt and time unknown`
        : `Incident ${reference(incidentId, incidents.indexOf(incidentId) + 1)} · Attempt ${reference(item.attemptId, index + 1)} · ${date && Number.isFinite(date.getTime()) ? date.toISOString() : 'unknown'}`,
      `${handle || alias} · ${term(label?.site ?? profile?.site ?? null)} · ${term(label?.category ?? null)}`,
      `${term(item.stage)} · ${term(item.outcome)} · code=${term(item.code)} · state=${term(item.state)}`,
      `Saved work: ${term(item.saved)}`,
      `Diagnostic: ${diagnostic(item)}`,
      ...('sequence' in item && item.sequence ? [`Incident attempt: ${item.sequence}`] : []),
      ...('omitted' in item && item.omitted ? ['Raw detail omitted for privacy.'] : [])
    )
  }
  return lines.join('\n')
}

function diagnostic(item: ReportAttempt) {
  if (item.outcome === 'succeeded') {
    return 'Step completed.'
  }
  if (item.outcome === 'discarded') {
    return 'Recovery discarded.'
  }
  // Keep this allowlist independent of the producer. Imported files are untrusted.
  if (
    item.message &&
    [
      'The site limited requests.',
      'The site asked for a sign-in.',
      'The site did not find the page.',
      'The drive has no free space.',
      'A file or folder could not be written.',
      'The connection to the site failed.',
      'A file or folder is missing.',
      'The site returned no media.'
    ].includes(item.message)
  ) {
    return item.message
  }
  switch (item.code) {
    case 'previousFailure':
      return 'Earlier check did not retain a reason.'
    case 'downloadFailed':
      return 'Mapping finished but the download did not start.'
    case 'unsupported':
      return 'Unsupported profile.'
    case 'rateLimited':
      return 'Site limited requests.'
    case 'authRequired':
      return 'Sign-in required.'
    default:
      break
  }
  switch (item.state) {
    case 'network':
      return 'Could not reach the site.'
    case 'auth-required':
      return 'Sign-in required.'
    case 'rate-limited':
      return 'Site limited requests.'
    case 'binary-missing':
      return 'Required tool missing.'
    case 'not-found':
      return 'Account or category not found.'
    case 'partial':
      return 'Check stopped before completion.'
    default:
      return item.message ? 'Unrecognized detail omitted.' : 'No further detail recorded.'
  }
}
