import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { type BrowserCookieFiles, isFsPermissionDenied } from '../BrowserCookieFiles.driver'

/** Node filesystem binding. Callers pass home and platform; importing this file does not scan a profile.
 * @category layers
 * @since 0.0.0
 */
export const browserCookieFilesFromNode = (
  platform = os.platform(),
  home = os.homedir(),
  now = Date.now
): BrowserCookieFiles => ({
  exists: (target) => {
    try {
      fs.accessSync(target)
      return true
    } catch {
      return false
    }
  },
  home,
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
  listDirectories: (target) => {
    try {
      return fs
        .readdirSync(target, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    } catch {
      return []
    }
  },
  now,
  openRead: (target) => {
    try {
      const handle = fs.openSync(target, 'r')
      fs.closeSync(handle)
      return 'ok'
    } catch (error) {
      return isFsPermissionDenied(error) ? 'denied' : 'missing'
    }
  },
  platform,
  readSample: (target) => {
    try {
      const handle = fs.openSync(target, 'r')
      try {
        const stat = fs.fstatSync(handle)
        const head = Buffer.alloc(Math.min(stat.size, 16))
        const bytesRead = fs.readSync(handle, head, 0, head.length, 0)
        return { head: head.subarray(0, bytesRead), size: stat.size }
      } finally {
        fs.closeSync(handle)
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
})
