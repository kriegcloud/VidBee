import type { InstagramProfileCategory, InstagramProfileInspection } from '@vidbee/downloader-core'
import type { OnlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import type { SocialMappedProfile } from '@vidbee/downloader-core/social-media-service'

/**
 * What a finished map hands to the downloader. Only a map that ran to its end
 * counts: a stopped, failed or signed-out map queues nothing, so the person who
 * stopped it is not surprised by downloads.
 */

/** The category to download, or null when the map did not finish or found nothing new. */
export const instagramAutoDownload = (
  inspection: InstagramProfileInspection,
  category: InstagramProfileCategory
): { inspectionId: string; categories: InstagramProfileCategory[] } | null => {
  const mapped = inspection.categories.find((entry) => entry.category === category)
  if (mapped?.state !== 'ready' || !mapped.items?.some((item) => !item.downloaded)) {
    return null
  }
  return { inspectionId: inspection.inspectionId, categories: [category] }
}

/**
 * Every mapped post of a finished category. The task queue drops a post whose
 * download is already saved or under way, so only new media is fetched.
 */
export const socialAutoDownloadIds = (profile: SocialMappedProfile, category: string): string[] => {
  const mapped = profile.categories[category]
  return mapped?.state === 'complete' ? mapped.items.map((item) => item.id) : []
}

/** Unlocked media of a finished browser-profile map that is not saved yet. */
export const browserAutoDownloadIds = (profile: OnlyFansProfile): string[] =>
  profile.state === 'complete'
    ? profile.items
        .filter((item) => item.state === 'available' && !item.downloaded)
        .map((item) => item.id)
    : []
