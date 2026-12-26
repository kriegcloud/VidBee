import type { MappingJob } from '@vidbee/downloader-core/MappingJob.model'
import { useSyncExternalStore } from 'react'
import { ipcServices } from '../lib/ipc'

const ACTIVE_POLL_MS = 1500
/** Agents and subscriptions queue jobs too, so an empty list is still read now and then. */
const IDLE_POLL_MS = 5000
const EMPTY: readonly MappingJob[] = []

let snapshot: readonly MappingJob[] = EMPTY
let timer: ReturnType<typeof setTimeout> | undefined
let inFlight = false
let again = false
const listeners = new Set<() => void>()

const sameJobs = (left: readonly MappingJob[], right: readonly MappingJob[]): boolean =>
  left.length === right.length &&
  left.every((job, index) => {
    const other = right[index]
    return job.id === other?.id && job.state === other.state && job.category === other.category
  })

/** Plan the next read. A hidden window waits until it is shown again. */
const schedule = (): void => {
  clearTimeout(timer)
  if (listeners.size > 0 && !document.hidden) {
    timer = setTimeout(
      () => void refreshMappingJobs(),
      snapshot.length > 0 ? ACTIVE_POLL_MS : IDLE_POLL_MS
    )
  }
}

/** Reads the main-process job list now; callers use it right after queueing or cancelling. */
export const refreshMappingJobs = async (): Promise<void> => {
  if (inFlight) {
    // A read already under way may predate the caller's change; read once more after it.
    again = true
    return
  }
  inFlight = true
  try {
    const next: unknown = await ipcServices.download.listMappingJobs()
    // A reply that is not a list is treated like a failed poll: the views keep iterating
    // the last known list instead of a value they cannot render.
    if (Array.isArray(next) && !sameJobs(snapshot, next)) {
      snapshot = next.length === 0 ? EMPTY : next
      for (const listener of listeners) {
        listener()
      }
    }
  } catch {
    // A failed poll keeps the last known list; the next tick retries.
  } finally {
    inFlight = false
    if (again) {
      again = false
      void refreshMappingJobs()
    } else {
      schedule()
    }
  }
}

const onVisibilityChange = (): void => {
  if (document.hidden) {
    clearTimeout(timer)
  } else {
    void refreshMappingJobs()
  }
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', onVisibilityChange)
    void refreshMappingJobs()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      clearTimeout(timer)
    }
  }
}

/** Queued and running profile-mapping jobs, shared by every open view through one poller. */
export const useMappingJobs = (): readonly MappingJob[] =>
  useSyncExternalStore(subscribe, () => snapshot)

/** Stops one queued or running job, then refreshes the shared list. */
export const cancelMappingJob = async (id: string): Promise<void> => {
  await ipcServices.download.cancelMappingJob(id)
  await refreshMappingJobs()
}
