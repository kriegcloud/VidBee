import type { FileHandle } from 'node:fs/promises'
import {
  type CookieHealth,
  getMaxCookiesFileBytes,
  looksLikeNetscapeCookies,
  unconfiguredCookieHealth
} from '@vidbee/downloader-core/cookie-setup'
import { inspectNetscapeCookies } from '@vidbee/downloader-core-legacy/cookie-setup'
import type { IpcContext } from 'electron-ipc-decorator'
import {
  type BrowserCookieFiles,
  browserProfilePath,
  cookieFileFailure,
  inspectBrowserCookieAccess,
  invalidCookieSample,
  listInstalledBrowsers,
  validateBrowserProfile
} from '../../lib/BrowserCookieFiles.driver'
import type { CookieChannels } from '../../lib/legacy/MediaActivationRegistry'
import { resolvePathWithHome } from '../../utils/HomePath.service'

/** Existing extension functions and raw file primitives; no owner is allocated here. */
export interface BrowserCookiesActivationHosts {
  readonly files: BrowserCookieFiles
  readonly extension: {
    readonly connection: () => ReturnType<CookieChannels['getExtensionConnection']>
    readonly order: (ids: string[]) => ReturnType<CookieChannels['setExtensionSourceOrder']>
    readonly remove: (id: string) => ReturnType<CookieChannels['removeExtensionSource']>
    readonly health: () => CookieHealth | null
  }
  readonly asyncFiles: {
    readonly open: (target: string, mode: 'r') => Promise<FileHandle>
    readonly readFile: (target: string, encoding: 'utf8') => Promise<string>
  }
}

/** Retain the public adoption/await and private file-health frames over shared strict policies. */
export const makeBrowserCookiesEntry = (hosts: BrowserCookiesActivationHosts): CookieChannels => {
  const { files } = hosts
  const { connection, order, remove, health } = hosts.extension
  class BrowserCookiesEntry {
    extensionHealth() {
      return health()
    }
    browserHealth(browser: string, profile: string) {
      return inspectBrowserCookieAccess(files, browser, profile)
    }
    listInstalledBrowsers(_context: IpcContext) {
      return listInstalledBrowsers(files)
    }
    getExtensionConnection(_context: IpcContext) {
      return connection()
    }
    setExtensionSourceOrder(_context: IpcContext, sourceIds: string[]) {
      return order(sourceIds)
    }
    removeExtensionSource(_context: IpcContext, sourceId: string) {
      return remove(sourceId)
    }
    async inspectCookieHealth(
      _context: IpcContext,
      input: { browser: string; profile: string; cookiesPath: string }
    ) {
      const extension = health()
      if (extension) {
        return extension
      }
      const cookiesPath = input.cookiesPath?.trim()
      if (cookiesPath) {
        return await this.fileHealth(cookiesPath)
      }
      const browser = input.browser?.trim()
      if (!browser || browser === 'none') {
        return unconfiguredCookieHealth()
      }
      return inspectBrowserCookieAccess(files, browser, input.profile ?? '')
    }
    getBrowserProfilePath(_context: IpcContext, browser: string) {
      return browserProfilePath(files, browser)
    }
    validateBrowserProfilePath(_context: IpcContext, browser: string, profilePath: string) {
      return validateBrowserProfile(files, browser, profilePath)
    }
    async fileHealth(cookiesPath: string) {
      const resolvedPath =
        resolvePathWithHome(cookiesPath, {
          home: () => files.home,
          join: (...parts) => files.join(...parts)
        }) || cookiesPath
      try {
        const handle = await hosts.asyncFiles.open(resolvedPath, 'r')
        try {
          const stat = await handle.stat()
          if (stat.size > getMaxCookiesFileBytes()) {
            return cookieFileFailure(resolvedPath, 'invalid-format')
          }
          const buffer = Buffer.alloc(Math.min(stat.size, 16))
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
          if (invalidCookieSample(buffer.subarray(0, bytesRead))) {
            return cookieFileFailure(resolvedPath, 'invalid-format')
          }
        } finally {
          await handle.close().catch(() => {})
        }
        const text = await hosts.asyncFiles.readFile(resolvedPath, 'utf8')
        if (!looksLikeNetscapeCookies(text)) {
          return cookieFileFailure(resolvedPath, 'invalid-format')
        }
        return inspectNetscapeCookies(text, resolvedPath)
      } catch {
        return cookieFileFailure(resolvedPath, 'missing-file')
      }
    }
  }
  return new BrowserCookiesEntry()
}
