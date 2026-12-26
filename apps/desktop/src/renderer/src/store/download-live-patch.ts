import { atom } from 'jotai'
import type { DownloadItem, DownloadProgress } from '../../../shared/types'
import {
  type DownloadLiveProgress,
  type DownloadLivePatch as LedgerLivePatch,
  registerDownloadSplit
} from './DownloadLedger.model'
import { ledgerIfBridged, liveRevisionAtom, onLedgerBind } from './download-ledger-bridge'

const localLiveAtom = atom<Map<string, DownloadLivePatch>>(new Map())
let liveCache: Map<string, DownloadLivePatch> | undefined
let liveGeneration = -1
onLedgerBind(() => {
  liveCache = undefined
  liveGeneration = -1
})

// The ledger replaces a patch when it changes, so an unchanged patch keeps its projection and its row.
const projectedPatches = new WeakMap<LedgerLivePatch, DownloadLivePatch>()

const projectLivePatch = (value: LedgerLivePatch): DownloadLivePatch => {
  const known = projectedPatches.get(value)
  if (known) {
    return known
  }
  const next: DownloadLivePatch = {}
  if (value.progress !== undefined) {
    next.progress = value.progress as DownloadProgress
  }
  if (value.speed !== undefined) {
    next.speed = value.speed as string
  }
  if (value.ytDlpLog !== undefined) {
    next.ytDlpLog = value.ytDlpLog as string
  }
  projectedPatches.set(value, next)
  return next
}

const projectLive = (): Map<string, DownloadLivePatch> => {
  const ledger = ledgerIfBridged()
  if (!ledger) {
    return liveCache ?? new Map()
  }
  if (liveCache && liveGeneration === ledger.liveGeneration) {
    return liveCache
  }
  const next = new Map<string, DownloadLivePatch>()
  for (const [id, patch] of ledger.liveEntries()) {
    next.set(id, projectLivePatch(patch))
  }
  liveGeneration = ledger.liveGeneration
  liveCache = next
  return next
}

/** High-frequency fields kept off the structural download map. */
export interface DownloadLivePatch {
  progress?: DownloadProgress
  speed?: string
  ytDlpLog?: string
}

export const downloadLivePatchesAtom = atom(
  (get) => {
    if (ledgerIfBridged()) {
      get(liveRevisionAtom)
      return projectLive()
    }
    return get(localLiveAtom)
  },
  (_get, set, next: Map<string, DownloadLivePatch>) => {
    if (ledgerIfBridged()) {
      return
    }
    set(localLiveAtom, next)
  }
)

/**
 * Split a download update into live overlay fields and structural fields.
 * Undefined values are omitted. Empty strings stay, because they are real values.
 */
export const splitDownloadChanges = (changes: {
  readonly [key: string]: unknown
}): { live: DownloadLivePatch; structural: Partial<DownloadItem> } => {
  const live: DownloadLivePatch = {}
  const structural: Partial<DownloadItem> = {}
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) {
      continue
    }
    if (key === 'progress') {
      live.progress = value as DownloadProgress
    } else if (key === 'speed') {
      live.speed = value as string
    } else if (key === 'ytDlpLog') {
      live.ytDlpLog = value as string
    } else {
      ;(structural as Record<string, unknown>)[key] = value
    }
  }
  return { live, structural }
}

/**
 * True when the patch carries at least one defined live field.
 */
export const livePatchHasFields = (patch: DownloadLivePatch): boolean =>
  patch.progress !== undefined || patch.speed !== undefined || patch.ytDlpLog !== undefined

/**
 * Merge progress field by field. Undefined incoming fields keep the previous value.
 */
