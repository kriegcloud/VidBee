import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react'
import type { FailureCode, Page, Status } from '../../../../shared/Parties.model'
import { PartyFailure, Status as StatusSchema } from '../../../../shared/Parties.model'
import type { Dashboard } from '../../../../shared/PartyCuration.model'
import { sameLibraryVersion } from '../../../../shared/PartyCurationRules.model'
import { partyClient } from '../../runtime/PartyClient.entry'

export const failureCode = (error: unknown): FailureCode => {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return 'unavailable'
  }
  switch (error.code) {
    case 'invalid':
    case 'claimed':
    case 'stalePreview':
    case 'staleCursor':
    case 'conflict':
    case 'changed':
    case 'missing':
    case 'pending':
    case 'partial':
    case 'cleanup':
    case 'newer':
    case 'recovery':
    case 'oversize':
    case 'cancelled':
    case 'folder':
    case 'collecting':
    case 'queueFull':
    case 'backup':
    case 'kept':
    case 'unsaved':
    case 'space':
    case 'unwritten':
    case 'nameInUse':
      return error.code
    default:
      return 'unavailable'
  }
}

/**
 * After these failures the same read can succeed a moment later, so the rows already on screen stay:
 * - `unavailable`: the bridge or the database did not answer.
 * - `staleCursor`: background verification raised the revision between two pages.
 * - `cancelled`: maintenance or a newer read stopped this one.
 * - `space`: the drive of the library is full.
 * Every other code says that the record is gone, was rejected or that the library must not be shown.
 */
const isTransient = (code: FailureCode) =>
  code === 'unavailable' || code === 'staleCursor' || code === 'cancelled' || code === 'space'

/** The code `changed` reports a changed file and a changed library alike. The versions tell them apart. */
export const libraryChanged = async (checked: Dashboard): Promise<boolean> => {
  try {
    const client = await partyClient()
    const current = await client['Parties.Curate']({ action: 'resume', partyId: checked.partyId })
    return !sameLibraryVersion({ checked, current })
  } catch (reason) {
    return failureCode(reason) === 'changed'
  }
}

export const fileName = (path: string): string => path.split(/[/\\]/).pop() || path

/** While a scan runs, each hashed file raises the revision. Reload for it only this often. */
const scanReloadMs = 2000

const sameStatus = S.toEquivalence(StatusSchema)

