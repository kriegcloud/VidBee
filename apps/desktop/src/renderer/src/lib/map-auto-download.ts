import type { InstagramProfileCategory, InstagramProfileInspection } from '@vidbee/downloader-core'
import type { OnlyFansCommand, OnlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import type { SocialMappedProfile } from '@vidbee/downloader-core/social-media-service'
import {
  browserAutoDownloadIds,
  instagramAutoDownload,
  socialAutoDownloadIds
} from '@vidbee/ui/lib/map-auto-download'
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import i18n from '../i18n'
import { ipcServices } from './ipc'

/**
 * Downloads what a map found once the map finishes, so a mapped profile does not
 * wait for someone to come back and select its media. Only maps started from the
 * profile dialogs are followed; subscriptions queue their own new items.
 */

const PREFERENCE_KEY = 'vidbee.mapAutoDownload'
const POLL_MS = 1500
/** A map that has not ended by then is no longer followed. */
const GIVE_UP_MS = 12 * 60 * 60 * 1000
const listeners = new Set<() => void>()

const readPreference = (): boolean => {
  try {
    return globalThis.localStorage?.getItem(PREFERENCE_KEY) !== 'off'
  } catch {
    return true
  }
}

export const setMapAutoDownload = (enabled: boolean): void => {
  try {
    globalThis.localStorage?.setItem(PREFERENCE_KEY, enabled ? 'on' : 'off')
  } catch {
    // Without storage the choice lasts until the window closes.
  }
  for (const listener of listeners) {
    listener()
  }
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** On unless the person turned it off in a profile dialog. */
export const useMapAutoDownload = (): boolean => useSyncExternalStore(subscribe, readPreference)

const following = new Set<string>()

const started = (owner: string): void => {
  toast.success(i18n.t('mapAutoDownload.started', { owner }))
}

const failed = (error: unknown): void => {
  toast.error(error instanceof Error ? error.message : i18n.t('notifications.downloadFailed'))
}

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** Runs `settle` once per key after `pending` reports the map has ended. */
const follow = (
  key: string,
  pending: () => Promise<boolean>,
  settle: () => Promise<void>
): void => {
  if (!readPreference() || following.has(key)) {
    return
  }
  following.add(key)
  const deadline = Date.now() + GIVE_UP_MS
  void (async () => {
    try {
      while (await pending()) {
        if (Date.now() > deadline) {
          return
        }
        await wait(POLL_MS)
      }
      // The choice is read again here: turning it off mid-map cancels the download.
      if (readPreference()) {
        await settle()
      }
    } catch (error) {
      failed(error)
    } finally {
      following.delete(key)
    }
  })()
}

/**
 * An Instagram map request resolves when its category is mapped, so the request
 * itself is the signal. A rejected request has already been reported by its caller.
 */
export const downloadInstagramWhenMapped = (
  request: Promise<InstagramProfileInspection>,
  category: InstagramProfileCategory,
  customDownloadPath?: string
): void => {
  if (!readPreference()) {
    return
  }
  void (async () => {
    let inspection: InstagramProfileInspection
    try {
      inspection = await request
    } catch {
      return
    }
    const input = instagramAutoDownload(inspection, category)
    if (!(input && readPreference())) {
      return
    }
    try {
      const result = await ipcServices.download.startInstagramProfileDownload({
        ...input,
        customDownloadPath
      })
      if (result.tasks.length > 0) {
        started(`@${inspection.profile.username}`)
      }
    } catch (error) {
      failed(error)
    }
  })()
}

/** Follows one queued social category through the shared job list, then queues its posts. */
export const downloadSocialWhenMapped = (
  url: string,
  category: string,
  mapped: SocialMappedProfile,
  destination?: string
): void => {
  const owner = mapped.owner.toLowerCase()
  follow(
    `social:${mapped.platform}:${owner}:${category}`,
    async () => {
      const jobs = await ipcServices.download.listMappingJobs()
      return jobs.some(
        (job) =>
          job.mapper === 'social' &&
          job.platform === mapped.platform &&
          job.owner.toLowerCase() === owner &&
          job.category === category
      )
    },
    async () => {
      const profile = await ipcServices.download.getSocialProfile(url)
      const ids = socialAutoDownloadIds(profile, category)
      if (ids.length === 0) {
        return
      }
      const result = await ipcServices.download.downloadSocialProfileItems(
        url,
        category,
        ids,
        destination
      )
      if (result.count > 0) {
        started(`@${profile.owner}`)
      }
    }
  )
}

/** Follows a browser-profile (OnlyFans, Fansly) map by its saved state. */
export const downloadBrowserProfileWhenMapped = (
  url: string,
  command: (input: OnlyFansCommand) => Promise<OnlyFansProfile>,
  download: (input: { url: string; itemIds: string[] }) => Promise<{ count: number }>
): void => {
  let latest: OnlyFansProfile | undefined
  follow(
    `browser:${url}`,
    async () => {
      latest = await command({ url, action: 'get' })
      return latest.state === 'mapping'
    },
    async () => {
      const itemIds = latest ? browserAutoDownloadIds(latest) : []
      if (itemIds.length === 0) {
        return
      }
      const result = await download({ url, itemIds })
      if (result.count > 0) {
        started(`@${latest?.creatorUsername ?? latest?.username ?? ''}`)
      }
    }
  )
}
