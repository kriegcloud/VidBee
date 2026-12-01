import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as path from 'node:path'
import { it } from '@effect/vitest'
import { isBrowserOpenableUrl } from '@vidbee/ui/lib/url-kind'
import { createIpcProxy } from 'electron-ipc-decorator/client'
import { transformSync } from 'esbuild'
import { makeBrowserCookiesEntry } from '../../src/main/ipc/legacy/BrowserCookiesActivation.entry'
import { makeFilesEntry } from '../../src/main/ipc/legacy/FilesActivation.entry'
import { makeThumbnailEntry } from '../../src/main/ipc/legacy/ThumbnailActivation.entry'
import { deferred } from './fixtures.mjs'
import { bindRoutes } from './routes-binding.mjs'

const unexpected = () => assert.fail('Unexpected host call')
const context = { sender: {} }
const weak = [undefined, null, false, 0, Number.NaN, '']

const makeScenario = ({ shellReplies = [] } = {}) => {
  const trace = []
  let health = null
  const profile = '/profiles/portable'
  const disk = {
    platform: 'linux',
    home: '/home-fixture',
    join: path.posix.join,
    isAbsolute: path.posix.isAbsolute,
    includesSeparator: (value) => value.includes('/'),
    isDirectory: (value) => {
      trace.push(['directory', value])
      return value === profile
    }
  }
  const files = makeFilesEntry({
    fs: {
      stat: async (target) => {
        trace.push(['stat', target])
        return { isFile: () => true }
      },
      open: async (target) => {
        trace.push(['open', target])
        throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      }
    },
    path: path.posix,
    isBrowserOpenableUrl,
    scopedLoggers: {
      system: {
        warn: (...args) => trace.push(['main', 'system', 'warn', ...args]),
        error: (...args) => trace.push(['main', 'system', 'error', ...args])
      }
    },
    shell: {
      openExternal(url) {
        trace.push(['shell', url])
        return shellReplies.shift() ?? unexpected()
      }
    }
  })
  const cookies = makeBrowserCookiesEntry({
    files: disk,
    extension: {
      health: () => {
        trace.push(['extension'])
        return health
      }
    }
  })
  const thumbnails = makeThumbnailEntry({
    poster: {
      getPosterUrl: async (input) => {
        trace.push(['poster', input])
        return 'vidbee://poster/local.jpg'
      }
    },
    thumbnail: {
      getThumbnailUrl: async (url) => {
        trace.push(['cache', url])
        return 'vidbee://thumbnail/local.jpg'
      }
    }
  })
  const routes = bindRoutes({
    unexpected,
    legacyChannels: {
      'fs.fileExists': (value) => files.fileExists(context, value),
      'fs.openExternal': (url) => files.openExternal(context, url),
      'download.downloadFanslyProfile': () => ({ count: 2 }),
      'download.getVideoInfo': () => false,
      'download.getVideoInfoWithCommand': () => ({
        info: { formats: false },
        ytDlpCommand: 'fixture'
      }),
      'fs.validateCookiesFile': (value) => files.validateCookiesFile(context, value),
      'browserCookies.inspectCookieHealth': (input) => cookies.inspectCookieHealth(context, input),
      'browserCookies.getBrowserProfilePath': (browser) =>
        cookies.getBrowserProfilePath(context, browser),
      'browserCookies.validateBrowserProfilePath': (...args) =>
        cookies.validateBrowserProfilePath(context, ...args),
      'thumbnail.getThumbnailPath': (url) => thumbnails.getThumbnailPath(context, url),
      'thumbnail.getLocalPoster': (input) => thumbnails.getLocalPoster(context, input)
    },
    handlers: {
      'Files.FileExists': ({ filePath }) => files.fileExists(context, filePath),
      'Files.OpenExternal': () => true,
      'BrowserCookies.InspectCookieHealth': () => ({ status: 'unconfigured' }),
      'Downloads.DownloadFanslyProfile': () => ({ count: 1 }),
      'Downloads.GetVideoInfo': () => null,
      'Downloads.GetVideoInfoWithCommand': () => ({}),
      'Files.ValidateCookiesFile': ({ filePath }) => files.validateCookiesFile(context, filePath),
      'BrowserCookies.GetBrowserProfilePath': ({ browser }) =>
        cookies.getBrowserProfilePath(context, browser),
      'BrowserCookies.ValidateBrowserProfilePath': ({ browser, profilePath }) =>
        cookies.validateBrowserProfilePath(context, browser, profilePath),
      'Thumbnail.GetThumbnailPath': ({ url }) => thumbnails.getThumbnailPath(context, url),
      'Thumbnail.GetLocalPoster': ({ request }) => thumbnails.getLocalPoster(context, request)
    }
  })
  return {
    ...routes,
    trace,
    profile,
    setHealth: (value) => {
      health = value
    }
  }
}

