import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Path from 'effect/Path'
import { Effect, loader, mutation, turns } from './continuation-harness.mjs'
import { recordEffectConsumerError, rememberOriginalError } from './fix1-errors.mjs'

const base = 'packages/browser-capture/src/'
export const profileCases = {
  async 'C/native-profile-inventory-map-save-download'(
    mutant,
    downloadAvailable,
    fanslyResponse,
    diagnostics
  ) {
    const rows = []
    for (const site of ['onlyfans', 'fansly']) {
      for (const mode of [
        'success',
        'no-browser',
        'no-cookies',
        'saved-mapping',
        'identity',
        'save-failure',
        'download-failure'
      ]) {
        const trace = [],
          files = new Map(),
          url = `https://${site}.com/example`,
          load = loader({}, mutant),
          { BrowserProfiles, ProfileCodec, ProfileHost } = load(
            `${base}BrowserProfiles.service.ts`
          ),
          services = [
            ['CaptureFiles', 'CaptureFiles.service.ts'],
            ['CaptureHost', 'CaptureHost.service.ts'],
            ['CaptureTimers', 'CaptureTimers.service.ts'],
            ['Playwright', 'Playwright.service.ts'],
            ['MediaTransport', 'MediaTransport.service.ts']
          ].map(([key, file]) => load(base + file)[key]),
          [Files, Host, Timers, Playwright, Transport] = services
        const adapter = load(`${base + site}-profile.ts`)[
            site === 'onlyfans' ? 'onlyFansAdapter' : 'fanslyAdapter'
          ],
          { DownloadProcess } = load('packages/downloader-core/src/DownloadProcess.service.ts'),
          { LegacyTiming } = load('packages/task-queue/src/LegacyTiming.service.ts'),
          errors = load(`${base}Capture.errors.ts`),
          fail = (operation) =>
            Effect.fail(
              errors.HostFailure.make({
                operation,
                legacyMessage: 'host sentinel',
                cause: rememberOriginalError(new Error('host sentinel'))
              })
            )
        let now = 1000,
          listener
        const inventory = {
          username: 'example',
          profileUrl: mode === 'identity' ? `https://${site}.com/other` : url,
          state: mode === 'saved-mapping' ? 'mapping' : 'complete',
          updatedAt: 1,
          pages: 2,
          items: [
            { id: '1', postId: '100', category: 'photos', state: 'available', downloaded: false },
            { id: '2', postId: '100', category: 'videos', state: 'locked', downloaded: false }
          ]
        }
        if (['saved-mapping', 'identity', 'download-failure', 'success'].includes(mode)) {
          files.set('/fixture/profiles/example.json', JSON.stringify(inventory))
        }
        const page = {
          isClosed: () => false,
          url: () => url,
          goto: (...a) => Effect.sync(() => trace.push(['goto', ...a])),
          bringToFront: Effect.sync(() => trace.push(['front'])),
          onResponse: (fn) =>
            Effect.sync(() => {
              listener = fn
              trace.push(['response-listen'])
            }),
          offResponse: (fn) => Effect.sync(() => trace.push(['response-remove', listener === fn])),
          profileScroll: () => Effect.succeed(false),
          waitForResponse: () =>
            Effect.succeed({
              url: () =>
                site === 'onlyfans'
                  ? 'https://onlyfans.com/api2/v2/posts/100'
                  : 'https://fansly.com/api/v1/post/100',
              ok: () => true,
              status: () => 200,
              json: Effect.succeed(
                site === 'fansly' && fanslyResponse
                  ? {
                      response: {
                        posts: [{ id: '100', attachments: [{ contentId: '1' }] }],
                        accountMedia: [
                          {
                            id: '1',
                            access: true,
                            media: {
                              mimetype: 'image/jpeg',
                              locations: [{ location: 'https://cdn.fansly.com/files/one.jpg' }]
                            }
                          }
                        ],
                        hasMore: false
                      }
                    }
                  : {
                      id: 100,
                      media: [
                        {
                          id: 1,
                          type: 'photo',
                          files: { full: { url: 'https://cdn2.onlyfans.com/files/photo.jpg' } }
                        }
                      ]
                    }
              )
            })
        }
        const session = {
          pages: () => [page],
          onClosed: () => Effect.void,
          cookies: () =>
            Effect.succeed(mode === 'no-cookies' ? [] : [{ name: 'sess' }, { name: 'auth_id' }]),
          close: Effect.sync(() => trace.push(['context-close']))
        }
        const effect =
            (fn) =>
            (...args) =>
              Effect.sync(() => fn(...args)),
          platform = Layer.mergeAll(
            Path.layer,
            Layer.succeed(Files, {
              exists: effect((path) => path === '/fixture/profiles' || files.has(path)),
              readText: effect((path) => files.get(path)),
              list: () => Effect.succeed(['bad.JSON', 'example.json', 'missing.json']),
              mkdir: effect((...a) => trace.push(['mkdir', ...a])),
              write: (path, text, options) =>
                mode === 'save-failure'
                  ? fail('save')
                  : Effect.sync(() => {
                      files.set(path, text)
                      trace.push(['write', path, text, options])
                    }),
              rename: effect((from, to, options) => {
                files.set(to, files.get(from))
                files.delete(from)
                trace.push(['rename', from, to, options])
              }),
              stat: () => Effect.succeed({ size: 3 })
            }),
            Layer.succeed(Host, {
              browser: () => Effect.succeed(mode === 'no-browser' ? null : '/fixture/chrome'),
              makeAbortController: () => new AbortController()
            }),
            Layer.succeed(Timers, {
              now: Effect.sync(() => {
                now += 1_000_000
                return now
              })
            }),
            Layer.succeed(ProfileCodec, {
              read: (text) => Effect.sync(() => JSON.parse(text)),
              command: Effect.succeed,
              download: Effect.succeed
            }),
            Layer.succeed(ProfileHost, {
              defaultDirectory: Effect.succeed('/fixture/output'),
              delay: () => Effect.void
            }),
            Layer.succeed(Playwright, {
              launchProfile: (opts) =>
                Effect.sync(() => {
                  trace.push(['launch', opts.executablePath, opts.userDataDir])
                  return session
                })
            }),
            Layer.succeed(Transport, {
              open: () =>
                mode === 'download-failure'
                  ? fail('transfer')
                  : Effect.succeed({
                      ok: true,
                      hasBody: true,
                      status: 200,
                      contentType: 'image/jpeg',
                      copy: (_path, _signal, sink) =>
                        sink.emit(3, 3).pipe(Effect.as({ bytes: 3, total: 3 })),
                      release: Effect.sync(() => trace.push(['release']))
                    })
            }),
            Layer.succeed(DownloadProcess, {
              start: () =>
                Effect.succeed({
                  backend: 'Native',
                  _tag: 'Started',
                  run: { backend: 'Native', isRunning: Effect.succeed(true) }
                })
            }),
            Layer.succeed(LegacyTiming, { turn: () => Effect.void })
          )
        const runtime = ManagedRuntime.make(
          load(`${base}BrowserProfiles.layer.ts`)
            .browserProfilesLayer({ adapter, storageDir: '/fixture/profiles' })
            .pipe(Layer.provide(platform))
        )
        const call = async (name, ...args) => {
          const result = await runtime.runPromise(
            Effect.flatMap(BrowserProfiles, (api) =>
              Effect.exit(typeof api[name] === 'function' ? api[name](...args) : api[name])
            ).pipe(...(diagnostics ? [Effect.withTracer(diagnostics)] : []))
          )
          if (Exit.isFailure(result)) {
            for (const reason of result.cause.reasons) {
              recordEffectConsumerError(reason)
            }
          }
          return Exit.isSuccess(result)
            ? { value: result.value }
            : {
                errors: result.cause.reasons.map((x) => ({
                  tag: x.error?._tag,
                  message: x.error?.legacyMessage
                }))
              }
        }
        const out = []
        out.push(await call('get', url))
        out.push(await call('get', 'invalid'))
        out.push(await call('list'))
        const queue = {
          setMaxPerGroup: effect((...a) => trace.push(['cap', ...a])),
          get: () => Effect.succeed(undefined),
          add: effect((input) => {
            trace.push(['add', input])
            return { id: input.id }
          }),
          retryManual: effect((id) => trace.push(['retry', id]))
        }
        out.push(
          await call('enqueue', queue, {
            url,
            itemIds: ['1'],
            customDownloadPath: '/fixture/output'
          })
        )
        out.push(await call('enqueue', queue, { url, itemIds: ['2'] }))
        if (downloadAvailable) {
          out.push(
            await call('download', url, '1', '/fixture/output', new AbortController().signal, {
              emit: (...args) => Effect.sync(() => trace.push(['progress', ...args]))
            })
          )
        }
        out.push(await call('command', { url, action: 'get' }))
        out.push(await call('command', { url, action: 'open' }))
        out.push(await call('command', { url, action: 'map', category: 'photos' }))
        await turns()
        out.push(await call('command', { url, action: 'stop' }))
        out.push(await call('get', url))
        out.push(
          await call('download', url, 'missing', '/fixture/output', new AbortController().signal, {
            emit: () => Effect.void
          })
        )
        out.push(await call('stop'))
        await runtime.dispose()
        rows.push({ site, mode, out, trace, files: [...files] })
      }
    }
    return rows
  }
}
export const profileMutations = [
  mutation(
    'C/native-profile-inventory-map-save-download',
    `${base}BrowserProfiles.layer.ts`,
    'if (profile.state === "mapping") profile.state = "partial";',
    'if (profile.state === "mapping") profile.state = "complete";',
    'lose saved partial mapping state'
  )
]

profileCases['C/native-profile-download-transfer'] = (mutant) =>
  profileCases['C/native-profile-inventory-map-save-download'](mutant, true)
profileMutations.push(
  mutation(
    'C/native-profile-download-transfer',
    `${base}BrowserProfiles.layer.ts`,
    'Select available mapped media. Locked and DRM media cannot be downloaded.',
    'different media error',
    'alter native unavailable media failure'
  )
)

profileCases['C/native-Fansly-transfer-adapter'] = (mutant) =>
  profileCases['C/native-profile-inventory-map-save-download'](mutant, true, true)
profileMutations.push(
  mutation(
    'C/native-Fansly-transfer-adapter',
    `${base}BrowserProfiles.layer.ts`,
    'if (stored !== undefined) stored.downloaded = true;',
    'if (stored !== undefined) stored.downloaded = false;',
    'lose successful media inventory publication'
  )
)
