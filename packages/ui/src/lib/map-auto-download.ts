import type { InstagramProfileCategory, InstagramProfileInspection } from '@vidbee/downloader-core'
import type { OnlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import { socialManifestPostKeyPrefix } from '@vidbee/downloader-core/social-media'
import type { SocialMappedProfile } from '@vidbee/downloader-core/social-media-service'
import * as MutableHashSet from 'effect/MutableHashSet'

/**
 * What a finished map hands to the downloader. Only a map that ran to its end
 * counts: a stopped, failed or signed-out map queues nothing, so the person who
 * stopped it is not surprised by downloads.
 */

/**
 * The category to download, or null when the map did not finish or found nothing new.
 * A request that was cancelled before it ran resolves with the map saved earlier, so
 * the category must have been mapped at or after `since`, when the request was made.
 */
export const instagramAutoDownload = (
  inspection: InstagramProfileInspection,
  category: InstagramProfileCategory,
  since: number
): { inspectionId: string; categories: InstagramProfileCategory[] } | null => {
  const mapped = inspection.categories.find((entry) => entry.category === category)
  if (
    mapped?.state !== 'ready' ||
    (mapped.mappedAt ?? 0) < since ||
    !mapped.items?.some((item) => !item.downloaded)
  ) {
    return null
  }
  return { inspectionId: inspection.inspectionId, categories: [category] }
}

interface ListedDownload {
  readonly url: string
  readonly status: string
}

/**
 * A map and a person write the link of the same post differently, for example with or without
 * the author. The post id tells that it is one post. Other links count only when they are equal.
 */
const postKey = (url: string): string => socialManifestPostKeyPrefix(url) ?? url

/** Post URLs the download list already holds as saved, waiting or running. */
export const knownDownloadUrls = (
  history: readonly ListedDownload[],
  active: readonly ListedDownload[]
): Pick<ReadonlySet<string>, 'has'> => {
  const known = MutableHashSet.fromIterable([
    ...history.filter(({ status }) => status === 'completed').map(({ url }) => postKey(url)),
    ...active
      .filter(({ status }) => status !== 'error' && status !== 'cancelled')
      .map(({ url }) => postKey(url))
  ])
  return { has: (url) => MutableHashSet.has(known, postKey(url)) }
}

/**
 * The posts of a finished category that are not saved or downloading yet. The task
 * queue does not match gallery posts against earlier downloads, so `known` carries
 * the post URLs the download list already holds.
 */
export const socialAutoDownloadIds = (
  profile: SocialMappedProfile,
  category: string,
  known: Pick<ReadonlySet<string>, 'has'>
): string[] => {
  const mapped = profile.categories[category]
  return mapped?.state === 'complete'
    ? mapped.items
        .filter((item) => !(item.downloaded || known.has(item.url)))
        .map((item) => item.id)
    : []
}

/** A download request accepts at most this many items. */
export const BROWSER_DOWNLOAD_BATCH = 10_000

/** Splits ids into requests the download procedure accepts. */
export const downloadBatches = (ids: readonly string[]): string[][] => {
  const batches: string[][] = []
  for (let start = 0; start < ids.length; start += BROWSER_DOWNLOAD_BATCH) {
    batches.push(ids.slice(start, start + BROWSER_DOWNLOAD_BATCH))
  }
  return batches
}

/** Unlocked media of a finished browser-profile map that is not saved yet. */
export const browserAutoDownloadIds = (profile: OnlyFansProfile): string[] =>
  profile.state === 'complete'
    ? profile.items
        .filter((item) => item.state === 'available' && !item.downloaded)
        .map((item) => item.id)
    : []

const RELEASE_TRIES = 20
/** How the browser says that the last map still holds the profile, for each step that then has to wait. */
const stillHeld = {
  map: /Another (OnlyFans|Fansly) operation is running/,
  download: /mapping before downloading/
} as const

/**
 * Runs a browser-profile step once the last map has let go of the profile: a map saves its
 * final state a moment before that. `wait` is the pause between two tries.
 */
export const afterBrowserRelease = async <T>(
  step: keyof typeof stillHeld,
  run: () => Promise<T>,
  wait: () => Promise<void>,
  signal?: AbortSignal
): Promise<T> => {
  for (let attempt = 1; ; attempt += 1) {
    signal?.throwIfAborted()
    try {
      return await run()
    } catch (error) {
      const held = error instanceof Error && stillHeld[step].test(error.message)
      if (!held || attempt >= RELEASE_TRIES) {
        throw error
      }
      await wait()
    }
  }
}
