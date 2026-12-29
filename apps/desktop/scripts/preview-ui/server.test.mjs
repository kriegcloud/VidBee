import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { assert, it } from '@effect/vitest'
import { pinnedNode } from '../../../../scripts/cli/characterization/pinned-node.mjs'
import { makeSamples } from './samples.mjs'

it('serves the preview host before the app and lets Vite reconnect after a restart', async () => {
  // Use the direct fallback. Running the suite must never register or stop a Portless route.
  const { PORTLESS_URL: _portlessUrl, ...env } = process.env
  const child = spawn(pinnedNode(), [join(import.meta.dirname, 'server.mjs')], {
    env: { ...env, NODE_ENV: 'development' },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  const exited = once(child, 'exit')
  const root = join(import.meta.dirname, '../../../../.cache/preview-ui')
  let privateCache
  const timeout = setTimeout(() => child.kill(), 15_000)
  const lines = createInterface({ input: child.stdout })
  try {
    for await (const line of lines) {
      const address = line.trim()
      if (!address.startsWith('http://127.0.0.1:')) {
        continue
      }
      const response = await fetch(address)
      const html = await response.text()
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('X-VidBeep-Preview'), 'direct')
      // Running this test alongside a named preview must not replace its optimized modules.
      const caches = readdirSync(root).filter((name) => name.startsWith(`direct-${child.pid}-`))
      assert.lengthOf(caches, 1)
      privateCache = join(root, caches[0])
      const policy = response.headers.get('Content-Security-Policy')
      assert.include(policy, "connect-src 'self' data: blob:")
      assert.include(policy, "worker-src 'self' blob:")
      assert.include(html, "worker-src 'self' blob:")
      assert.include(html, '/@vite/client')
      assert.match(html, /preview-ui\/browser\.mjs[\s\S]*\/src\/main\.tsx/)
      // The browser can seek through all samples without touching file: URLs.
      for (const file of makeSamples('library', new URL(address).origin).downloads) {
        const clip = await fetch(file.filePath, { headers: { Range: 'bytes=0-3' } })
        assert.equal(clip.status, 206, file.title)
        const video = file.type === 'video'
        assert.equal(clip.headers.get('Content-Type'), video ? 'video/webm' : 'audio/ogg')
        assert.equal(
          Buffer.from(await clip.arrayBuffer()).toString('hex'),
          video ? '1a45dfa3' : '4f676753'
        )
      }
      return
    }
    assert.fail('The preview stopped before it printed its address.')
  } finally {
    clearTimeout(timeout)
    lines.close()
    child.kill()
    await exited
    if (privateCache) {
      assert.isFalse(existsSync(privateCache))
    }
  }
})
