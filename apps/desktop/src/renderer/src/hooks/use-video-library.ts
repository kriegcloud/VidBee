import * as HashMap from 'effect/HashMap'
import * as HashSet from 'effect/HashSet'
import * as Option from 'effect/Option'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import {
  type LocalVideo,
  type LocalVideoFacts,
  type LocalVideoLibraryEntry,
  type LocalVideoList,
  type LocalVideoRevision,
  type LocalVideoSource,
  maxProbedVideos
} from '../../../shared/LocalVideos.model'
import { fileName } from '../lib/LocalFiles.model'
import { logger } from '../lib/logger'
import type { GalleryVideo } from '../lib/VideoGallery.model'
import { localVideosClient } from '../runtime/LocalVideosClient.entry'

/** The videos that are wanted, in the order in which they are shown. */
type MeasureOrder = (videos: readonly GalleryVideo[]) => readonly GalleryVideo[]

/** The videos of a window, as far as they are known now. */
export interface VideoLibrary {
  /** Remember that a video is in the library now. */
  readonly added: (path: string, entry: LocalVideoLibraryEntry) => void
  /** How many folders hold videos. */
  readonly folders: number
  /** The video that did not play, when nothing is there any more. */
  readonly gone: string | null
  /** Number of links to folders. Those folders were not searched. */
  readonly linkedFolders: number
  /**
   * Measure the videos in this order from now on, and those that it leaves out after them. The gallery ends at the
   * first video that was not measured, so it fills from the top only when both use the same order.
   */
  readonly measureIn: (order: MeasureOrder) => void
  /** Number of videos that were measured, readable or not. */
  readonly measured: number
  /** Name of the folder. Empty for files from several folders. */
  readonly name: string
  /** Number of videos of a kind that VidBeep does not show. */
  readonly otherVideos: number
  /**
   * Read the source again. Videos that did not change keep their facts and their identity. Only the one that did not
   * play is measured again, because a permission can go without a change of the file.
   */
  readonly refresh: (unplayed?: string) => void
  /** Take videos out of the list that are gone from the disk. */
  readonly removed: (paths: readonly string[]) => void
  /** True while a source that failed is read once more. */
  readonly retrying: boolean
  readonly status: 'loading' | 'ready' | 'failed'
  /** True when the folder holds more videos than the list. */
  readonly truncated: boolean
  /** Number of folders that could not be read. */
  readonly unreadable: number
  /** In the order in which they were found: newest first, after a video that was asked for on its own. */
  readonly videos: readonly GalleryVideo[]
}

type Listing = Pick<
  VideoLibrary,
  | 'folders'
  | 'gone'
  | 'linkedFolders'
  | 'name'
  | 'otherVideos'
  | 'retrying'
  | 'status'
  | 'truncated'
  | 'unreadable'
  | 'videos'
>

/** Coming back to the window reads the source again, but not more often than this. */
const focusPauseMs = 5000
/** How long measuring leaves the disk to a video that starts to play. */
const playerStartMs = 1000
/** A video can start VidBeep. Its library is not loaded yet then and needs about this long. */
const libraryStartMs = 5000

const loading: Listing = {
  folders: 0,
  gone: null,
  linkedFolders: 0,
  name: '',
  otherVideos: 0,
  retrying: false,
  status: 'loading',
  truncated: false,
  unreadable: 0,
  videos: []
}

/** What the main process needs to know that it still deals with the listed file. */
export const videoRevision = ({ mtimeMs, path, size }: LocalVideo): LocalVideoRevision => ({
  mtimeMs,
  path,
  size
})

const sameFile = (left: LocalVideo, right: LocalVideo) =>
  left.size === right.size && left.mtimeMs === right.mtimeMs

const sameEntry = (left: LocalVideo, right: LocalVideo) =>
  left.library?.downloadId === right.library?.downloadId &&
  left.library?.transcript === right.library?.transcript

