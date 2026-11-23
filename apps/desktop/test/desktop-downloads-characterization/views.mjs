import assert from 'node:assert/strict'
import { sourceLoader } from '../../../../scripts/desktop-foundation/source-harness.mjs'
import { recordConsumerError } from './fix1-errors.mjs'

const lib = 'apps/desktop/src/main/lib/'
const decorators = { 'electron-ipc-decorator': { IpcService: class {}, IpcMethod: () => () => {} } }
const loader = (overrides, mutation) =>
  sourceLoader({
    ...overrides,
    $transform: (s, f) => (f === mutation?.file ? mutation.apply(s) : s)
  })
export const viewCases = {
  'C-history/projection-presence'(mutation) {
    const out = []
    for (const value of [undefined, null, '', false, 0, Number.NaN]) {
      const projection = {
        id: 'a',
        url: 'u',
        title: value,
        type: 'video',
        status: 'completed',
        createdAt: 10,
        startedAt: value,
        collectionSummary: value,
        sourceMediaKind: value,
        thumbnail: value,
        description: value,
        speed: value,
        filePath: undefined,
        progress: { percent: Number.NaN },
        completedAt: 30
      }
      const load = loader(
        {
          '@vidbee/task-queue-legacy': { projectTaskToLegacy: () => projection },
          '@vidbee/downloader-core/yt-dlp-args': { cookieSourcesFromArgs: () => ['configured'] },
          './social-media-file': { resolveLegacySocialMediaFile: () => '/fixture/source.mp4' }
        },
        mutation
      )
      const api = load(`${lib}projection.ts`),
        task = {
          id: 'a',
          kind: 'video',
          status: 'completed',
          input: {
            options: {
              origin: 'agent',
              selectedFormat: { vcodec: null, headers: { extra: undefined } },
              agentConversation: { downloadId: 'a', threadId: 't', promptId: 'p' }
            }
          },
          parentId: null,
          statusReason: value,
          nextRetryAt: value,
          attempt: 0,
          maxAttempts: 3
        }
      out.push({
        value,
        active: api.projectTaskForRenderer(task),
        history: api.projectTaskForRendererHistory(task)
      })
    }
    return out
  },
  'C-renderer/format-identity'(mutation) {
    const load = loader({}, mutation),
      api = load('apps/desktop/src/renderer/src/components/download/format-presentation.ts')
    const formats = [
      {
        format_id: 'a',
        ext: 'mp4',
        vcodec: 'avc1',
        acodec: 'none',
        height: 720,
        filesize: null,
        http_headers: { X: 'value' },
        future: { value: undefined }
      },
      { format_id: 'b', ext: 'm4a', vcodec: 'none', acodec: 'aac' },
      { format_id: 'null', ext: 'mp4', vcodec: null, acodec: null }
    ]
    const video = api.filterFormatsByType(formats, 'video'),
      audio = api.filterFormatsByType(formats, 'audio')
    return {
      video,
      audio,
      videoIdentity: video.map((v) => formats.indexOf(v)),
      display: api.getDisplayFormats({ formats, type: 'video' })
    }
  },
  'C-cookies/preferences'(mutation) {
    const trace = []
    let sources = [
      { id: 'one', browser: 'chrome', variant: 'store' },
      { id: 'two', browser: 'firefox', variant: 'dev' },
      { id: 'three', browser: 'brave' }
    ]
    const load = loader(
      {
        '../settings.compatibility': {
          settingsManager: {
            get: () => sources,
            set: (key, value) => {
              trace.push([key, value])
              sources = value
            }
          }
        },
        '../utils/logger': { scopedLoggers: { system: {} } },
        './extension-origin': {},
        '@vidbee/downloader-core/cookie-setup': {
          VIDBEE_EXTENSION_ORIGIN: 'chrome-extension://fixture'
        },
        '@vidbee/downloader-core-legacy/cookie-setup': {},
        '../../shared/extension-identity': { VIDBEE_DEV_EXTENSION_ORIGIN: 'chrome-extension://dev' }
      },
      mutation
    )
    const api = load(`${lib}extension-cookies.ts`),
      initial = api.getExtensionCookieConnection(),
      ordered = api.setExtensionCookieSourceOrder(['two']),
      errors = []
    for (const ids of [['two', 'two'], ['missing']]) {
      try {
        api.setExtensionCookieSourceOrder(ids)
      } catch (error) {
        recordConsumerError(error)
        errors.push(error.message)
      }
    }
    assert.equal(ordered.sources.length, 3, 'Reordering must retain unlisted sources')
    const removed = api.removeExtensionCookieSource('one')
    try {
      api.removeExtensionCookieSource('missing')
    } catch (error) {
      recordConsumerError(error)
      errors.push(error.message)
    }
    return { initial, ordered, removed, trace, errors }
  },
  'C-cookies/discovery-health-priority'(mutation) {
    const trace = [],
      load = loader(
        {
          ...decorators,
          'node:os': { platform: () => 'linux', homedir: () => '/fixture/home' },
          'node:fs': {
            statSync: (p) => ({ isDirectory: () => !p.includes('absent') }),
            existsSync: () => false,
            readdirSync: () =>
              ['z.default', 'a.other', 'b.default-release'].map((name) => ({
                name,
                isDirectory: () => true
              }))
          },
          '@vidbee/downloader-core/cookie-browser-paths': {
            getBrowserProfileBaseDirs: (_p, _h, b) => [`/fixture/${b}`],
            getBrowserProfileCandidates: (_p, _h, b) => [`/fixture/${b}/candidate`],
            getBrowserCookieDatabaseName: () => 'cookies.sqlite'
          },
          '@vidbee/downloader-core/cookie-setup': {
            COOKIE_BROWSER_IDS: ['chrome', 'firefox'],
            isBrowserCookieReadSupported: () => true,
            unconfiguredCookieHealth: () => ({ status: 'unconfigured' }),
            getMaxCookiesFileBytes: () => 1024,
            looksLikeNetscapeCookies: () => false
          },
          '@vidbee/downloader-core-legacy/cookie-setup': {},
          '../../lib/extension-cookies': {
            extensionCookieHealth: () => ({ status: 'ready', source: 'extension' }),
            getExtensionCookieConnection: () => ({ connected: true })
          },
          '../../lib/browser-cookie-access': {
            inspectBrowserCookieAccess: () => {
              trace.push('browser')
              return { status: 'browser' }
            }
          },
          '../../utils/path-helpers': { resolvePathWithHome: (x) => x }
        },
        mutation
      )
    const service = new (load(
      'apps/desktop/src/main/ipc/services/browser-cookies-service.ts'
    ).BrowserCookiesService)()
    return Promise.resolve(
      service.inspectCookieHealth({}, { browser: 'chrome', profile: 'p', cookiesPath: '/bad/file' })
    ).then((health) => ({
      health,
      discovery: service.listInstalledBrowsers({}),
      firefox: service.getBrowserProfilePath({}, 'firefox'),
      none: service.getBrowserProfilePath({}, 'none'),
      validation: service.validateBrowserProfilePath({}, 'firefox', '"/fixture/firefox"'),
      trace
    }))
  }
}
