import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getMaxCookiesFileBytes } from '@vidbee/downloader-core/cookie-setup'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { ExtensionConnection } from '../../../shared/Downloads.model'
import { isFsPermissionDenied } from '../../lib/BrowserCookieFiles.driver'
import { browserCookiesOwnersLayer } from '../../lib/BrowserCookies.layer'
import {
  extensionCookieHealth,
  getExtensionCookieConnection,
  removeExtensionCookieSource,
  setExtensionCookieSourceOrder
} from '../../lib/extension-cookies'
import { carry } from '../../lib/MediaFiles.driver'

const sync = <A>(operation: string, body: () => A) =>
  Effect.try({ try: body, catch: (error) => carry(operation, error) })
const observe = (value: ReturnType<typeof getExtensionCookieConnection>) => {
  if (S.is(ExtensionConnection)(value)) {
    return value
  }
  throw new Error('Invalid extension connection observation')
}
/** Supply file discovery and the existing extension session table without constructing a bridge. */
export const browserCookiesSupplierLayer = browserCookiesOwnersLayer({
  files: {
    exists: fs.existsSync,
    home: os.homedir(),
    includesSeparator: (target) => target.includes(path.sep),
    isAbsolute: path.isAbsolute,
    isDirectory: (target) => {
      try {
        return fs.statSync(target).isDirectory()
      } catch {
        return false
      }
    },
    join: path.join,
    listDirectories: (target) =>
      fs
        .readdirSync(target, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name),
    now: Date.now,
    openRead: (target) => {
      try {
        const fd = fs.openSync(target, 'r')
        fs.closeSync(fd)
        return 'ok'
      } catch (error) {
        return isFsPermissionDenied(error) ? 'denied' : 'missing'
      }
    },
    platform: os.platform(),
    readSample: (target) => {
      try {
        const fd = fs.openSync(target, 'r')
        try {
          const size = fs.fstatSync(fd).size
          if (size > getMaxCookiesFileBytes()) {
            return { size, head: new Uint8Array() }
          }
          const head = Buffer.alloc(Math.min(size, 16))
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
  },
  connection: {
    connection: sync('getExtensionConnection', () => observe(getExtensionCookieConnection())),
    setOrder: (ids) =>
      sync('setExtensionSourceOrder', () => {
        if (!S.is(S.mutable(S.Array(S.String)))(ids)) {
          throw new Error('Invalid extension cookie source order')
        }
        return observe(setExtensionCookieSourceOrder(ids))
      }),
    remove: (id) => sync('removeExtensionSource', () => observe(removeExtensionCookieSource(id))),
    health: sync('extensionCookieHealth', extensionCookieHealth)
  }
})
