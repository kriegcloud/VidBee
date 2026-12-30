import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { build as bundle } from 'esbuild'
import { FileSystemIconLoader } from 'unplugin-icons/loaders'
import Icons from 'unplugin-icons/vite'
import { minifySync, type Plugin } from 'vite'
import { createRendererResolve } from './renderer-react-resolve'
import { thirdPartyLicenses } from './third-party-licenses'

const require = createRequire(import.meta.url)
const lobeIconsDir = join(
  dirname(require.resolve('@lobehub/icons-static-svg/package.json')),
  'icons'
)

const bundledWorkspacePackages = [
  '@modelcontextprotocol/sdk',
  '@octokit/rest',
  'cheerio',
  'microformats-parser',
  'tldts',
  '@vidbee/db',
  '@vidbee/downloader-core',
  '@vidbee/downloader-core-legacy',
  '@vidbee/browser-capture',
  '@vidbee/browser-capture-legacy',
  '@vidbee/i18n',
  '@vidbee/identity',
  '@vidbee/schema',
  '@vidbee/ui',
  '@vidbee/logger',
  '@vidbee/schema',
  '@vidbee/identity',
  '@vidbee/task-queue',
  '@vidbee/task-queue-legacy',
  '@vidbee/subscriptions-core',
  '@vidbee/subscriptions-core-legacy',
  '@vidbee/transcription',
  '@vidbee/transcription-legacy',
  '@earendil-works/pi-ai',
  '@earendil-works/pi-durable',
  '@earendil-works/chord',
  '@earendil-works/pi-agent-core',
  '@earendil-works/pi-telemetry',
  'zod',
  'effect',
  // These import Effect. Left outside, they load a second copy of it from node_modules.
  '@effect/opentelemetry',
  'drizzle-orm'
]
const nativeRuntimeExternals = [
  'electron',
  'better-sqlite3',
  'sherpa-onnx-node',
  'playwright-core'
] as const
const nativeRuntimeExternalMatchers: Array<string | RegExp> = [
  ...nativeRuntimeExternals,
  /^electron\//,
  /^@gotgenes\/pi-permission-system(?:\/|$)/,
  /^@mzwing\/pi-permission-auto-review(?:\/|$)/,
  /^jiti(?:\/|$)/,
  /^sherpa-onnx-/
]

/**
 * Keep Electron, better-sqlite3, and sherpa native addons unbundled.
 * Bundling them rewrites `__dirname` so `.node` files resolve under `out/`.
 * @param {string} id
 * @returns {boolean}
 */
const shouldExternalizeNativeRuntime = (id: string): boolean =>
  nativeRuntimeExternals.some((name) => id === name || id.startsWith(`${name}/`)) ||
  id.startsWith('electron/') ||
  id.startsWith('sherpa-onnx-')

/** Names that scripts/desktop-foundation/renderer-entry.mjs reads in the compiled renderer. */
const rendererHarnessNames = [
  'APP_ICON_SHOW_HOME_CHANNEL',
  'encodeDesktopLog',
  'foundationClients',
  'foundationEvents',
  'getDesktopDocument',
  'import_client',
  'makeDesktopDocument'
]

/** Names the folder that keeps the source maps of one build. */
const buildCommit = (): string => {
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return 'unknown'
  }
}

/** V8 stores a script with one such character as two bytes per character. */
const twoByteCharacter = /[\u0100-\uffff]/
const heapBytes = (code: string): number => code.length * (twoByteCharacter.test(code) ? 2 : 1)

/** Text of mostly Chinese characters is shorter raw than escaped. */
const nonLatinModule = /\/opencc-js\//

/**
 * Drops the comments and escapes other than Latin characters. Lines, names and syntax
 * stay, so stacks remain readable. `thirdPartyLicenses` keeps the licence comments.
 */
const compactScripts = (): Plugin => ({
  name: 'compact-scripts',
  apply: 'build',
  generateBundle: {
    // Rolldown prints a chunk again after renderChunk, without the escapes.
    order: 'post',
    handler(_options, output) {
      for (const item of Object.values(output)) {
        const map = output[`${item.fileName}.map`]
        if (item.type !== 'chunk' || !item.map || map?.type !== 'asset') {
          continue
        }
        const { code, fileName, map: inputMap } = item
        const print = (asciiOnly: boolean) => {
          const result = minifySync(fileName, code, {
            codegen: { asciiOnly, legalComments: 'none', removeWhitespace: false },
            compress: false,
            inputMap,
            mangle: false,
            sourcemap: true
          })
          if (result.errors.length) {
            throw result.errors[0]
          }
          return result
        }
        let result = print(true)
        if (twoByteCharacter.test(code)) {
          const raw = print(false)
          if (heapBytes(raw.code) < heapBytes(result.code)) {
            result = raw
          }
        }
        item.code = `${result.code}//# sourceMappingURL=${basename(map.fileName)}\n`
        map.source = JSON.stringify(result.map)
      }
    }
  }
})

