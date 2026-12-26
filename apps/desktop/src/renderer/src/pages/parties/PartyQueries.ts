import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react'
import type { FailureCode, Page, Status } from '../../../../shared/Parties.model'
import { PartyFailure } from '../../../../shared/Parties.model'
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

export const usePartyStatus = () => {
  const [status, setStatus] = useState<Status>()
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState<FailureCode>()
  const latest = useRef(0)
  const acceptRevision = useCallback((next: number) => {
    if (next <= latest.current) {
      return
    }
    latest.current = next
    setRevision(next)
  }, [])
  const acceptStatus = useCallback(
    (next: Status) => {
      if (next.revision < latest.current) {
        return
      }
      acceptRevision(next.revision)
      setStatus(next)
      setError(undefined)
    },
    [acceptRevision]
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
            .then((api) => api['Parties.Status']({}))
            .then(
              (next) => {
                if (active) {
                  acceptStatus(next)
                }
              },
              (reason: unknown) => {
                if (active) {
                  setError(failureCode(reason))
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
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [acceptStatus])

  return { status, revision, error, acceptRevision, acceptStatus }
}

interface Result<A> {
  requestId?: string
  scope: string
  data?: A
  error?: FailureCode
  loading: boolean
}

export function usePartyQuery<A>(
  scope: string,
  revision: number,
  load: (active: () => boolean) => Promise<A>,
  enabled = true
) {
  const loader = useRef(load)
  loader.current = load
  const [result, setResult] = useState<Result<A>>({ scope, loading: true })
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((value) => value + 1), [])
  const requestId = JSON.stringify([scope, revision, attempt])
  useEffect(() => {
    if (!enabled) {
      return
    }
    let active = true
    setResult((previous) => ({
      requestId,
      scope,
      data: previous.scope === scope ? previous.data : undefined,
      loading: true
    }))
    void loader
      .current(() => active)
      .then(
        (data) => {
          if (active) {
            setResult((prior) =>
              prior.requestId === requestId ? { scope, requestId, data, loading: false } : prior
            )
          }
        },
        (reason: unknown) => {
          if (active) {
            const error = failureCode(reason)
            setResult((prior) => ({
              requestId,
              scope,
              data: prior.scope === scope && isTransient(error) ? prior.data : undefined,
              loading: false,
              error
            }))
          }
        }
      )
    return () => {
      active = false
    }
  }, [scope, requestId, enabled])
  return {
    // The effect above starts the read after this render. Until then the older data must not look
    // current, or its controls would work for a moment and send an outdated version.
    ...(enabled && result.scope === scope
      ? { ...result, loading: result.loading || result.requestId !== requestId }
      : { requestId: undefined, loading: enabled, data: undefined, error: undefined }),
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

/** Reload the loaded depth after a revision. Never stitch together pages from different revisions. */
export function usePartyPages<A>(
  scope: string,
  revision: number,
  load: (cursor?: string) => Promise<Page<A>>,
  enabled = true
) {
  // Only a finished read counts as loaded, so a failed "Load more" asks for the same page again.
  const depth = useRef({ scope, pages: 1, loaded: 1 })
  const append = useRef<Page<A> | undefined>(undefined)
  const result = usePartyQuery(
    scope,
    revision,
    async (active) => {
      if (depth.current.scope !== scope) {
        depth.current = { scope, pages: 1, loaded: 1 }
        append.current = undefined
      }
      const prefix = append.current
      const count = depth.current.pages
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
        const page = await read(prefix?.revision === revision ? prefix : undefined).catch(
          (reason: unknown) => {
            if (failureCode(reason) !== 'staleCursor' || !active()) {
              throw reason
            }
            return read()
          }
        )
        if (active()) {
          depth.current.loaded = count
        }
        return page
      } catch (reason) {
        if (active()) {
          depth.current.pages = depth.current.loaded
        }
        throw reason
      }
    },
    enabled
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
