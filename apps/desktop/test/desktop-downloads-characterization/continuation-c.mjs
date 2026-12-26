import assert from 'node:assert/strict'
import * as crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import { deferred, lib, loader, mutation, outcome, turns } from './continuation-harness.mjs'
import { recordConsumerError, rememberOriginalError } from './fix1-errors.mjs'

const quiet = { info() {}, error() {}, warn() {}, debug() {} }
function cookiesHarness(mutant) {
  const trace = [],
    timers = []
  let sources = [],
    random = 0,
    now = 1000
  const load = loader(
    {
      'node:crypto': { ...crypto, randomBytes: (size) => Buffer.alloc(size, ++random) },
      'node:fs': {
        promises: {
          writeFile: async (...a) => trace.push(['write', ...a]),
          unlink: async (...a) => trace.push(['unlink', ...a])
        }
      },
      'node:os': { tmpdir: () => '/fixture/tmp' },
      $Date: class extends Date {
        static now() {
          return now
        }
      },
      $setTimeout: (fn, ms) => {
        const timer = { fn, ms }
        timers.push(timer)
        trace.push(['timer', ms])
        return timer
      },
      '../settings.compatibility': {
        settingsManager: {
          get: () => sources,
          set: (key, value) => {
            sources = value
            trace.push(['settings', key, value])
          }
        }
      },
      '../utils/logger': {
        scopedLoggers: { system: { ...quiet, info: (...a) => trace.push(['log', ...a]) } }
      }
    },
    mutant,
    (s, f) =>
      f === `${lib}extension-cookies.ts`
        ? `${s}\nexport const __state={sessions,jobs,jobWaiters,waiters,fulfillJob};`
        : s
  )
  load.inRealm('(host=>{globalThis.clearTimeout=host})')((timer) => {
    trace.push(['clear', timer.ms])
    const index = timers.indexOf(timer)
    if (index >= 0) {
      timers.splice(index, 1)
    }
  })
  const api = load(`${lib}extension-cookies.ts`),
    origin = load('packages/downloader-core/src/cookie-setup.ts').VIDBEE_EXTENSION_ORIGIN
  const request = (method, body, token, chosenOrigin = origin) => {
    const req = new EventEmitter()
    Object.assign(req, {
      method,
      headers: { origin: chosenOrigin, authorization: `Bearer ${token ?? 'start'}` },
      destroyed: false
    })
    req[Symbol.asyncIterator] = async function* () {
      if (body !== undefined) {
        yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
      }
    }
    return req
  }
  const response = () => {
    const result = { headers: {} }
    return {
      result,
      writableEnded: false,
      setHeader: (key, value) => {
        result.headers[key] = value
      },
      writeHead: (status, headers) => {
        result.status = status
        Object.assign(result.headers, headers)
      },
      end: (body) => {
        result.bytes = body
        result.body = body ? JSON.parse(body) : undefined
      }
    }
  }
  const http = async (method, path, body, token, chosenOrigin) => {
    const res = response()
    await api.handleExtensionCookies(
      request(method, body, token, chosenOrigin),
      res,
      `/extension/v1/${path}`,
      (t) => t === 'start'
    )
    return res.result
  }
  return {
    api,
    trace,
    timers,
    load,
    http,
    request,
    response,
    origin,
    setNow: (value) => {
      now = value
    }
  }
}
export const cCases = {
  async 'C/card-chain-painted-output'(mutant) {
    const fixture = 'scripts/desktop-foundation/audit-observe.mjs'
    const load = loader(
      { './source-harness.mjs': { sourceLoader: (overrides) => loader(overrides, mutant) } },
      undefined,
      (source, file) => {
        if (file !== fixture) {
          return source
        }
        const body = source.slice(
          source.indexOf('export async function captureObservations()'),
          source.indexOf('export function settingsEventObservations()')
        )
        return `import assert from 'node:assert/strict';import {EventEmitter} from 'node:events';import {sourceLoader} from './source-harness.mjs';const turns=async()=>{for(let i=0;i<30;i++)await Promise.resolve()};const plain=value=>JSON.parse(JSON.stringify(value,(_k,v)=>v instanceof Error?{name:v.name,message:v.message}:v));const decorators={IpcService:class{},IpcMethod:()=>()=>{}};${body}`
      }
    )
    return load(fixture).captureObservations()
  },
  'C/share-layout-pages-errors'(mutant) {
    const api = loader({ electron: { nativeImage: {} } }, mutant)(`${lib}share-image-split.ts`),
      rows = []
    for (const count of [undefined, 1, 2, 3, 0, -1, 1.5, Number.NaN]) {
      for (const height of [0, 100, 1500]) {
        const layout = {
          width: 300,
          height,
          padding: 20,
          footerTop: height - 30,
          safeBreaks: [100, 300, 500, 700, 900, 1100, 1300],
          preferredBreaks: [300, 700, 1100]
        }
        try {
          rows.push({ count, height, slices: api.shareImageSlices(600, height * 2, layout, count) })
        } catch (error) {
          recordConsumerError(error)
          rows.push({ count, height, error: error.message })
        }
      }
    }
    return rows
  },
  async 'C/cookie-HTTP-auth-envelopes'(mutant) {
    const h = cookiesHarness(mutant),
      out = []
    out.push(await h.http('POST', 'connect', {}, undefined, 'https://untrusted.invalid'))
    out.push(await h.http('OPTIONS', 'connect', undefined))
    out.push(await h.http('POST', 'connect', { browser: 'chrome' }, 'bad'))
    for (const body of [
      '{',
      null,
      { browser: 'other' },
      { browser: 'chrome', clientId: 'invalid' }
    ]) {
      out.push(await h.http('POST', 'connect', body))
    }
    const connected = await h.http('POST', 'connect', { browser: 'chrome', sites: [] }),
      token = connected.body.session
    out.push(connected)
    out.push(await h.http('POST', 'cookies', {}, token))
    out.push(await h.http('POST', 'cookies', { id: 'a'.repeat(32), cookies: [] }, token))
    out.push(await h.http('PUT', 'wait', undefined, token))
    try {
      h.api.removeExtensionCookieSource(h.api.getExtensionCookieConnection().activeSourceId)
    } catch (error) {
      recordConsumerError(error)
      out.push({ connectedRemoval: error.message })
    }
    h.setNow(46_001)
    out.push({ expired: h.api.getExtensionCookieConnection() })
    assert.equal(
      out.at(-1).expired.connected,
      false,
      'Expired session must not retain long poll authority'
    )
    out.push(await h.http('GET', 'wait', undefined, token))
    h.api.clearExtensionCookies()
    return { out, trace: h.trace }
  },
  async 'C/cookie-concurrent-fulfil-timeout-reentry'(mutant) {
    const rows = []
    for (const mode of ['concurrent-success', 'timeout', 'publication-reentry']) {
      const h = cookiesHarness(mutant),
        connected = await h.http('POST', 'connect', { browser: 'chrome', sites: [] }),
        token = connected.body.session
      let waiting
      if (mode === 'publication-reentry') {
        const req = h.request('GET', undefined, token),
          res = h.response()
        req.on('removeListener', (event) => {
          if (event === 'close') {
            const job = [...h.api.__state.jobs.values()][0]
            h.trace.push(['reentry-waiter-installed', h.api.__state.jobWaiters.has(job.id)])
            h.api.__state.fulfillJob(job.id, [
              { domain: '.x.com', name: 'auth_token', value: 'synthetic' }
            ])
          }
        })
        waiting = h.api.handleExtensionCookies(req, res, '/extension/v1/wait', () => false)
      }
      const first = outcome(
          h.api.applyExtensionCookieSettings('https://x.com/fixture/status/1', {
            browserForCookies: 'chrome'
          })
        ),
        second =
          mode === 'concurrent-success'
            ? outcome(h.api.applyExtensionCookieSettings('https://x.com/fixture/status/2'))
            : undefined
      await turns()
      const jobs = [...h.api.__state.jobs.values()]
      h.trace.push(['jobs', jobs.map((job) => ({ id: job.id, url: job.url }))])
      const responses = []
      if (mode === 'concurrent-success') {
        for (const job of jobs.reverse()) {
          responses.push(
            await h.http(
              'POST',
              'cookies',
              {
                id: job.id,
                cookies: [
                  {
                    domain: '.x.com',
                    name: 'auth_token',
                    value: 'synthetic',
                    secure: true,
                    path: '/',
                    session: true
                  }
                ]
              },
              token
            )
          )
        }
      } else {
        const timer = h.timers.find((timer) => timer.ms === 12_000)
        assert(timer, 'Timeout must remain owned after waiter publication')
        timer.fn()
      }
      if (mode === 'publication-reentry') {
        let settled = false
        first.then(() => {
          settled = true
        })
        await turns()
        h.trace.push(['settled-after-timeout', settled])
        h.api.clearExtensionCookies()
      }
      const result = await first,
        other = second ? await second : undefined
      if (waiting) {
        await waiting
      }
      rows.push({
        mode,
        result,
        other,
        responses,
        connection: h.api.getExtensionCookieConnection(),
        trace: h.trace
      })
      h.api.clearExtensionCookies()
    }
    return rows
  },
  async 'C/poll-overlap-remount'(mutant) {
    const trace = [],
      reads = [],
      effects = []
    let tick, cleanup
    const react = {
      useState: (value) => [value, (next) => trace.push(['state', next])],
      useRef: (value) => ({ current: value }),
      useEffect: (fn) => {
        cleanup = fn()
        effects.push(cleanup)
      }
    }
    const load = loader(
      {
        react,
        $window: {
          setInterval: (fn, ms) => {
            tick = fn
            trace.push(['interval', ms])
            return 1
          },
          clearInterval: (id) => trace.push(['clear', id])
        },
        '../lib/ipc': {
          ipcServices: {
            browserCookies: {
              getExtensionConnection: () => {
                const d = deferred()
                reads.push(d)
                trace.push(['read', reads.length])
                return d.promise
              }
            }
          }
        },
        '../lib/logger': { logger: { error: (...a) => trace.push(['error', ...a]) } }
      },
      mutant
    )
    load.inRealm('(host=>Object.assign(globalThis,host))')({
      document: { addEventListener() {}, hidden: false, removeEventListener() {} }
    })
    const { useExtensionCookieConnection: HookProbe } = load(
      'apps/desktop/src/renderer/src/hooks/use-extension-cookie-connection.ts'
    )
    HookProbe(() => trace.push(['change']))
    tick()
    assert.equal(reads.length, 2)
    reads[1].resolve({ connected: true, browser: 'chrome', sites: [], sources: [] })
    await turns()
    reads[0].resolve({ connected: false, sites: [], sources: [] })
    await turns()
    tick()
    cleanup()
    reads[2].resolve({ connected: true, browser: 'firefox', sites: [], sources: [] })
    await turns()
    HookProbe()
    reads[3].resolve({ connected: false, sites: [], sources: [] })
    await turns()
    cleanup()
    return trace
  },
  async 'C/dedicated-session-branches'(mutant) {
    const out = []
    for (const platform of ['linux', 'darwin']) {
      for (const mode of ['success', 'no-browser', 'spawn-error']) {
        const trace = [],
          children = []
        const load = loader(
          {
            $process: { platform, env: { XDG_CURRENT_DESKTOP: 'KDE' } },
            'node:fs': { existsSync: () => true, mkdirSync: (...a) => trace.push(['mkdir', ...a]) },
            'node:child_process': {
              spawnSync: () => ({ status: 0 }),
              spawn: (...a) => {
                trace.push(['spawn', ...a])
                const child = new EventEmitter()
                child.exitCode = null
                child.signalCode = null
                children.push(child)
                queueMicrotask(() =>
                  child.emit(
                    mode === 'spawn-error' ? 'error' : 'spawn',
                    rememberOriginalError(new Error('spawn sentinel'))
                  )
                )
                return child
              }
            },
            electron: { app: { getPath: () => '/fixture/profile' } },
            '@vidbee/browser-capture-legacy': {
              resolveBrowserExecutable: () => (mode === 'no-browser' ? null : '/fixture/chrome')
            }
          },
          mutant
        )
        const api = load(`${lib}social-session-manager.ts`).socialSessionManager
        out.push({
          platform,
          mode,
          unsupported: await outcome(api.open('https://example.invalid')),
          initialCookies: api.cookieArgs('https://x.com/fixture'),
          open: await outcome(api.open('https://x.com/fixture')),
          duplicate: await outcome(api.open('https://x.com/fixture')),
          whileOpen: await outcome(
            Promise.resolve().then(() => api.cookieArgs('https://x.com/fixture'))
          ),
          trace
        })
        for (const child of children) {
          child.exitCode = 0
        }
      }
    }
    return out
  }
}
export const cMutations = [
  mutation(
    'C/card-chain-painted-output',
    `${lib}share-capture-window.ts`,
    'captureChain.then(capture, capture)',
    'Promise.resolve().then(capture)',
    'overlap serialized captures'
  ),
  mutation(
    'C/share-layout-pages-errors',
    `${lib}share-image-split.ts`,
    'SHARE_IMAGE_MAX_ASPECT_RATIO = 2',
    'SHARE_IMAGE_MAX_ASPECT_RATIO = 3',
    'change page layout bounds'
  ),

  mutation(
    'C/cookie-HTTP-auth-envelopes',
    `${lib}extension-cookies.ts`,
    'SESSION_TTL_MS = 45_000',
    'SESSION_TTL_MS = 90_000',
    'retain expired source session'
  ),
  mutation(
    'C/cookie-concurrent-fulfil-timeout-reentry',
    `${lib}extension-cookies.ts`,
    "flushWaiters(session.token, { domains, id, type: 'cookies', url })",
    "queueMicrotask(()=>flushWaiters(session.token, { domains, id, type: 'cookies', url }))",
    'publish after waiter registration'
  ),
  mutation(
    'C/poll-overlap-remount',
    'apps/desktop/src/renderer/src/hooks/use-extension-cookie-connection.ts',
    'if (!active) {',
    'if (false) {',
    'publish after unmount'
  ),
  mutation(
    'C/dedicated-session-branches',
    `${lib}social-session-manager.ts`,
    'if (previous && previous.exitCode === null && previous.signalCode === null) {',
    'if (false) {',
    'allow duplicate active dedicated browser'
  )
]
cCases['C/profile-facade-command-boundaries'] = async (mutant) => {
  const { facade } = await import('./observe.mjs'),
    rows = []
  const schema = loader()(
    'packages/downloader-core-legacy/src/fansly-profile.ts'
  ).FanslyCommandSchema
  for (const failure of [false, true]) {
    const calls = [],
      original = Object.assign(rememberOriginalError(new Error('profile sentinel')), {
        code: 'EPROFILE'
      })
    const api = {
      get: (...a) => {
        calls.push(['get', ...a])
        if (failure) {
          throw original
        }
        return { profileUrl: a[0] }
      },
      list: () => {
        calls.push(['list'])
        if (failure) {
          throw original
        }
        return []
      },
      map: (...a) => {
        calls.push(['map', ...a])
        if (failure) {
          throw original
        }
        return { state: 'mapping' }
      },
      stop: async (...a) => {
        calls.push(['stop', ...a])
        if (failure) {
          throw original
        }
        return { state: 'partial' }
      },
      command: async (input) => {
        calls.push(['command', input])
        if (failure) {
          throw original
        }
        return input
      },
      enqueue: async (...a) => {
        calls.push(['enqueue', a[1]])
        if (failure) {
          throw original
        }
        return { count: 0 }
      },
      inspect: async (...a) => {
        calls.push(['inspect', ...a])
        if (failure) {
          throw original
        }
        return { inspectionId: 'i' }
      },
      cancel: (...a) => {
        calls.push(['cancel', ...a])
        return true
      }
    }
    const h = facade(mutant, { ready: true, profileApi: api, fanslySchema: schema })
    const observations = []
    for (const [method, args] of [
      ['getSocialProfile', ['https://x.com/fixture']],
      ['listSocialProfiles', []],
      ['mapSocialProfile', ['https://x.com/fixture', 'posts']],
      ['stopSocialProfile', ['https://x.com/fixture']],
      ['listOnlyFansProfiles', []],
      ['listFanslyProfiles', []],
      [
        'onlyFansProfileCommand',
        [{ url: 'https://onlyfans.com/fixture', action: 'get', category: 'unsupported' }]
      ],
      [
        'fanslyProfileCommand',
        [{ url: 'https://fansly.com/fixture', action: 'get', category: 'unsupported' }]
      ],
      [
        'fanslyProfileCommand',
        [{ url: 'https://fansly.com/fixture', action: 'get', category: 'posts' }]
      ],
      ['downloadOnlyFansProfile', [{ url: 'https://onlyfans.com/fixture', itemIds: [] }]],
      ['downloadFanslyProfile', [{ url: 'https://fansly.com/fixture', itemIds: [] }]],
      ['listInstagramProfiles', []],
      ['cancelInstagramProfileMapping', ['https://instagram.com/fixture']],
      ['inspectInstagramProfile', ['https://instagram.com/fixture', ['posts']]]
    ]) {
      const before = calls.length
      try {
        const value = h.engine[method](...args),
          promise = Boolean(value?.then)
        observations.push({
          method,
          promise,
          prefix: calls.slice(before),
          result: await outcome(value)
        })
      } catch (error) {
        recordConsumerError(error)
        observations.push({
          method,
          synchronous: true,
          error: { name: error.name, message: error.message, code: error.code },
          identity: error === original
        })
      }
    }
    rows.push({ failure, observations, calls })
  }
  return rows
}
cMutations.push(
  mutation(
    'C/profile-facade-command-boundaries',
    `${lib}download-facade.ts`,
    'getDesktopFanslyProfiles().command(FanslyCommandSchema.parse(input))',
    'getDesktopFanslyProfiles().command(input)',
    'drop Fansly-specific validation'
  )
)