it('keeps both video metadata methods and Fansly enqueue on each exact old route', async () => {
  const { selected, selectedCalls, legacyCalls, close } = makeScenario()
  const url = 'https://fansly.com/fixture'
  const mediaRequest = { url, category: 'media' }
  const photosRequest = { url, category: 'photos' }
  try {
    assert.deepEqual(await selected.download.downloadFanslyProfile(mediaRequest), { count: 2 })
    assert.deepEqual(await selected.download.downloadFanslyProfile(photosRequest), { count: 2 })
    assert.equal(await selected.download.getVideoInfo(url), false)
    assert.deepEqual(await selected.download.getVideoInfoWithCommand(url), {
      info: { formats: false },
      ytDlpCommand: 'fixture'
    })
    assert.deepEqual(legacyCalls, [
      ['download.downloadFanslyProfile', mediaRequest],
      ['download.downloadFanslyProfile', photosRequest],
      ['download.getVideoInfo', url],
      ['download.getVideoInfoWithCommand', url]
    ])
    assert.deepEqual(selectedCalls, [])
  } finally {
    await close()
  }
})

it('matches legacy weak outcomes with no selected traffic and keeps unknown-browser branch order', async () => {
  const { legacy, selected, selectedCalls, trace, profile, close } = makeScenario()
  try {
    for (const client of [legacy, selected]) {
      for (const value of weak) {
        assert.equal(await client.fs.fileExists(value), false)
        assert.deepEqual(await client.fs.validateCookiesFile(value), {
          valid: false,
          reason: 'not-found'
        })
        assert.equal(await client.thumbnail.getThumbnailPath(value), null)
        assert.equal(
          await client.thumbnail.getLocalPoster({ filePath: value, directory: value }),
          null
        )
        assert.equal(await client.browserCookies.getBrowserProfilePath(value), '')
        assert.deepEqual(await client.browserCookies.validateBrowserProfilePath(value, null), {
          valid: false,
          reason: 'browserUnsupported'
        })
      }
      assert.deepEqual(await client.browserCookies.validateBrowserProfilePath('none', null), {
        valid: false,
        reason: 'browserUnsupported'
      })
    }
    assert.deepEqual(selectedCalls, [])
    assert.deepEqual(trace, [])
    const url = 'https://example.test/img'
    const poster = { filePath: '/clip.mp4', directory: null }
    for (const client of [legacy, selected]) {
      assert.equal(await client.fs.fileExists('/clip.mp4'), true)
      assert.deepEqual(await client.fs.validateCookiesFile('/missing.txt'), {
        valid: false,
        reason: 'not-found'
      })
      assert.equal(await client.thumbnail.getThumbnailPath(url), 'vidbee://thumbnail/local.jpg')
      assert.equal(await client.thumbnail.getLocalPoster(poster), 'vidbee://poster/local.jpg')
      assert.equal(await client.browserCookies.getBrowserProfilePath('unknown-browser'), '')
      assert.deepEqual(
        await client.browserCookies.validateBrowserProfilePath('unknown-browser', profile),
        { valid: true }
      )
      assert.deepEqual(
        await client.browserCookies.validateBrowserProfilePath('unknown-browser', ''),
        {
          valid: false,
          reason: 'empty'
        }
      )
      assert.deepEqual(
        await client.browserCookies.validateBrowserProfilePath('unknown-browser', '/missing'),
        {
          valid: false,
          reason: 'pathNotFound'
        }
      )
    }
    assert.deepEqual(selectedCalls, [
      ['Files.FileExists', { filePath: '/clip.mp4' }],
      ['Files.ValidateCookiesFile', { filePath: '/missing.txt' }],
      ['Thumbnail.GetThumbnailPath', { url }],
      ['Thumbnail.GetLocalPoster', { request: poster }],
      ['BrowserCookies.GetBrowserProfilePath', { browser: 'unknown-browser' }],
      [
        'BrowserCookies.ValidateBrowserProfilePath',
        { browser: 'unknown-browser', profilePath: profile }
      ],
      [
        'BrowserCookies.ValidateBrowserProfilePath',
        { browser: 'unknown-browser', profilePath: '' }
      ],
      [
        'BrowserCookies.ValidateBrowserProfilePath',
        { browser: 'unknown-browser', profilePath: '/missing' }
      ]
    ])
    const ownerTrace = [
      ['stat', '/clip.mp4'],
      ['open', '/missing.txt'],
      ['cache', url],
      ['poster', poster],
      ['directory', profile],
      ['directory', '/missing']
    ]
    assert.deepEqual(trace, [...ownerTrace, ...ownerTrace])
  } finally {
    await close()
  }
})