export const usePartyStatus = (partyId?: string) => {
  const [status, setStatus] = useState<Status>()
  // Below zero the revision is unknown and queries wait, or each one would run twice.
  const [revision, setRevision] = useState(-1)
  const [error, setError] = useState<FailureCode>()
  // The newest revision known, and the one that the queries were given.
  const latest = useRef(-1)
  const shown = useRef({ revision: -1, at: Number.NEGATIVE_INFINITY })
  const reload = useRef<number | undefined>(undefined)
  const showLatest = useCallback(() => {
    window.clearTimeout(reload.current)
    reload.current = undefined
    shown.current = { revision: latest.current, at: performance.now() }
    setRevision(latest.current)
  }, [])
  const acceptRevision = useCallback(
    (next: number) => {
      latest.current = Math.max(latest.current, next)
      if (next > shown.current.revision) {
        showLatest()
      }
    },
    [showLatest]
  )
  const acceptStatus = useCallback(
    (next: Status, polled = false) => {
      if (next.revision < latest.current) {
        return
      }
      const wait = shown.current.at + scanReloadMs - performance.now()
      if (polled && next.scanning && next.revision > shown.current.revision && wait > 0) {
        latest.current = next.revision
        reload.current ??= window.setTimeout(showLatest, wait)
      } else {
        acceptRevision(next.revision)
      }
      // Most polls bring the same answer. Keeping the old object then draws nothing again.
      setStatus((old) => (old && sameStatus(old, next) ? old : next))
      setError(undefined)
    },
    [acceptRevision, showLatest]
  )

  useEffect(() => {
    let active = true
    let timer: number | undefined
    let pending = false
    let lastStart = Number.NEGATIVE_INFINITY
    const schedule = () => {
      window.clearTimeout(timer)
      if (!active || pending || document.visibilityState === 'hidden') {
        return
      }
      timer = window.setTimeout(
        () => {
          pending = true
          lastStart = performance.now()
          void partyClient()
            .then((api) => api['Parties.Status'](partyId ? { partyId } : {}))
            .then(
              (next) => {
                if (active) {
                  acceptStatus(next, true)
                }
              },
              (reason: unknown) => {
                if (active) {
                  setError(failureCode(reason))
                  acceptRevision(0)
                }
              }
            )
            .finally(() => {
              pending = false
              schedule()
            })
        },
        Math.max(0, 600 - (performance.now() - lastStart))
      )
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      active = false
      window.clearTimeout(timer)
      window.clearTimeout(reload.current)
      reload.current = undefined
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [acceptRevision, acceptStatus, partyId])

  return { status, revision, error, acceptRevision, acceptStatus }
}

interface Result<A> {
  requestId?: string
  scope: string
  data?: A
  error?: FailureCode
  loading: boolean
  /** The data comes from an earlier visit. Show it, but take no action on it. */
  stale?: boolean
}

/** Answers that outlive their screen, so that going back shows them while they load again. */
export type PartyAnswers<A> = MutableHashMap.MutableHashMap<string, A>

const answerLimit = 8
/** A gallery read further than this keeps only these pages, or eight long ones would hold much memory. */
const keptPages = 10

/** Keep the newest answers only. The map holds its keys in the order in which they were added. */
const keepAnswer = <A>(kept: PartyAnswers<A>, scope: string, data: A) => {
  MutableHashMap.remove(kept, scope)
  MutableHashMap.set(kept, scope, data)
  for (const oldest of MutableHashMap.keys(kept)) {
    if (MutableHashMap.size(kept) <= answerLimit) {
      break
    }
    MutableHashMap.remove(kept, oldest)
  }
}

const readKept = <A>(kept: PartyAnswers<A> | undefined, scope: string): A | undefined =>
  kept && Option.getOrUndefined(MutableHashMap.get(kept, scope))

export function usePartyQuery<A>(
  scope: string,
  revision: number | string,
  load: (active: () => boolean) => Promise<A>,
  enabled = true,
  kept?: PartyAnswers<A>
) {
  const loader = useRef(load)
  loader.current = load
  const keeper = useRef(kept)
  keeper.current = kept
  const [result, setResult] = useState<Result<A>>(() => {
    const data = readKept(kept, scope)
    return { scope, data, loading: true, stale: data !== undefined }
  })
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((value) => value + 1), [])
  const requestId = JSON.stringify([scope, revision, attempt])
  const known = typeof revision === 'string' || revision >= 0
  useEffect(() => {
    if (!(enabled && known)) {
      return
    }
    let active = true
    setResult((previous) => ({
      requestId,
      scope,
      data: previous.scope === scope ? previous.data : undefined,
      stale: previous.scope === scope && previous.stale,
      loading: true
    }))
    void loader
      .current(() => active)
      .then(
        (data) => {
          if (active) {
            if (keeper.current) {
              keepAnswer(keeper.current, scope, data)
            }
            setResult((prior) =>
              prior.requestId === requestId ? { scope, requestId, data, loading: false } : prior
            )
          }
        },
        (reason: unknown) => {
          if (active) {
            const error = failureCode(reason)
            if (keeper.current && !isTransient(error)) {
              MutableHashMap.remove(keeper.current, scope)
            }
            setResult((prior) => ({
              requestId,
              scope,
              data: prior.scope === scope && isTransient(error) ? prior.data : undefined,
              stale: prior.scope === scope && prior.stale,
              loading: false,
              error
            }))
          }
        }
      )
    return () => {
      active = false
    }
  }, [scope, requestId, enabled, known])
  return {
    // The effect above starts the read after this render. Until then the older data must not look
    // current, or its controls would work for a moment and send an outdated version.
    ...(enabled && result.scope === scope
      ? { ...result, loading: result.loading || result.requestId !== requestId }
      : {
          requestId: undefined,
          loading: enabled,
          data: undefined,
          error: undefined,
          stale: false
        }),
    retry
  }
}

/** Whether the window is on screen. `onReturn` runs each time someone comes back to it. */
export function usePageVisible(onReturn: () => void): boolean {
  const [visible, setVisible] = useState(document.visibilityState !== 'hidden')
  useEffect(() => {
    const change = () => {
      const next = document.visibilityState !== 'hidden'
      setVisible(next)
      if (next) {
        onReturn()
      }
    }
    document.addEventListener('visibilitychange', change)
    return () => document.removeEventListener('visibilitychange', change)
  }, [onReturn])
  return visible
}

const pollLimit = 30_000

/**
 * Read again while work is running. A failed read schedules the next one too, each time after a
 * longer wait. Leave `running` undefined when a failure left no data that could answer it.
 */
export function usePartyPoll(
  query: { requestId?: string; loading: boolean; error?: FailureCode; retry: () => void },
  running: boolean | undefined,
  interval: number
) {
  const { requestId, loading, error, retry } = query
  const counted = useRef<string | undefined>(undefined)
  const failures = useRef(0)
  const wasRunning = useRef(false)
  useEffect(() => {
    if (loading) {
      return
    }
    // One request ID stands for one read, so two equal failures in a row still count twice.
    if (counted.current !== requestId) {
      counted.current = requestId
      failures.current = error ? failures.current + 1 : 0
    }
    wasRunning.current = running ?? wasRunning.current
    if (!wasRunning.current) {
      return
    }
    const timer = window.setTimeout(retry, Math.min(interval * 2 ** failures.current, pollLimit))
    return () => window.clearTimeout(timer)
  }, [loading, requestId, error, running, interval, retry])
}

/**
 * Wait for a pause in typing. An emptied field applies at once, and so does Enter when the field
 * uses `onKeyDown`.
 */
export function usePartySearchField(typed: string, delay = 250) {
  const [settled, setSettled] = useState(typed)
  useEffect(() => {
    if (typed === '') {
      setSettled('')
      return
    }
    const timer = window.setTimeout(() => setSettled(typed), delay)
    return () => window.clearTimeout(timer)
  }, [typed, delay])
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter can also accept a word of an input method, which is not finished typing yet.
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      setSettled(typed)
    }
  }
  return { search: typed === '' ? '' : settled, onKeyDown }
}

