import path from 'node:path'
import { resolveBrowserExecutable } from '@vidbee/browser-capture-legacy'
import { walkCreator } from '@vidbee/downloader-core-legacy/pimpbunny.driver'
import { SocialProfileManager } from '@vidbee/downloader-core-legacy/social-profile-manager'
import { app } from 'electron'
import { chromium } from 'playwright-core'
import { galleryDlManager } from './gallery-dl-manager'
import { announceSocialMaps } from './legacy/MappingEnds.driver'
import { announceAccountPicture } from './parties/AccountPictures'
import { flushSocialProfilesOnQuit, sourceAdmission } from './task-queue-host'
import { ytdlpManager } from './ytdlp-manager'

let manager: SocialProfileManager | null = null

export const getSocialProfileManager = (): SocialProfileManager => {
  if (!manager) {
    const created = announceSocialMaps(
      new SocialProfileManager({
        profilePicture: announceAccountPicture,
        async mapPimpBunny(url, owner, signal, onItem) {
          const executablePath = resolveBrowserExecutable('chrome')
          if (!executablePath) {
            throw new Error('Install Chrome or Chromium to map PimpBunny.')
          }
          const browser = await chromium.launch({ executablePath })
          const close = () => void browser.close().catch(() => {})
          signal.addEventListener('abort', close, { once: true })
          try {
            if (signal.aborted) {
              return { complete: false }
            }
            const page = await browser.newPage({ acceptDownloads: false, serviceWorkers: 'block' })
            await page.route('**/*', (route) => {
              const request = route.request()
              return ['image', 'media', 'font'].includes(request.resourceType()) ||
                (request.isNavigationRequest() && !request.url().startsWith(url))
                ? route.abort()
                : route.continue()
            })
            return await walkCreator(
              url,
              owner,
              signal,
              async (address) => {
                const response = await page.goto(address, { waitUntil: 'domcontentloaded' })
                if (
                  response?.status() === 403 ||
                  (await page.locator('[src*=".bunny-shield"]').count())
                ) {
                  return { blocked: true, links: [] }
                }
                if (!response?.ok()) {
                  throw new Error(`PimpBunny returned HTTP ${response?.status()}`)
                }
                await page
                  .locator('a[href*="/video"]')
                  .first()
                  .waitFor({ state: 'attached', timeout: 8000 })
                  .catch(() => {})
                return page.evaluate(() => {
                  const listing = document.querySelector('main') ?? document
                  const links = Array.from(
                    listing.querySelectorAll<HTMLAnchorElement>('a[href]'),
                    (a) => a.href
                  )
                  const next = document.querySelector<HTMLAnchorElement>(
                    'a[rel="next"], .pagination a.next, .pagination .next a'
                  )
                  return { links, next: next?.href }
                })
              },
              onItem
            )
          } finally {
            signal.removeEventListener('abort', close)
            await browser.close()
          }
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