const assertOneByteScripts = (): Plugin => ({
  name: 'assert-one-byte-scripts',
  apply: 'build',
  generateBundle: {
    order: 'post',
    handler(_options, output) {
      for (const item of Object.values(output)) {
        if (
          item.type === 'chunk' &&
          item.code.length > 200_000 &&
          twoByteCharacter.test(item.code) &&
          !item.moduleIds.some((id) => nonLatinModule.test(id))
        ) {
          this.error(`${item.fileName} takes two bytes per character in memory`)
        }
      }
    }
  }
})

export default defineConfig(({ mode }) => {
  const define: Record<string, string> = {
    'import.meta.env.VITE_BUILD_COMMIT': JSON.stringify(buildCommit()),
    'import.meta.env.VITE_CAPTURE_VERSION': JSON.stringify(
      require('../../packages/browser-capture/package.json').version
    )
  }
  const portlessUrl = mode === 'development' ? process.env.PORTLESS_URL : undefined
  if (portlessUrl) {
    define['import.meta.env.VITE_VIDBEE_HOME_URL'] = JSON.stringify(
      portlessUrl.replace('desktop.vidbee.', 'home.vidbee.')
    )
  }
  const rendererResolve = createRendererResolve(import.meta.dirname)
  // The party workers are bundled on their own, so no chunk names their modules.
  const partyWorkerModules: string[] = []
  const compact = () =>
    mode === 'development'
      ? []
      : [thirdPartyLicenses(partyWorkerModules), compactScripts(), assertOneByteScripts()]

  return {
    main: {
      define,
      ssr: {
        external: [...nativeRuntimeExternals]
      },
      build: {
        sourcemap: true,
        rollupOptions: {
          input: {
            // boot.ts takes the single-instance lock, then loads main.js.
            index: resolve(import.meta.dirname, 'src/main/boot.ts'),
            main: resolve(import.meta.dirname, 'src/main/index.ts'),
            'transcription-worker': resolve(
              import.meta.dirname,
              '../../packages/transcription-legacy/src/worker/native-entry.ts'
            ),
            'browser-capture-sidecar': resolve(
              import.meta.dirname,
              '../../packages/browser-capture-legacy/src/sidecar.ts'
            ),
            'speech-worker': resolve(import.meta.dirname, 'src/main/lib/local-speech-worker.ts'),
            'clear-voice-worker': resolve(
              import.meta.dirname,
              'src/main/lib/legacy/ClearVoiceWorker.entry.ts'
            )
          },
          output: {
            format: 'cjs',
            entryFileNames: '[name].js',
            // Runtime helpers resolve preload and worker paths relative to the main output directory.
            chunkFileNames: '[name]-[hash].js'
          },
          external: nativeRuntimeExternalMatchers
        },
        externalizeDeps: {
          exclude: bundledWorkspacePackages
        }
      },
      plugins: [
        {
          // Node workers resolve their dependencies outside app.asar. Bundle each
          // entry on its own so neither imports Electron or shared main chunks.
          name: 'bundle-party-workers',
          async generateBundle() {
            for (const [name, entry] of Object.entries({
              'party-files-worker': 'src/main/lib/parties/PartyFilesWorker.entry.ts',
              'party-participant-worker': 'src/main/lib/legacy/PartyParticipantWorker.entry.ts',
              'party-change-worker': 'src/main/lib/legacy/PartyChangeWorker.entry.ts'
            })) {
              const result = await bundle({
                absWorkingDir: import.meta.dirname,
                entryPoints: [entry],
                bundle: true,
                platform: 'node',
                format: 'cjs',
                external: [...nativeRuntimeExternals],
                metafile: true,
                write: false
              })
              for (const file of Object.keys(result.metafile.inputs)) {
                const path = resolve(import.meta.dirname, file)
                partyWorkerModules.push(path)
                this.addWatchFile(path)
              }
              for (const output of Object.values(result.metafile.outputs)) {
                if (
                  output.imports.some(
                    ({ path }) =>
                      !(
                        path.startsWith('node:') ||
                        (name === 'party-change-worker' && path === 'better-sqlite3')
                      )
                  )
                ) {
                  throw new Error(`Unexpected runtime dependency in ${name}`)
                }
              }
              this.emitFile({
                type: 'asset',
                fileName: `${name}.js`,
                source: result.outputFiles[0].contents
              })
            }
          }
        },
        {
          // @vidbee/i18n reads every language but English from this folder on first use.
          name: 'emit-locale-files',
          generateBundle(_options, bundle) {
            const locales = resolve(import.meta.dirname, '../../packages/i18n/src/locales')
            const texts = resolve(locales, '../resources.ts')
            for (const item of Object.values(bundle)) {
              if (
                item.type === 'chunk' &&
                item.fileName.includes('/') &&
                item.moduleIds.includes(texts)
              ) {
                throw new Error(`${item.fileName} would not find the locales folder beside main.js`)
              }
            }
            for (const file of readdirSync(locales)) {
              if (file !== 'en.json') {
                const locale = JSON.parse(readFileSync(join(locales, file), 'utf8'))
                this.emitFile({
                  type: 'asset',
                  fileName: `locales/${file}`,
                  source: JSON.stringify(locale)
                })
              }
            }
          }
        },
        {
          name: 'externalize-native-runtime',
          enforce: 'pre',
          resolveId(id) {
            if (shouldExternalizeNativeRuntime(id)) {
              return { external: true, id }
            }
            return null
          }
        },
        {
          name: 'assert-native-worker-isolation',
          generateBundle(_options, bundle) {
            const [entry, main] = ['index.js', 'main.js'].map((fileName) =>
              Object.values(bundle).find(
                (item) => item.type === 'chunk' && item.fileName === fileName
              )
            )
            if (!(entry && main)) {
              throw new Error('main process bundle must emit index.js and main.js')
            }
            const loadedAtStart = new Set<string>()
            // index.js only takes the single-instance lock and then loads main.js.
            const pending = ['index.js', 'main.js']
            let startCode = ''
            while (pending.length) {
              const file = pending.pop()
              if (!file || loadedAtStart.has(file)) {
                continue
              }
              loadedAtStart.add(file)
              const chunk = bundle[file]
              if (chunk?.type === 'chunk') {
                pending.push(...chunk.imports)
                startCode += chunk.code
              }
            }
            // One Effect copy, and no tracing SDK while tracing is off.
            const unwanted = [...loadedAtStart].find((file) =>
              /^(?:effect|drizzle-orm|@effect\/[^/]+|@opentelemetry\/[^/]+)(?:\/|$)/.test(file)
            )
            if (unwanted) {
              throw new Error(`main process must not load ${unwanted} from node_modules at start`)
            }
            if (
              startCode.includes('getElectronPath') ||
              startCode.includes('npx install-electron') ||
              startCode.includes('better_sqlite3.node')
            ) {
              throw new Error(
                'main process must not bundle electron or better-sqlite3; keep them on rollupOptions.external'
              )
            }
            for (const name of ['transcription-worker', 'speech-worker', 'clear-voice-worker']) {
              const worker = Object.values(bundle).find(
                (item) =>
                  item.type === 'chunk' &&
                  (item.fileName === `${name}.js` || item.fileName === `${name}.mjs`)
              )
              const code = worker && 'code' in worker ? worker.code : ''
              if (!code) {
                throw new Error(`${name} bundle is missing`)
              }
              if (
                /require\("\.\/(?:index|main)\.js"\)/.test(code) ||
                code.includes('@electron-toolkit/utils')
              ) {
                throw new Error(
                  `${name} must not load Electron main; keep it on rollupOptions.input, not lib.entry`
                )
              }
            }
          }
        },
        ...compact()
      ],
      resolve: {
        alias: {
          '@main': resolve(import.meta.dirname, 'src/main'),
          '@shared': resolve(import.meta.dirname, 'src/shared')
        }
      },
      assetsInclude: ['**/*.png', '**/*.ico', '**/*.icns'],
      publicDir: false
    },
    preload: {
      define,
      build: {
        sourcemap: true,
        externalizeDeps: {
          exclude: bundledWorkspacePackages
        }
      },
      plugins: compact()
    },
    renderer: {
      server: portlessUrl
        ? { host: '127.0.0.1', port: Number(process.env.PORT), strictPort: true }
        : undefined,
      base: './',
      define,
      build: {
        sourcemap: true,
        minify: 'oxc',
        cssMinify: false,
        rollupOptions: {
          output: {
            keepNames: true,
            minify: {
              compress: true,
              codegen: { asciiOnly: true },
              mangle: { reserved: rendererHarnessNames }
            },
            comments: { legal: true }
          }
        }
      },
      legacy: {
        inconsistentCjsInterop: true
      },
      optimizeDeps: {
        exclude: [
          '@vidbee/downloader-core',
          '@vidbee/downloader-core-legacy',
          '@vidbee/downloader-core-legacy/fansly-profile',
          '@vidbee/downloader-core-legacy/onlyfans-profile',
          '@vidbee/downloader-core-legacy/social-media',
          '@vidbee/downloader-core/browser-cookies-setting',
          '@vidbee/downloader-core/cookie-setup',
          '@vidbee/downloader-core/filename-style',
          '@vidbee/downloader-core/format-preferences',
          'katex'
        ],
        include: [
          'react',
          'react-dom',
          'react/jsx-runtime',
          '@videojs/react',
          'streamdown',
          '@streamdown/code',
          '@streamdown/math',
          '@streamdown/cjk',
          '@shadcn/react/message-scroller'
        ]
      },
      resolve: rendererResolve,
      plugins: [
        {
          name: 'verify-transcript-renderer-imports',
          apply: 'build',
          generateBundle(_options, bundle) {
            const report = process.env.VIDBEE_TRANSCRIPT_BUNDLE_REPORT
            if (!report) {
              return
            }
            const root = resolve(import.meta.dirname, '../..')
            const inventory: {
              files: Array<{ file: string; capability: string; partition: string }>
            } = JSON.parse(readFileSync(join(import.meta.dirname, 'port-units.json'), 'utf8'))
            const owners = new Map(inventory.files.map((row) => [row.file, row]))
            const included = new Set(
              Object.values(bundle).flatMap((chunk) =>
                chunk.type === 'chunk' ? Object.keys(chunk.modules) : []
              )
            )
            const required = [
              'pages/Transcript.tsx',
              'components/settings/AsrModelPicker.tsx',
              'components/settings/CloudTranscriptionSettings.tsx',
              'components/transcript/TranscriptSidePanel.tsx',
              'components/transcript/TranscriptCaptionsPane.tsx',
              'runtime/TranscriptBinding.entry.ts',
              'runtime/TranscriptClient.service.ts',
              'store/Transcript.atoms.ts',
              'store/TranscriptModels.atoms.ts'
            ]
            const roots = [...included].filter((id) => {
              const file = relative(root, id)
              const owner = owners.get(file)
              return (
                file.startsWith('apps/desktop/src/renderer/') &&
                owner?.partition === 'strict' &&
                (owner.capability === '9.3-transcription' ||
                  required.includes(relative(resolve(import.meta.dirname, 'src/renderer/src'), id)))
              )
            })
            for (const file of required) {
              const id = resolve(import.meta.dirname, 'src/renderer/src', file)
              if (!roots.includes(id)) {
                this.error(`The packaged renderer omitted the strict transcript root ${file}`)
              }
            }
            const checked = new Set<string>()
            const pending = [...roots]
            while (pending.length) {
              const id = pending.pop()
              if (!id || checked.has(id)) {
                continue
              }
              checked.add(id)
              const file = relative(root, id)
              if (
                file.startsWith('apps/desktop/src/main/') ||
                owners.get(file)?.partition === 'legacy' ||
                /(?:^|\/)(?:legacy|[^/]+-legacy)(?:\/|$)/.test(file) ||
                /^packages\/(?!transcription\/|task-queue\/|identity\/|schema\/|i18n\/|downloader-core\/|logger\/|ui\/|subscriptions-core\/|browser-capture\/)/.test(
                  file
                )
              ) {
                this.error(`Strict transcript renderer imports ${file}`)
              }
              const info = this.getModuleInfo(id)
              if (info) {
                pending.push(
                  ...[...info.importedIds, ...info.dynamicallyImportedIds].filter((next) =>
                    included.has(next)
                  )
                )
              }
            }
            writeFileSync(
              report,
              JSON.stringify(
                {
                  roots: roots.map((id) => relative(root, id)).sort(),
                  workspaceModules: [...checked]
                    .map((id) => relative(root, id))
                    .filter((file) => file.startsWith('apps/') || file.startsWith('packages/'))
                    .sort()
                },
                null,
                2
              ),
              { flag: 'wx' }
            )
          }
        },
        {
          // Packaging deletes the maps under out/. Logged stacks of the minified
          // renderer need them, so a copy stays beside the packages.
          name: 'archive-renderer-maps',
          apply: 'build',
          writeBundle(_options, bundle) {
            const directory = join(import.meta.dirname, 'dist/renderer-maps', buildCommit())
            mkdirSync(directory, { recursive: true })
            for (const item of Object.values(bundle)) {
              if (item.type === 'asset' && item.fileName.endsWith('.js.map')) {
                writeFileSync(
                  join(directory, `${basename(item.fileName)}.gz`),
                  gzipSync(item.source)
                )
              }
            }
          }
        },
        {
          name: 'dev-csp-inline-scripts',
          transformIndexHtml(html) {
            if (mode !== 'development') {
              return html
            }
            return html.replace(
              "script-src 'self' 'unsafe-eval'",
              "script-src 'self' 'unsafe-eval' 'unsafe-inline'"
            )
          }
        },
        react(),
        Icons({
          compiler: 'jsx',
          customCollections: {
            lobehub: FileSystemIconLoader(lobeIconsDir)
          },
          jsx: 'react'
        }),
        tailwindcss(),
        thirdPartyLicenses(),
        // Only the production build escapes the characters that this check looks for.
        mode !== 'development' && assertOneByteScripts()
      ]
    }
  }
})
