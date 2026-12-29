import * as MutableHashSet from 'effect/MutableHashSet'
import { useAtomValue } from 'jotai'
import { useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type {
  MapQueueChange,
  MapQueueState,
  MapQueueStatus
} from '../../../shared/PartyMapQueue.model'
import { refreshMappingJobs } from '../hooks/use-mapping-jobs'
import i18n from '../i18n'
import { failureCode } from '../pages/parties/PartyQueries'
import { partyClient } from '../runtime/PartyClient.entry'
import {
  changeStartNotices,
  knownStartNotices,
  startFailureGroupsAtom
} from '../store/download-notices'
import { withDownloads } from './StartFailures.model'

/**
 * The window's view of the mapping queue in the main process. Agents use the same queue, so a run
 * can start, change or end without this window.
 */

const ACTIVE_POLL_MS = 1000
const IDLE_POLL_MS = 5000
/** Where the window kept the queue and the download choice before the main process owned them. */
const SAVED_BATCH_KEY = 'vidbee.profileMapBatch.v1'
const SAVED_CHOICE_KEY = 'vidbee.mapAutoDownload'

const listeners = MutableHashSet.empty<() => void>()
let status: MapQueueStatus | undefined
let changes = 0
let timer: ReturnType<typeof setTimeout> | undefined
let polling = false
let handOver: Promise<void> | undefined

export const profileMapBusy = (state: MapQueueState | null | undefined): boolean =>
  state?.phase === 'paused' ||
  state?.phase === 'loading' ||
  state?.phase === 'mapping' ||
  state?.phase === 'downloading'

/** Name the owner of a run the way the pages name theirs. An unreadable run has no owner. */
export const profileMapScope = (state: MapQueueState): string =>
  state.partyId === null ? (state.url ?? '') : `party:${state.partyId}`

const publish = (next: MapQueueStatus): void => {
  if (JSON.stringify(next) === JSON.stringify(status)) {
    return
  }
  status = next
  for (const listener of listeners) {
    listener()
  }
}

const savedByWindow = (key: string): string | null => {
  try {
    return globalThis.localStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

/**
 * Offer the main process what this window saved before. It takes the choice when nobody has chosen there, and the run
 * when it has none. What it leaves is out of date, so nothing stays here after an answer.
 */
const giveSavedQueue = async (): Promise<void> => {
  const batch = savedByWindow(SAVED_BATCH_KEY)
  const choice = savedByWindow(SAVED_CHOICE_KEY)
  if (batch === null && choice === null) {
    return
  }
  const client = await partyClient()
  await client['Parties.ControlMapQueue']({
    action: 'import',
    ...(batch === null ? {} : { batch }),
    ...(choice === null ? {} : { autoDownload: choice !== 'off' })
  })
  globalThis.localStorage.removeItem(SAVED_BATCH_KEY)
  globalThis.localStorage.removeItem(SAVED_CHOICE_KEY)
}

const ready = (): Promise<void> => {
  // After a failure the saved queue stays here and is offered again with the next request.
  handOver ??= giveSavedQueue().catch(() => {
    handOver = undefined
  })
  return handOver
}

const refresh = async (): Promise<void> => {
  await ready()
  const asked = changes
  const client = await partyClient()
  const { downloads = [], ...next } = await client['Parties.MapQueue']({
    after: knownStartNotices().seen
  })
  if (downloads.length > 0) {
    changeStartNotices((notices) => withDownloads({ downloads, notices }))
  }
  // A change sent in the meantime answers with a newer status.
  if (asked === changes) {
    publish(next)
  }
}

/** A run that goes on is followed to its end, also when no page shows it. */
const underWay = (): boolean => profileMapBusy(status?.queue) && status?.queue?.phase !== 'paused'

const poll = async (): Promise<void> => {
  clearTimeout(timer)
  if (polling) {
    return
  }
  polling = true
  try {
    await refresh()
  } catch {
    // A failed poll keeps the last known status; the next one retries.
  } finally {
    polling = false
    if (underWay()) {
      timer = setTimeout(() => void poll(), ACTIVE_POLL_MS)
    } else if (MutableHashSet.size(listeners) > 0 && !document.hidden) {
      timer = setTimeout(() => void poll(), IDLE_POLL_MS)
    }
  }
}

/** Only the idle poll rests while the window is hidden; a run under way is followed to its end. */
const onVisibilityChange = (): void => {
  if (!document.hidden) {
    void poll()
  } else if (!underWay()) {
    clearTimeout(timer)
  }
}

const control = async (input: MapQueueChange): Promise<void> => {
  changes += 1
  const sent = changes
  try {
    await ready()
    const client = await partyClient()
    const { autoDownload, queue, history, accepted } =
      await client['Parties.ControlMapQueue'](input)
    if (sent === changes) {
      publish({ autoDownload, queue, history })
      if (accepted === false) {
        toast.error(i18n.t('parties.error_conflict'))
      }
    }
  } catch (error) {
    const code = failureCode(error)
    // The queue works without the party library, so this failure is about the queue itself.
    toast.error(
      i18n.t(code === 'unavailable' ? 'profileMapBatch.unavailable' : `parties.error_${code}`)
    )
  }
  await poll()
}

const subscribe = (listener: () => void): (() => void) => {
  MutableHashSet.add(listeners, listener)
  if (MutableHashSet.size(listeners) === 1) {
    document.addEventListener('visibilitychange', onVisibilityChange)
    void poll()
  }
  return () => {
    MutableHashSet.remove(listeners, listener)
    if (MutableHashSet.size(listeners) > 0) {
      return
    }
    document.removeEventListener('visibilitychange', onVisibilityChange)
    if (!underWay()) {
      clearTimeout(timer)
    }
  }
}

/** The shared run, whoever started it. */
export const useProfileMapQueue = (): MapQueueState | null =>
  useSyncExternalStore(subscribe, () => status?.queue ?? null)

/** An agent may start on any page what did not start before, so an open notice follows the queue without Home. */
export const useStartNoticeUpdates = (): void => {
  const isOpen = useAtomValue(startFailureGroupsAtom).length > 0
  useEffect(() => (isOpen ? subscribe(() => undefined) : undefined), [isOpen])
}

/**
 * Each change names the run on screen. An agent may have started another one since the last poll; the change is then
 * refused, and its answer shows the current run.
 */
export const profileMapQueue = {
  pause: (runId: string) => control({ action: 'pause', runId }),
  resume: (runId: string) => control({ action: 'resume', runId }),
  retry: (runId: string, stepIds?: readonly string[]) =>
    control({ action: 'retry', runId, ...(stepIds ? { stepIds } : {}) }),
  cancel: (runId: string) => control({ action: 'cancel', runId })
}

// Bind consent to the recovery being replaced, including the absence of a failed run.
const startCheck = async (
  input: Extract<MapQueueChange, { action: 'start' }>,
  reviewed?: string | null
) => {
  await control({ ...input, replaceRunId: reviewed ?? null })
}

export const mapAllPartyAccounts = (partyId: string, reviewed?: string | null): Promise<void> =>
  startCheck({ action: 'start', partyId }, reviewed)

/** Check every category of one linked account again. */
export const mapPartyAccount = (
  partyId: string,
  accountId: string,
  reviewed?: string | null
): Promise<void> => startCheck({ action: 'start', partyId, accountId }, reviewed)

export const mapAllProfileSources = async (
  url: string,
  destination?: string,
  reviewed?: string | null
): Promise<void> => {
  await startCheck({ action: 'start', url, ...(destination ? { destination } : {}) }, reviewed)
  void refreshMappingJobs()
}

/** The choice as last seen by this window. */
export const knownMapAutoDownload = (): boolean =>
  status?.autoDownload ?? savedByWindow(SAVED_CHOICE_KEY) !== 'off'

/** On unless a person or an agent turned it off. */
export const useMapAutoDownload = (): boolean =>
  useSyncExternalStore(subscribe, knownMapAutoDownload)

/** Ask for the choice now, because an agent may have changed it since the last poll. An unknown choice downloads nothing. */
export const readMapAutoDownload = async (): Promise<boolean> => {
  await refresh().catch(() => undefined)
  return status !== undefined && knownMapAutoDownload()
}

export const setMapAutoDownload = (enabled: boolean): Promise<void> => {
  if (status !== undefined) {
    publish({ ...status, autoDownload: enabled })
  }
  return control({ action: 'autoDownload', enabled })
}

const emptyHistory = [] as const

export const useCheckHistory = () =>
  useSyncExternalStore(subscribe, () => status?.history ?? emptyHistory)

export const useHasProfileCheck = (partyId: string, accountId: string): boolean =>
  useCheckHistory().some(
    (attempt) => attempt.partyId === partyId && attempt.accountId === accountId
  )