it('keeps every OpenExternal on the main legacy route and logs before false replies', async () => {
  const osReply = deferred()
  const osFailure = deferred()
  const { selected, selectedCalls, legacyCalls, trace, close } = makeScenario({
    shellReplies: [osReply.promise, osFailure.promise]
  })
  try {
    const invalid = [...weak, 'not a URL', 'file:///tmp/not-a-web-url']
    for (const value of invalid) {
      const reply = selected.fs.openExternal(value).then((result) => {
        trace.push(['reply', result])
      })
      await reply
    }
    assert.deepEqual(
      trace,
      invalid.flatMap(() => [
        ['main', 'system', 'warn', 'Refused to open a non-web URL externally'],
        ['reply', false]
      ])
    )
    const url = 'https://example.test/page'
    const before = [...trace]
    const valid = selected.fs.openExternal(url).then((result) => {
      trace.push(['reply', result])
    })
    await Promise.resolve()
    assert.deepEqual(trace, [...before, ['shell', url]])
    osReply.resolve()
    await valid
    assert.deepEqual(trace, [...before, ['shell', url], ['reply', true]])

    const failingUrl = 'http://example.test/unavailable'
    const error = new Error('OS refused the URL')
    const beforeFailure = [...trace]
    const failed = selected.fs.openExternal(failingUrl).then((result) => {
      trace.push(['reply', result])
    })
    await Promise.resolve()
    assert.deepEqual(trace, [...beforeFailure, ['shell', failingUrl]])
    osFailure.reject(error)
    await failed
    assert.deepEqual(trace, [
      ...beforeFailure,
      ['shell', failingUrl],
      ['main', 'system', 'error', 'Failed to open external URL:', error],
      ['reply', false]
    ])
    assert.equal(trace.at(-2).at(-1), error)
    assert.deepEqual(
      legacyCalls,
      [...invalid, url, failingUrl].map((value) => ['fs.openExternal', value])
    )
    assert.deepEqual(selectedCalls, [])
  } finally {
    await close()
  }
})

it('lets the extension win before weak cookie fields are interpreted and keeps the same legacy input', async () => {
  const { selected, selectedCalls, legacyCalls, trace, setHealth, close } = makeScenario()
  try {
    const health = { status: 'ok', source: 'extension', sites: ['example.test'] }
    const weakInputs = weak.map((value) => ({ cookiesPath: value, browser: value, profile: value }))
    const unreadable = Object.defineProperty({}, 'cookiesPath', {
      get: unexpected,
      enumerable: true
    })
    setHealth(health)
    for (const input of [...weakInputs, {}, unreadable]) {
      assert.equal(await selected.browserCookies.inspectCookieHealth(input), health)
      assert.equal(legacyCalls.at(-1)[1], input)
    }
    setHealth(null)
    assert.deepEqual(await selected.browserCookies.inspectCookieHealth({}), {
      status: 'unconfigured',
      source: 'none',
      sites: []
    })
    assert.deepEqual(
      await selected.browserCookies.inspectCookieHealth({ cookiesPath: null, browser: 'none' }),
      {
        status: 'unconfigured',
        source: 'none',
        sites: []
      }
    )
    for (const input of weakInputs.slice(2, 5)) {
      await assert.rejects(selected.browserCookies.inspectCookieHealth(input), TypeError)
    }
    setHealth(health)
    assert.equal(await selected.browserCookies.inspectCookieHealth(unreadable), health)
    assert.ok(trace.length > 0)
    assert.deepEqual(
      trace,
      Array.from({ length: legacyCalls.length }, () => ['extension'])
    )
    assert.equal(
      legacyCalls.every(([route]) => route === 'browserCookies.inspectCookieHealth'),
      true
    )
    assert.deepEqual(selectedCalls, [])
  } finally {
    await close()
  }
})

it('allows event-only preload access with a null or omitted invoke bridge', () => {
  const source = readFileSync('apps/desktop/src/renderer/src/lib/ipc.ts', 'utf8')
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' })
  for (const electron of [{ ipcRenderer: null }, {}]) {
    const calls = []
    const callback = () => {}
    const wrapper = () => {}
    const module = { exports: {} }
    const api = {
      on: (...args) => {
        calls.push(['on', ...args])
        return wrapper
      },
      removeListener: (...args) => calls.push(['remove', ...args]),
      send: (...args) => calls.push(['send', ...args])
    }
    new Function('module', 'exports', 'require', 'globalThis', code)(
      module,
      module.exports,
      () => ({ createIpcProxy }),
      { window: { electron, api } }
    )
    const { ipcEvents, ipcServices, visibleLegacyPorts } = module.exports
    assert.equal(ipcServices, null)
    assert.equal(ipcEvents.on('transcript:updated', callback), wrapper)
    ipcEvents.removeListener('transcript:updated', wrapper)
    ipcEvents.send('app:ready')
    assert.deepEqual(calls, [
      ['on', 'transcript:updated', callback],
      ['remove', 'transcript:updated', wrapper],
      ['send', 'app:ready']
    ])
    assert.throws(() => visibleLegacyPorts(), /IPC bridge is unavailable/)
  }
})