/** Reads one source for as long as a window shows it. */
const openSource = (
  source: LocalVideoSource,
  first: string | null,
  wanted: RefObject<MeasureOrder | null>,
  show: (listing: Listing) => void
) => {
  let listing = loading
  let run = new AbortController()
  let nextFocusRead = Number.POSITIVE_INFINITY
  let headStart = first === null ? 0 : playerStartMs
  /** The video that did not play. */
  let doubted: string | null = null
  /** Those whose facts are missing or older than the file. A read that ends early leaves them to the next one. */
  let outdated = HashSet.empty<string>()
  let secondRead: ReturnType<typeof setTimeout> | undefined

  const publish = (next: Listing) => {
    const unchanged =
      next.videos.length === listing.videos.length &&
      next.videos.every((video, index) => video === listing.videos[index])
    listing = unchanged ? { ...next, videos: listing.videos } : next
    show(listing)
  }

  const accept = async (list: LocalVideoList, signal: AbortSignal) => {
    nextFocusRead = Date.now() + focusPauseMs
    const again = listing.status === 'ready'
    const gone = list.videos.some(({ path }) => path === doubted) ? null : doubted
    if (!again && list.videos.every((video) => video.library === null)) {
      secondRead = setTimeout(read, libraryStartMs)
    }
    const known = HashMap.fromIterable(listing.videos.map((video) => [video.path, video] as const))
    /** The videos that must be measured, by their place in the list. */
    const places: number[] = []
    const found = list.videos.map((video, place): GalleryVideo => {
      const old = Option.getOrNull(HashMap.get(known, video.path))
      const unchanged = old !== null && sameFile(old, video)
      if (!unchanged) {
        outdated = HashSet.add(outdated, video.path)
      }
      const isKnown = old?.facts?._tag === 'Known' && !HashSet.has(outdated, video.path)
      if (!isKnown || video.path === doubted) {
        places.push(place)
      }
      // A changed file keeps its shape until it was measured again.
      return unchanged && sameEntry(old, video) ? old : { ...video, facts: old?.facts ?? null }
    })
    let ranked: MeasureOrder | null | undefined
    const nextBatch = () => {
      const order = wanted.current
      // Sorting a long list by name takes a moment, so it is done again only for another order.
      if (order !== ranked) {
        ranked = order
        const ranks = HashMap.fromIterable(
          (order?.(found) ?? []).map(({ path }, rank) => [path, rank] as const)
        )
        const rankOf = (place: number) => {
          const { path } = found[place]
          return path === first
            ? -1
            : Option.getOrElse(HashMap.get(ranks, path), () => found.length)
        }
        places.sort((left, right) => rankOf(left) - rankOf(right) || left - right)
      }
      return places.splice(0, maxProbedVideos)
    }

    // The gallery ends at the first video without facts, so a list on screen gets new videos with their facts.
    const update = () => {
      const { folders, linkedFolders, name, otherVideos, truncated, unreadable } = list
      const videos = found.filter(
        (video) => !again || video.facts !== null || HashMap.has(known, video.path)
      )
      publish({
        folders,
        gone,
        linkedFolders,
        name,
        otherVideos,
        retrying: false,
        status: 'ready',
        truncated,
        unreadable,
        videos
      })
    }

    const measure = async (): Promise<void> => {
      const batch = nextBatch()
      if (batch.length === 0) {
        return
      }
      const answers = await localVideosClient
        .probe(batch.map((place) => videoRevision(found[place])))
        .catch((error: unknown): readonly LocalVideoFacts[] => {
          logger.warn('Failed to measure videos:', error)
          return []
        })
      if (signal.aborted) {
        return
      }
      for (const [index, place] of batch.entries()) {
        const video = found[place]
        // Without an answer the video still gets a tile. The next read asks again.
        const facts = answers[index] ?? { _tag: 'Unreadable', path: video.path }
        if (facts._tag === 'Known' || video.facts?._tag !== facts._tag) {
          found[place] = { ...video, facts }
        }
        outdated = HashSet.remove(outdated, video.path)
      }
      update()
      return measure()
    }

    update()
    if (headStart > 0) {
      await new Promise((resolve) => setTimeout(resolve, headStart))
      headStart = 0
    }
    if (!signal.aborted) {
      await Promise.all([measure(), measure()])
    }
  }

  /** Those that are there but may not be read. One request at a time, because a window may ask only so much at once. */
  const deniedOf = async (
    videos: readonly LocalVideo[],
    signal: AbortSignal
  ): Promise<readonly LocalVideo[]> => {
    if (videos.length === 0 || signal.aborted) {
      return []
    }
    const batch = videos.slice(0, maxProbedVideos)
    // Without an answer nothing is known, and then a video stays.
    const answers = await localVideosClient.probe(batch.map(videoRevision)).catch(() => null)
    const denied = batch.filter(
      (_video, index) => answers === null || answers[index]?._tag === 'Denied'
    )
    return [...denied, ...(await deniedOf(videos.slice(maxProbedVideos), signal))]
  }

  /** The files as they are now, in the same order and without those that are gone. */
  const lookFor = async (paths: readonly string[], signal: AbortSignal): Promise<LocalVideo[]> => {
    const byPath = (videos: readonly LocalVideo[]) =>
      HashMap.fromIterable(videos.map((video) => [video.path, video] as const))
    const answer = await localVideosClient.list({ _tag: 'Files', paths }).catch(() => null)
    const listed = byPath(answer?.videos ?? [])
    const shown = byPath(listing.videos)
    const leftOut = paths
      .filter((path) => !HashMap.has(listed, path))
      .flatMap((path) => Option.toArray(HashMap.get(shown, path)))
    // The answer also leaves out a file whose folder may not be entered. Only measuring tells that one apart.
    const denied = byPath(await deniedOf(leftOut, signal))
    return paths.flatMap((path) => {
      const now = Option.getOrNull(HashMap.get(listed, path))
      const old = Option.getOrNull(HashMap.get(shown, path))
      return now
        ? { ...now, folder: old?.folder ?? now.folder }
        : Option.toArray(HashMap.get(denied, path))
    })
  }

  const fail = async (error: unknown, signal: AbortSignal) => {
    // The reason is in English only. The gallery tells about the failure in the language of the window.
    logger.warn('Failed to read the videos:', error)
    // A list on screen is worth more than an error, for example while a disk wakes up. The read stopped its measuring.
    if (listing.status === 'ready') {
      // A folder that can't be read says nothing about its videos. Named files fail only when none of them is there.
      const isDoubtful = ({ path }: LocalVideo) => source._tag === 'Files' || path === doubted
      const doubtful = listing.videos.filter(isDoubtful).map(({ path }) => path)
      const found = doubtful.length === 0 ? [] : await lookFor(doubtful, signal)
      if (!signal.aborted) {
        const now = HashMap.fromIterable(found.map((video) => [video.path, video] as const))
        const videos = listing.videos.flatMap((video) =>
          isDoubtful(video) ? Option.toArray(HashMap.get(now, video.path)) : video
        )
        await accept({ ...listing, videos }, signal)
      }
    } else {
      nextFocusRead = Date.now() + focusPauseMs
      publish({ ...loading, status: 'failed' })
    }
  }

  /**
   * A folder leaves out hidden and empty files, those in folders that may not be read, and some of its videos when it
   * has too many. The video that the window was opened for and the one that did not play must be there.
   */
  const listVideos = async (signal: AbortSignal): Promise<LocalVideoList> => {
    const listed = await localVideosClient.list(source)
    const leftOut = (doubted === first ? [first] : [first, doubted])
      .filter((path) => path !== null)
      .filter((path) => !listed.videos.some((video) => video.path === path))
    if (leftOut.length === 0 || signal.aborted) {
      return listed
    }
    const found = await lookFor(leftOut, signal)
    // Some disks do not tell upper from lower case, so a renamed file is there under its old name too.
    const isFound = (video: LocalVideo) =>
      found.some(
        (one) => sameFile(one, video) && one.path.toLowerCase() === video.path.toLowerCase()
      )
    return { ...listed, videos: [...found, ...listed.videos.filter((video) => !isFound(video))] }
  }

  const read = () => {
    run.abort()
    run = new AbortController()
    const { signal } = run
    nextFocusRead = Number.POSITIVE_INFINITY
    listVideos(signal).then(
      (list) => (signal.aborted ? undefined : accept(list, signal)),
      (error: unknown) => (signal.aborted ? undefined : fail(error, signal))
    )
  }

  /** Change the list on screen and read it again, because an answer under way does not know about the change. */
  const change = (videos: readonly GalleryVideo[]) => {
    publish({ ...listing, videos })
    read()
  }

  return {
    added: (path: string, library: LocalVideoLibraryEntry) =>
      change(listing.videos.map((video) => (video.path === path ? { ...video, library } : video))),
    close: () => {
      clearTimeout(secondRead)
      run.abort()
    },
    focused: () => {
      if (Date.now() >= nextFocusRead) {
        read()
      }
    },
    read,
    refresh: (unplayed?: string) => {
      // A video that did not start needs no quiet disk, but the reason why.
      headStart = 0
      doubted = unplayed ?? null
      // The failure stays on screen until there is an answer, and with it the button that asked.
      if (listing.status === 'failed') {
        publish({ ...listing, retrying: true })
      }
      read()
    },
    removed: (paths: readonly string[]) => {
      const gone = HashSet.fromIterable(paths)
      change(listing.videos.filter((video) => !HashSet.has(gone, video.path)))
    }
  }
}

