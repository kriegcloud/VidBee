import assert from 'node:assert/strict'
import { lib, loader, mutation } from './continuation-harness.mjs'
import { recordRejectionError, rememberOriginalError } from './fix1-errors.mjs'
export const cookieTurnCases = {
  async 'C/browser-cookie-all-callable-turns'(mutant) {
    const rows = []
    for (const method of [
      'listInstalledBrowsers',
      'getExtensionConnection',
      'setExtensionSourceOrder',
      'removeExtensionSource',
      'inspectCookieHealth',
      'getBrowserProfilePath',
      'validateBrowserProfilePath'
    ]) {
      for (const mode of [
        'sync',
        'throw',
        'resolved',
        'rejected',
        'held-success',
        'held-failure'
      ]) {
        const trace = [],
          handlers = {},
          original = Object.assign(rememberOriginalError(new Error('cookie host sentinel')), {
            code: 'ECOOKIE'
          })
        let turn = 0,
          finish,
          P
        const result = (...args) => {
          trace.push(['host', turn, args])
          if (mode === 'throw') {
            throw original
          }
          if (mode === 'sync') {
            return false
          }
          if (mode === 'resolved') {
            return P.resolve(false)
          }
          if (mode === 'rejected') {
            const p = P.reject(original)
            p.catch(() => {})
            return p
          }
          const p = new P((resolve, reject) => {
            finish = () => (mode === 'held-failure' ? reject(original) : resolve(false))
          })
          p.catch(() => {})
          return p
        }
        const load = loader(
          {
            electron: {
              ipcMain: {
                handle: (name, fn) => {
                  handlers[name] = fn
                }
              }
            },
            'node:fs': {
              existsSync: () => false,
              statSync: () => ({ isDirectory: () => false }),
              readdirSync: () => []
            },
            'node:os': { platform: () => 'linux', homedir: () => '/fixture/home' },
            '../../lib/extension-cookies': {
              getExtensionCookieConnection: result,
              setExtensionCookieSourceOrder: result,
              removeExtensionCookieSource: result,
              extensionCookieHealth: result
            },
            '../../lib/browser-cookie-access': { inspectBrowserCookieAccess: result },
            $console: {
              error: (...args) =>
                trace.push([
                  'log',
                  turn,
                  args.map((value) => (value === original ? '<original>' : String(value)))
                ])
            },
            $require: (id) =>
              id === 'electron-ipc-decorator'
                ? load('node_modules/electron-ipc-decorator/dist/index.js')
                : undefined
          },
          mutant
        )
        P = load.inRealm('Promise')
        const Service = load(
          `${lib.replace('/lib/', '/ipc/services/')}browser-cookies-service.ts`
        ).BrowserCookiesService
        const instance = new Service()
        assert(instance)
        const args =
          method === 'inspectCookieHealth'
            ? [{ browser: 'none', profile: '', cookiesPath: '' }]
            : method === 'setExtensionSourceOrder'
              ? [['a']]
              : method === 'validateBrowserProfilePath'
                ? ['none', '']
                : ['none']
        let settled = false
        const p = handlers[`browserCookies.${method}`]({ sender: 'owned' }, ...args).then(
          (value) => {
            settled = true
            trace.push(['success', turn, value])
          },
          (error) => {
            recordRejectionError(error)
            settled = true
            trace.push(['failure', turn, error.name, error.message, error.code, error === original])
          }
        )
        trace.push(['returned', turn])
        for (; turn < 64 && !settled; turn++) {
          if (turn === 12) {
            finish?.()
          }
          await Promise.resolve()
          trace.push(['turn', turn])
        }
        assert(settled, `${method} must settle`)
        await p
        rows.push({ method, mode, trace })
      }
    }
    return rows
  }
}
export const cookieTurnMutations = [
  mutation(
    'C/browser-cookie-all-callable-turns',
    `${lib.replace('/lib/', '/ipc/services/')}browser-cookies-service.ts`,
    'getExtensionConnection(_context: IpcContext): ExtensionCookieConnection {',
    'async getExtensionConnection(_context: IpcContext): Promise<ExtensionCookieConnection> {',
    'add cookie wrapper adoption turns'
  )
]
