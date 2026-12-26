import type { OnlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import { sanitizeOutput } from '@vidbee/task-queue-legacy'
import {
  type DownloadPlatformCount,
  listDownloadPlatformCounts,
  matchesDownloadPlatformFilter
} from '@vidbee/ui/lib/download-platform'
import {
  indexOnlyFansChatOwners,
  indexSavedSocialProfileGroups,
  resolveCreatorProfileGroup
} from '@vidbee/ui/lib/saved-social-profile-groups'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import { indexFailures } from '../../renderer/src/lib/DownloadNotices.model'
import type { DownloadHistoryItem, DownloadItem } from '../../shared/types'
import { downloadEngine } from '../lib/download-facade'
import { historyManager } from '../lib/history-manager'
import { publicReason } from './public-text'

export type LibraryDownload = DownloadItem | DownloadHistoryItem
export const downloadOrigins = ['manual', 'agent', 'subscription'] as const
type Counts = Partial<Record<LibraryDownload['status'], number>>

interface GroupIdentity {
  groupId: string
  kind: 'profile' | 'batch' | 'playlist'
  title?: string
}

export interface DownloadGroup extends GroupIdentity {
  size?: number
  downloads: LibraryDownload[]
}

/** Whether a download passes the filters the window calls site and source. */
export const matchesDownloadFilters = (
  item: Pick<LibraryDownload, 'url' | 'origin'>,
  filters: { site?: string; origin?: (typeof downloadOrigins)[number] }
) =>
  (!filters.site || matchesDownloadPlatformFilter(item.url, filters.site)) &&
  // The window takes downloads from before the source was recorded for manual ones.
  (!filters.origin || (item.origin ?? 'manual') === filters.origin)

/** The downloads per site, whose key is the value of the site filter. */
export const countSites = (items: readonly LibraryDownload[]): DownloadPlatformCount[] =>
  listDownloadPlatformCounts(items.map((item) => item.url))

export const countStatuses = (items: readonly LibraryDownload[]): Counts => {
  const counts: Counts = {}
  for (const { status } of items) {
    counts[status] = (counts[status] ?? 0) + 1
  }
  return counts
}

/** Without the saved maps the window still groups by playlist and batch. */
async function readMaps<T>(read: () => T[] | Promise<T[]>): Promise<T[]> {
  try {
    return await read()
  } catch {
    return []
  }
}

/** Find the group that the window shows a download in: its profile, its batch or its playlist. */
export async function downloadGroupResolver() {
  const saved = indexSavedSocialProfileGroups(
    await readMaps(() => downloadEngine.listSocialProfiles())
  )
  const chatOwners = indexOnlyFansChatOwners(
    await readMaps<OnlyFansProfile>(() => downloadEngine.listOnlyFansProfiles())
  )
  return (item: LibraryDownload): GroupIdentity | undefined => {
    const profile = saved.get(item.url) ?? resolveCreatorProfileGroup(item, chatOwners)
    if (profile) {
      return { groupId: profile.id, kind: 'profile', title: profile.title }
    }
    const groupId = item.batchId ?? item.playlistId
    return groupId
      ? {
          groupId,
          kind: item.batchId ? 'batch' : 'playlist',
          title: item.batchTitle ?? item.playlistTitle
        }
      : undefined
  }
}

/** Every row of the window's list once, running ones first. */
export function libraryDownloads(): LibraryDownload[] {
  const rows = MutableHashMap.empty<string, LibraryDownload>()
  for (const item of [...downloadEngine.getActiveDownloads(), ...historyManager.getHistory()]) {
    if (!MutableHashMap.has(rows, item.id)) {
      MutableHashMap.set(rows, item.id, item)
    }
  }
  return [...MutableHashMap.values(rows)]
}

/** Group downloads as the window does, with the group of the newest download first. */
export async function groupDownloads(items: readonly LibraryDownload[]): Promise<DownloadGroup[]> {
  const groupOf = await downloadGroupResolver()
  const rows = MutableHashMap.fromIterable(items.map((item) => [item.id, item] as const))
  const groups = MutableHashMap.empty<string, DownloadGroup>()
  for (const item of items.toSorted(
    (left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0)
  )) {
    // The window lists a conversion or transcript under its download, not in the group.
    const identity =
      item.parentId && MutableHashMap.has(rows, item.parentId) ? undefined : groupOf(item)
    if (!identity) {
      continue
    }
    const known = Option.getOrUndefined(MutableHashMap.get(groups, identity.groupId))
    const group = known ?? { ...identity, downloads: [] }
    group.title ??= identity.title
    if (group.kind === 'playlist') {
      group.size ??= item.playlistSize
    }
    group.downloads.push(item)
    if (!known) {
      MutableHashMap.set(groups, identity.groupId, group)
    }
  }
  return [...MutableHashMap.values(groups)]
}

/** The source post of a download, however its address is written. */
function postOf(url: string) {
  if (!(URL.canParse(url) && /^https?:/i.test(url))) {
    return url
  }
  const { hostname, pathname } = new URL(url)
  const path = pathname.replace(/\/+$/, '')
  return path ? `${hostname.replace(/^www\./, '')}${path}` : url
}

/** The downloads of a group by the post they were saved from. */
export function groupPosts(group: DownloadGroup) {
  const posts = MutableHashMap.empty<string, LibraryDownload[]>()
  for (const item of group.downloads) {
    // Playlist entries are separate videos, also where they share a path such as /watch.
    const key = group.kind === 'playlist' ? item.id : postOf(item.url)
    const known = Option.getOrUndefined(MutableHashMap.get(posts, key))
    if (known) {
      known.push(item)
    } else {
      MutableHashMap.set(posts, key, [item])
    }
  }
  return [...MutableHashMap.values(posts)]
}

/** Why downloads of a group failed or wait. `key` and `parts` name it to the queue. */
interface GroupProblem {
  cause: string
  failed: number
  waiting: number
  error?: string
  key: string
  parts: string[]
}

/** The reasons that the window shows as notices under the header of a group, waiting ones first. */
export function groupProblems(group: Pick<DownloadGroup, 'downloads'>): GroupProblem[] {
  const problems = MutableHashMap.empty<string, GroupProblem & { latest: number }>()
  const records = group.downloads.map((item) => ({ ...item, createdAt: item.createdAt ?? 0 }))
  for (const entry of indexFailures({ records }).causes) {
    // A header can stand for several batches, and each of them stops on its own.
    const known = Option.getOrUndefined(MutableHashMap.get(problems, entry.key))
    const newest = known && known.latest >= entry.latest ? known : entry
    MutableHashMap.set(problems, entry.key, {
      key: entry.key,
      cause: sanitizeOutput(entry.key),
      failed: (known?.failed ?? 0) + entry.failed,
      waiting: (known?.waiting ?? 0) + entry.paused,
      latest: newest.latest,
      error: newest === entry ? publicReason(entry.detail) : known?.error,
      parts: [...(known?.parts ?? []), entry.group]
    })
  }
  return [...MutableHashMap.values(problems)]
    .map(({ latest: _latest, ...problem }) => problem)
    .toSorted((left, right) => right.waiting - left.waiting || right.failed - left.failed)
}