/**
 * Lists the videos of a source, measures them in batches and keeps the list fresh.
 * `source` must keep its identity between renders. `first` is the video that plays already:
 * measuring waits until it runs and then starts with it.
 */
export const useVideoLibrary = (
  source: LocalVideoSource,
  first: string | null = null
): VideoLibrary => {
  const [shown, setShown] = useState({ listing: loading, source })
  const reader = useRef<ReturnType<typeof openSource>>(null)
  const wanted = useRef<MeasureOrder | null>(null)

  useEffect(() => {
    const opened = openSource(source, first, wanted, (listing) => setShown({ listing, source }))
    reader.current = opened
    opened.read()
    window.addEventListener('focus', opened.focused)
    return () => {
      window.removeEventListener('focus', opened.focused)
      opened.close()
    }
  }, [first, source])

  const calls = useMemo<Pick<VideoLibrary, 'added' | 'measureIn' | 'refresh' | 'removed'>>(
    () => ({
      added: (path, entry) => reader.current?.added(path, entry),
      measureIn: (order) => {
        wanted.current = order
      },
      refresh: (unplayed) => reader.current?.refresh(unplayed),
      removed: (paths) => reader.current?.removed(paths)
    }),
    []
  )
  const listing = shown.source === source ? shown.listing : loading
  return useMemo(
    () => ({
      ...listing,
      ...calls,
      measured: listing.videos.filter((video) => video.facts !== null).length,
      // The name is needed most while the folder is not there yet, or could not be opened.
      name: listing.name || (source._tag === 'Folder' ? fileName(source.path) : '')
    }),
    [calls, listing, source]
  )
}