/** The settled search of a field that needs no answer to Enter. */
export const usePartySearch = (typed: string, delay?: number): string =>
  usePartySearchField(typed, delay).search

/**
 * Keep the previous rows of a group on screen while another search, filter or page loads, or when
 * that read fails for a moment. The rows do not answer the new question, so a caller must not let
 * the user act on them while `held` is set. An empty list has nothing to keep, and its message
 * would describe the new search, so only a report with other content asks for `keepEmpty`.
 */
export function usePartyRetained<
  Q extends { data?: { rows: readonly unknown[] }; error?: FailureCode; loading: boolean }
>(query: Q, group: string, keepEmpty = false) {
  const last = useRef<{ group: string; data: Q['data'] } | undefined>(undefined)
  useEffect(() => {
    if (query.data !== undefined) {
      last.current = { group, data: query.data }
    }
  }, [group, query.data])
  const waiting = query.loading || (query.error !== undefined && isTransient(query.error))
  const held =
    query.data === undefined &&
    waiting &&
    last.current?.group === group &&
    (keepEmpty || !!last.current.data?.rows.length)
  const data: Q['data'] = held ? last.current?.data : query.data
  return { ...query, data, held }
}

/** The rows of the first `pages` pages. */
export type LoadedPages<A> = Page<A> & { pages: number }

/** Reload the loaded depth after a revision. Never stitch together pages from different revisions. */
export function usePartyPages<A>(
  scope: string,
  revision: number,
  load: (cursor?: string) => Promise<Page<A>>,
  enabled = true,
  kept?: PartyAnswers<LoadedPages<A>>
) {
  // Only a finished read counts as loaded, so a failed "Load more" asks for the same page again.
  const [before] = useState(() => readKept(kept, scope)?.pages ?? 1)
  const depth = useRef({ scope, pages: before, loaded: before })
  const append = useRef<Page<A> | undefined>(undefined)
  const returning = useRef(before > 1)
  const result = usePartyQuery(
    scope,
    revision,
    async (active) => {
      if (depth.current.scope !== scope) {
        depth.current = { scope, pages: 1, loaded: 1 }
        append.current = undefined
      }
      const prefix = append.current
      let count = depth.current.pages
      append.current = undefined
      const read = async (initial?: Page<A>): Promise<Page<A>> => {
        let current = initial ?? (await load())
        if (current.revision < revision) {
          throw PartyFailure.make({ code: 'staleCursor' })
        }
        const rows = [...current.rows]
        const baseline = current.revision
        for (let page = initial ? count - 1 : 1; page < count && current.next !== null; page += 1) {
          if (!active()) {
            throw PartyFailure.make({ code: 'cancelled' })
          }
          current = await load(current.next)
          if (current.revision !== baseline) {
            throw PartyFailure.make({ code: 'staleCursor' })
          }
          rows.push(...current.rows)
        }
        return { ...current, rows }
      }
      try {
        // A scan can bring rows newer than `revision`. Their cursor is still good, or refused.
        const usable = prefix && prefix.revision >= revision
        const page = await read(usable ? prefix : undefined).catch((reason: unknown) => {
          if (failureCode(reason) !== 'staleCursor' || !active()) {
            throw reason
          }
          // The rows of the last visit take no clicks until this read ends. A scan can refuse every
          // second page, so ask for the first one only, which it cannot refuse.
          if (returning.current) {
            count = 1
            depth.current = { scope, pages: 1, loaded: 1 }
          }
          return read()
        })
        if (active()) {
          depth.current.loaded = count
          returning.current = false
        }
        return { ...page, pages: count }
      } catch (reason) {
        if (active()) {
          depth.current.pages = depth.current.loaded
        }
        throw reason
      }
    },
    enabled,
    depth.current.pages > keptPages ? undefined : kept
  )
  const more = () => {
    if (result.loading || !result.data?.next || append.current) {
      return
    }
    append.current = result.data
    depth.current.pages += 1
    result.retry()
  }
  return { ...result, more }
}
