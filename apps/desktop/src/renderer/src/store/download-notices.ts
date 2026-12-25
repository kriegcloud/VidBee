import { atom, getDefaultStore } from 'jotai'
import {
  type DownloadNotice,
  dismissNotice,
  hasOpenNotice,
  indexFailures,
  type NoticeDismissals,
  parseDismissals,
  printDismissals
} from '../lib/DownloadNotices.model'
import { type SavedProfiles, savedProfileGroupOf } from '../lib/download-list-rows'
import {
  groupStartFailures,
  parseStartNotices,
  printStartNotices,
  type StartFailure,
  type StartNotices,
  withoutStartFailures,
  withStartFailure
} from '../lib/StartFailures.model'
import { downloadsArrayAtom } from './downloads'

const DISMISSED_STORAGE_KEY = 'vidbee.downloadNotices.dismissed'
const STARTS_STORAGE_KEY = 'vidbee.downloadNotices.starts'

const readDismissals = (): NoticeDismissals => {
  try {
    return parseDismissals(globalThis.localStorage?.getItem(DISMISSED_STORAGE_KEY) ?? null)
  } catch {
    return {}
  }
}

const saveDismissals = (dismissed: NoticeDismissals): void => {
  try {
    globalThis.localStorage?.setItem(DISMISSED_STORAGE_KEY, printDismissals(dismissed))
  } catch {
    // Without storage the choice still holds until VidBeep closes.
  }
}

const dismissedAtom = atom(readDismissals())

export const noticeDismissalsAtom = atom((get) => get(dismissedAtom))

/** Home reads the saved profiles when it opens. Their headers join posts from several batches. */
export const savedProfilesAtom = atom<SavedProfiles>({})

/** Every cause of failure that a group in the download list shares. */
export const failureIndexAtom = atom((get) => {
  const saved = get(savedProfilesAtom)
  return indexFailures({
    records: get(downloadsArrayAtom),
    savedHeader: (record) => savedProfileGroupOf(record, saved)?.id ?? null
  })
})

/** Hide a notice until its cause makes another download fail. */
export const dismissNoticeAtom = atom(null, (get, set, notice: DownloadNotice) => {
  const next = dismissNotice({
    dismissed: get(dismissedAtom),
    index: get(failureIndexAtom),
    notice
  })
  set(dismissedAtom, next)
  saveDismissals(next)
})

const readStarts = (): StartNotices => {
  try {
    return parseStartNotices(globalThis.localStorage?.getItem(STARTS_STORAGE_KEY) ?? null)
  } catch {
    return parseStartNotices(null)
  }
}

const saveStarts = (notices: StartNotices): void => {
  const text = printStartNotices(notices)
  try {
    if (text === null) {
      globalThis.localStorage?.removeItem(STARTS_STORAGE_KEY)
    } else {
      globalThis.localStorage?.setItem(STARTS_STORAGE_KEY, text)
    }
  } catch {
    // Without storage the notices still hold until VidBeep closes.
  }
}

const startNoticesAtom = atom(readStarts())
const startFailuresAtom = atom((get) => get(startNoticesAtom).failures)

/** One notice for all failures that would read the same. */
export const startFailureGroupsAtom = atom((get) => groupStartFailures(get(startFailuresAtom)))

export const knownStartNotices = (): StartNotices => getDefaultStore().get(startNoticesAtom)

export const changeStartNotices = (change: (notices: StartNotices) => StartNotices): void => {
  const next = change(knownStartNotices())
  getDefaultStore().set(startNoticesAtom, next)
  saveStarts(next)
}

/** Show on Home that the downloads of a map by hand did not start. */
export const reportStartFailure = (failure: Pick<StartFailure, 'message' | 'names' | 'owner'>) =>
  changeStartNotices((notices) =>
    withStartFailure({ failure: { ...failure, at: Date.now(), scope: null }, notices })
  )

/** Remove the notice of these maps, because it was dismissed or their downloads started. */
export const clearStartFailures = (names: readonly string[]): void =>
  changeStartNotices((notices) => withoutStartFailures({ names, notices }))

// Failures from before this start were already in the list, so they are not news.
const seenUntilAtom = atom(Date.now())

/** Home is open, so every failure in its list up to this time has been seen. */
export const markFailuresSeenAtom = atom(null, (_get, set, until: number) => {
  set(seenUntilAtom, (current) => Math.max(current, until))
})

/** Whether Home has a notice that is still open, or a failure that nobody has seen. */
export const homeAttentionAtom = atom((get) => {
  const index = get(failureIndexAtom)
  return (
    get(startFailuresAtom).length > 0 ||
    index.latestSingle > get(seenUntilAtom) ||
    hasOpenNotice({ dismissed: get(dismissedAtom), index })
  )
})
