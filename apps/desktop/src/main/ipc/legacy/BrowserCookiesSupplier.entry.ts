import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getMaxCookiesFileBytes } from '@vidbee/downloader-core/cookie-setup'
import * as Effect from 'effect/Effect'
import type { BrowserCookieFiles } from '../../lib/BrowserCookieFiles.driver'
import { isFsPermissionDenied } from '../../lib/BrowserCookieFiles.driver'
import { browserCookiesOwnersLayer } from '../../lib/BrowserCookies.layer'
import {
  extensionCookieHealth,
  getExtensionCookieConnection,
  removeExtensionCookieSource,
  setExtensionCookieSourceOrder
} from '../../lib/extension-cookies'
import { tryLegacySync } from '../../lib/LegacyRejection.driver'
import { carry } from '../../lib/MediaFiles.driver'

const sync = <A>(operation: string, body: () => A) =>
  Effect.try({ try: body, catch: (error) => carry(operation, error) })
// Array membership narrows mutability without visiting caller-owned indexes.
const isSourceOrder = (ids: readonly string[]): ids is string[] => Array.isArray(ids)
/** Supply file discovery and the existing extension session table without constructing a bridge. */
export const browserCookiesSupplierFiles: BrowserCookieFiles = {
  exists: (target) => fs.existsSync(target),
  get home() {
    return os.homedir()
  },
  includesSeparator: (target) => target.includes('/') || target.includes('\\'),
  isAbsolute: (target) => path.isAbsolute(target),
  isDirectory: (target) => {
    try {
      return fs.statSync(target).isDirectory()
    } catch {
      return false
    }
  },
  join: (...parts) => path.join(...parts),
  listDirectories: (target) =>
    fs
      .readdirSync(target, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  now: () => Date.now(),
  openRead: (target) => {
    try {
      const fd = fs.openSync(target, 'r')
      fs.closeSync(fd)
      return 'ok'
    } catch (error) {
      return isFsPermissionDenied(error) ? 'denied' : 'missing'
    }
  },
  get platform() {
    return os.platform()
  },
  readSample: (target) => {
    try {
      const fd = fs.openSync(target, 'r')
      try {
        const stat = fs.fstatSync(fd)
        const size = stat.size
        if (size > getMaxCookiesFileBytes()) {
          return { size, head: new Uint8Array() }
        }
        const head = Buffer.alloc(Math.min(stat.size, 16))
        const bytes = fs.readSync(fd, head, 0, head.length, 0)
        return { size, head: head.subarray(0, bytes) }
      } finally {
        try {
          fs.closeSync(fd)
        } catch {
          /* The legacy read ignores close failures. */
        }
      }
    } catch {
      return undefined
    }
  },
  readText: (target) => {
    try {
      return fs.readFileSync(target, 'utf8')
    } catch {
      return undefined
    }
  }
}
/** Supply the existing extension session table without constructing a bridge. */
export const browserCookiesSupplierLayer = browserCookiesOwnersLayer({
  files: browserCookiesSupplierFiles,
  connection: {
    connection: tryLegacySync({
      operation: 'getExtensionConnection',
      body: () => getExtensionCookieConnection()
    }),
    setOrder: (ids) =>
      tryLegacySync({
        operation: 'setExtensionSourceOrder',
        body: () => {
          if (!isSourceOrder(ids)) {
            throw new Error('Invalid extension cookie source order')
          }
          return setExtensionCookieSourceOrder(ids)
        }
      }),
    remove: (id) =>
      tryLegacySync({
        operation: 'removeExtensionSource',
        body: () => removeExtensionCookieSource(id)
      }),
    health: sync('extensionCookieHealth', extensionCookieHealth)
  }
})