const mergeProgress = (
  current: DownloadLiveProgress | undefined,
  incoming: DownloadLiveProgress | undefined
): DownloadProgress | undefined => {
  if (current === undefined && incoming === undefined) {
    return undefined
  }
  const next: DownloadProgress = {
    percent: (current?.percent ?? 0) as number
  }
  if (current?.currentSpeed !== undefined) {
    next.currentSpeed = current.currentSpeed as string
  }
  if (current?.eta !== undefined) {
    next.eta = current.eta as string
  }
  if (current?.downloaded !== undefined) {
    next.downloaded = current.downloaded as string
  }
  if (current?.total !== undefined) {
    next.total = current.total as string
  }
  if (incoming !== undefined && incoming.percent !== undefined) {
    next.percent = incoming.percent as number
  }
  if (incoming !== undefined && incoming.currentSpeed !== undefined) {
    next.currentSpeed = incoming.currentSpeed as string
  }
  if (incoming !== undefined && incoming.eta !== undefined) {
    next.eta = incoming.eta as string
  }
  if (incoming !== undefined && incoming.downloaded !== undefined) {
    next.downloaded = incoming.downloaded as string
  }
  if (incoming !== undefined && incoming.total !== undefined) {
    next.total = incoming.total as string
  }
  return next
}

/**
 * Compare the known progress fields by value. Empty strings are not treated as missing.
 */
export const sameDownloadProgress = (
  left: DownloadLiveProgress | undefined,
  right: DownloadLiveProgress | undefined
): boolean => {
  if (left === right) {
    return true
  }
  if (!(left && right)) {
    return !(left || right)
  }
  return (
    left.percent === right.percent &&
    left.currentSpeed === right.currentSpeed &&
    left.eta === right.eta &&
    left.downloaded === right.downloaded &&
    left.total === right.total
  )
}

/**
 * Compare a merged live patch against the previous patch by known fields.
 */
const sameLivePatch = (left: LedgerLivePatch | undefined, right: LedgerLivePatch): boolean => {
  if (!left) {
    return false
  }
  return (
    sameDownloadProgress(left.progress, right.progress) &&
    left.speed === right.speed &&
    left.ytDlpLog === right.ytDlpLog
  )
}

/**
 * Merge live fields onto the previous patch. Returns null when every known field is unchanged.
 */
export const mergeLivePatch = (
  current: LedgerLivePatch | undefined,
  incoming: LedgerLivePatch
): DownloadLivePatch | null => {
  const next: DownloadLivePatch = {}
  if (current?.speed !== undefined) {
    next.speed = current.speed as string
  }
  if (current?.ytDlpLog !== undefined) {
    next.ytDlpLog = current.ytDlpLog as string
  }
  if (incoming.speed !== undefined) {
    next.speed = incoming.speed as string
  }
  if (incoming.ytDlpLog !== undefined) {
    next.ytDlpLog = incoming.ytDlpLog as string
  }
  const progress = mergeProgress(current?.progress, incoming.progress)
  if (progress !== undefined) {
    next.progress = progress
  }
  if (sameLivePatch(current, next)) {
    return null
  }
  return next
}

/**
 * True when each defined structural change already matches the record field.
 * Nested objects are compared by reference, not walked recursively.
 */
export const sameChangedFields = (existing: object, changes: Partial<DownloadItem>): boolean => {
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) {
      continue
    }
    if (!Object.is((existing as Record<string, unknown>)[key], value)) {
      return false
    }
  }
  return true
}

/**
 * Copy the live-patch map with one id replaced. Returns null when the patch is unchanged.
 */
export const withLivePatch = (
  patches: ReadonlyMap<string, DownloadLivePatch>,
  id: string,
  incoming: DownloadLivePatch
): Map<string, DownloadLivePatch> | null => {
  const nextPatch = mergeLivePatch(patches.get(id), incoming)
  if (!nextPatch) {
    return null
  }
  const next = new Map(patches)
  next.set(id, nextPatch)
  return next
}

/**
 * Copy the live-patch map without the given ids. Returns null when none of them were present.
 */
export const withoutLivePatches = (
  patches: ReadonlyMap<string, DownloadLivePatch>,
  ids: Iterable<string>
): Map<string, DownloadLivePatch> | null => {
  let changed = false
  const next = new Map(patches)
  for (const id of ids) {
    if (next.delete(id)) {
      changed = true
    }
  }
  return changed ? next : null
}

registerDownloadSplit(
  (changes) => splitDownloadChanges(changes),
  (current, incoming) => mergeLivePatch(current, incoming)
)
