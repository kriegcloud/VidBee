import path from 'node:path'
import {
  enrichCards,
  readCreatorPage,
  walkCreator
} from '@vidbee/downloader-core-legacy/pimpbunny.driver'
import { SocialProfileManager } from '@vidbee/downloader-core-legacy/social-profile-manager'
import { app } from 'electron'
import { galleryDlManager } from './gallery-dl-manager'
import { announceSocialMaps } from './legacy/MappingEnds.driver'
import { announceAccountPicture } from './parties/AccountPictures'
import { socialSessionManager } from './social-session-manager'
import { flushSocialProfilesOnQuit, sourceAdmission } from './task-queue-host'
import { ytdlpManager } from './ytdlp-manager'

let manager: SocialProfileManager | null = null

export const getSocialProfileManager = (): SocialProfileManager => {
  if (!manager) {
    const created = announceSocialMaps(
      new SocialProfileManager({
        profilePicture: announceAccountPicture,
        mapPimpBunny(url, owner, signal, onItem, options) {
          return socialSessionManager.withCreatorBrowser(url, signal, async (browser) => {
            const page = await browser.newPage()
            const details = await browser.newPage()
            await browser.route('**/*', (route) => {
              const request = route.request()
              const blocked =
                ['image', 'media', 'font'].includes(request.resourceType()) ||
                (request.isNavigationRequest() &&
                  !request.url().startsWith('https://pimpbunny.com/'))
              return blocked ? route.abort() : route.continue()
            })
            const known = options.knownIds ?? []
            return walkCreator(
              url,
              owner,
              signal,
              async (address) => {
                const listing = await readCreatorPage(page, url, address, options)
                return enrichCards(details, listing, known, signal)
              },
              onItem,
              known,
              options
            )
          })
        },
        storageDir: path.join(app.getPath('userData'), 'social-profiles'),
        resolveYtDlpPath: () => ytdlpManager.getPath(),
        runtime: {
          admission: sourceAdmission,
          resolveBinaryPath: () => galleryDlManager.getPath(),
          resolveExtraArgs: (settings, url) => galleryDlManager.getRuntimeArgs(settings, url)
        }
      })
    )
    manager = created
    flushSocialProfilesOnQuit(() => created.flush())
  }
  return manager
}
