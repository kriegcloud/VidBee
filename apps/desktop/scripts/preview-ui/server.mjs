import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadConfigFromFile } from 'electron-vite'
import { createServer, normalizePath } from 'vite'
import { showPreview } from './launch.mjs'
import { desktopReader, liveMiddleware } from './live.mjs'
import { makeSamples } from './samples.mjs'

const desktop = resolve(import.meta.dirname, '../..')
const publicUrl = process.env.PORTLESS_URL
const live = process.argv.includes('--live')
if (live && !publicUrl) {
  throw new Error('Live preview requires Portless')
}
const port = publicUrl ? Number(process.env.PORT) : 0
if (publicUrl && !/^http:\/\/[a-z0-9-]+\.vidbeep\.localhost:\d+$/.test(publicUrl)) {
  throw new Error('The preview requires a local Portless address. Try PORTLESS=0 for direct Vite.')
}
if (publicUrl && (!Number.isInteger(port) || port < 1 || port > 65_535)) {
  throw new Error('Portless did not supply a valid renderer port.')
}

// Vite replaces the optimizer directory on a cold start. A second preview or the
// HTTP smoke test must never evict modules that a running tab still needs.
const cacheRoot = resolve(desktop, '../../.cache/preview-ui')
mkdirSync(cacheRoot, { recursive: true })
const cacheDir = publicUrl
  ? resolve(cacheRoot, `portless-${new URL(publicUrl).port}`)
  : mkdtempSync(resolve(cacheRoot, `direct-${process.pid}-`))
if (!publicUrl) {
  process.once('exit', () => rmSync(cacheDir, { recursive: true, force: true }))
  // Vite handles SIGTERM. Ensure normal terminal shutdown also runs the exit cleanup.
  process.on('SIGINT', () => process.exit(130))
  process.on('SIGHUP', () => process.exit(129))
}

// Reuse the desktop aliases, React instance, icons, optimizer and CSS pipeline. Only the
// preview document installs a browser host. The packaged and dev Electron entries stay intact.
const loaded = await loadConfigFromFile(
  { mode: 'development', command: 'serve' },
  resolve(desktop, 'electron.vite.config.ts'),
  desktop
)
const { renderer } = loaded.config
// Vite starts a blob-backed SharedWorker to reconnect the tab after a server restart.
// The response header and the renderer's own meta policy both apply to this document.
const workers = "worker-src 'self' blob:"
// Map only the six fictional download URLs to original silent clips. Vite handles byte
// ranges for seeking. No part of a request is used to construct a filesystem path.
const clips = makeSamples('library').downloads.map((file) => {
  const name = file.type === 'audio' ? 'silence.ogg' : `${file.id}.webm`
  return {
    url: encodeURI(file.filePath),
    asset: `/@fs/${normalizePath(resolve(import.meta.dirname, 'clips', name))}`
  }
})
const preview = {
  name: 'vidbeep-ui-preview',
  configureServer(server) {
    if (live) {
      const reader = desktopReader()
      server.middlewares.use(liveMiddleware(publicUrl, reader.call))
      server.httpServer.once('close', () => void reader.close())
    }
    server.middlewares.use((request, _response, next) => {
      const clip = clips.find(({ url }) => url === request.url)
      if (clip) {
        request.url = clip.asset
      }
      next()
    })
  },
  transformIndexHtml: {
    order: 'pre',
    handler(html) {
      return {
        html: html.replace("default-src 'self';", `default-src 'self'; ${workers};`),
        tags: [
          ...(live
            ? [
                {
                  tag: 'meta',
                  attrs: { name: 'vidbeep-live', content: 'read-only' },
                  injectTo: 'head-prepend'
                }
              ]
            : []),
          { tag: 'link', attrs: { rel: 'icon', href: '/app-icon.png' }, injectTo: 'head' },
          {
            tag: 'script',
            attrs: {
              type: 'module',
              src: `/@fs/${normalizePath(resolve(import.meta.dirname, 'browser.mjs'))}`
            },
            injectTo: 'head'
          }
        ]
      }
    }
  }
}
const server = await createServer({
  configFile: false,
  envDir: false,
  envPrefix: [],
  clearScreen: false,
  root: resolve(desktop, 'src/renderer'),
  cacheDir,
  resolve: renderer.resolve,
  optimizeDeps: renderer.optimizeDeps,
  legacy: renderer.legacy,
  plugins: [...renderer.plugins, preview],
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    cors: false,
    headers: {
      ...(live && { 'X-VidBeep-Live': 'read-only' }),
      'X-VidBeep-Preview': publicUrl ?? 'direct',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': [
        "default-src 'self'",
        "script-src 'self' 'unsafe-eval' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' data: blob:",
        "connect-src 'self' data: blob:",
        workers,
        "object-src 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
        "base-uri 'none'"
      ].join('; ')
    }
  }
})
await server.listen()
const address = publicUrl ?? server.resolvedUrls.local[0]
showPreview(address, process.argv.includes('--t3'), live)
if (publicUrl) {
  console.log(`  Vite port for T3 agents: ${port}`)
}
