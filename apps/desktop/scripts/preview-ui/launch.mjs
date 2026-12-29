// Use the locked Portless CLI with Bun. The renderer itself runs on the workspace Node.

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { attempt, mainRef } from '../../../../scripts/repository.mjs'

export const previewCommand = (root, env, node, t3, live = false) => {
  // Don't inherit a tunnel, LAN mode, a fixed app port or a route override from another dev server.
  const clean = Object.fromEntries(
    Object.entries(env).filter(([key]) => key !== 'PORT' && !key.startsWith('PORTLESS'))
  )
  const serve = [node, join(root, 'apps/desktop/scripts/preview-ui/server.mjs')]
  if (live) {
    serve.push('--live')
  }
  if (t3) {
    serve.push('--t3')
  }
  if (env.PORTLESS === '0') {
    if (live) {
      throw new Error('Live mode requires a named Portless preview.')
    }
    return { cmd: serve, env: clean }
  }

  const port = Number(env.PORTLESS_PORT || 1356)
  if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
    throw new Error('Use a PORTLESS_PORT between 1024 and 65535, or set PORTLESS=0.')
  }
  // Keep the name stable across branch changes and distinct even for same-named worktrees.
  const name = basename(root)
    .toLowerCase()
    .replace(/^t3-[a-f0-9-]+$/, 't3')
  const prefix =
    name
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 32)
      .replace(/^-|-$/g, '') || 'ui'
  const label = `${prefix}-${createHash('sha256').update(root).digest('hex').slice(0, 8)}`
  return {
    address: `http://${label}.vidbeep.localhost:${port}`,
    // Run the pinned CLI directly so a nested package runner cannot reload a .env file.
    cmd: [
      'bun',
      '--no-env-file',
      join(root, 'node_modules/portless/dist/cli.js'),
      'run',
      '--name',
      'vidbeep',
      '--prefix',
      label,
      ...serve
    ],
    env: {
      ...clean,
      PORTLESS_STATE_DIR: join(homedir(), '.cache', 'vidbeep-ui', `portless-${port}`),
      PORTLESS_PORT: String(port),
      PORTLESS_HTTPS: '0',
      PORTLESS_LAN: '0',
      PORTLESS_SYNC_HOSTS: '0'
    }
  }
}

// Resolve the named route through the loopback proxy, even on hosts without wildcard DNS.
// Only reuse this worktree's preview. Portless handles all other collisions without --force.
export async function previewIsRunning(address, live = false) {
  const { host, port } = new URL(address)
  try {
    const response = await fetch(`http://127.0.0.1:${port}`, {
      method: 'HEAD',
      headers: { Host: host },
      redirect: 'manual',
      signal: AbortSignal.timeout(1000)
    })
    return (
      response.ok &&
      response.headers.get('X-VidBeep-Preview') === address &&
      response.headers.has('X-VidBeep-Live') === live
    )
  } catch {
    return false
  }
}

export function showPreview(address, t3, live = false) {
  console.log(
    live ? 'VidBeep UI preview · read-only Live available' : 'VidBeep UI preview · sample data only'
  )
  console.log(`  ${address}`)
  if (!(t3 && process.env.T3CODE_THREAD_ID)) {
    return
  }
  // T3's static previewUrl would point every worktree at the same checkout.
  const open = spawn('t3', ['browser', 'open', address], { stdio: 'inherit' })
  open.on('error', (error) => console.warn('Open the preview address in T3.', error.message))
  open.on('exit', (code) => {
    if (code !== 0) {
      console.warn('Open the preview address above in the T3 browser panel.')
    }
  })
}

if (import.meta.main) {
  const { which, sleep, spawn: startPreview } = await import('bun')
  const { values } = parseArgs({ options: { live: { type: 'boolean' }, t3: { type: 'boolean' } } })
  const root = resolve(import.meta.dirname, '../../../..')
  const main = mainRef(root)
  if (main) {
    const behind = attempt('git', ['rev-list', '--count', `HEAD..${main}`], root)
    if (Number(behind)) {
      console.warn(
        'Preview is behind fetched main by ' +
          behind +
          ' commits. Use bun run preview:sync on a clean merged branch.'
      )
    }
  }
  const node = which('node')
  if (!node) {
    throw new Error('Install the Node version in .node-version to preview the renderer.')
  }
  const { address, cmd, env } = previewCommand(root, process.env, node, values.t3, values.live)
  if (address && (await previewIsRunning(address, values.live))) {
    console.log('Reusing the running preview for this checkout.')
    showPreview(address, values.t3, values.live)
  } else {
    let child
    let stopping = false
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.once(signal, () => {
        stopping = true
        child?.kill(signal)
      })
    }
    for (let retries = 0; !stopping; retries++) {
      child = startPreview({ cmd, env, cwd: root, stdio: ['inherit', 'inherit', 'inherit'] })
      const code = await child.exited
      child = undefined
      process.exitCode = code
      if (!values.live || stopping || [0, 129, 130, 143].includes(code) || retries >= 3) {
        break
      }
      console.warn('Live preview stopped unexpectedly. Retrying…')
      await sleep(1000 * 2 ** retries)
      if (await previewIsRunning(address, true)) {
        process.exitCode = 0
        break
      }
      // Reconnect the existing tab without opening another one.
      if (cmd.at(-1) === '--t3') {
        cmd.pop()
      }
    }
  }
}
