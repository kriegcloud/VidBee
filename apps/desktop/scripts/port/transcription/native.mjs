import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { browserCaptureCdp } from '../golden/browser-capture-cdp.mjs'
import { FIXTURE_IDS } from '../golden/build-fixture.mjs'
import { createClient } from '../golden/client.mjs'
import { auditDns } from '../golden/dns-audit.mjs'

const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const argv = process.argv.slice(2)
const modelTier = 'whisper-base'
const modelTask = '10000000-0000-4000-8000-000000000933'
if (argv[0] === '--worker') {
  const [, display, media, run, build] = argv
  assert.match(display, /^:(9[0-9]|1[012][0-9])$/)
  assert.deepEqual(
    readFileSync('/proc/self/net/dev', 'utf8')
      .trim()
      .split('\n')
      .slice(2)
      .map((line) => line.split(':')[0].trim()),
    ['lo']
  )
  const x = (...args) =>
    spawnSync('xdotool', args, {
      encoding: 'utf8',
      env: { DISPLAY: display, PATH: '/usr/bin:/bin' },
      timeout: 2000
    })
  const visible = () =>
    x('search', '--onlyvisible', '--name', '.').stdout.trim().split('\n').filter(Boolean)
  const cdp = await browserCaptureCdp()
  try {
    const model = await observeModelWait(cdp, run)
    const chooser = await observeChooser(cdp, x, visible, display, media, run, build)
    const visual = await observeVisual(cdp, display, run)
    writeFileSync(
      path.join(run, 'native-receipt.json'),
      `${JSON.stringify({ model, chooser, visual }, null, 2)}\n`,
      { flag: 'wx' }
    )
  } finally {
    cdp.close()
  }
} else {
  await replay()
}

async function observeChooser(cdp, x, visible, display, media, run, build) {
  const evidence = []
  const route = `#/downloads/${FIXTURE_IDS.completed}/transcript`
  await cdp.evaluate(`location.hash = ${JSON.stringify(route)}; void 0`)
  for (let attempt = 0; attempt < 100; attempt++) {
    if (
      (
        await cdp.evaluate(
          `Boolean(document.querySelector('[data-testid="transcript-captions-list"]'))`
        )
      ).result.value
    ) {
      break
    }
    await delay(100)
  }
  const xenv = { DISPLAY: display, PATH: '/usr/bin:/bin' }
  const appImage = spawnSync('import', ['-window', 'root', path.join(run, 'transcript.png')], {
    timeout: 5000,
    env: xenv
  })
  assert.equal(appImage.status, 0, String(appImage.stderr))
  for (const name of ['cancel', 'save', 'reload-and-cancel']) {
    const prior = new Set(visible())
    const input = {
      mode: 'soft',
      sourcePath: media,
      defaultFileName:
        name === 'reload-and-cancel' ? 'native-reload-fixture.mkv' : 'native-fixture.mkv',
      subtitleText: '1\n00:00:00,100 --> 00:00:01,950\nNative save fixture\n'
    }
    const triggered = await cdp.evaluate(`(() => {
        window.laneDialogResult = null
        window.electron.ipcRenderer.invoke('transcript.exportVideo', ${JSON.stringify(input)}).then(
          value => { window.laneDialogResult = value },
          error => { window.laneDialogResult = { message: error.message } }
        )
        return true
      })()`)
    assert.equal(triggered.result.value, true)
    let dialog
    for (let attempt = 0; attempt < 80 && !dialog; attempt++) {
      for (const window of visible()) {
        if (prior.has(window)) {
          continue
        }
        const title = x('getwindowname', window).stdout.trim()
        if (/save/i.test(title)) {
          dialog = { window, title }
          break
        }
      }
      if (!dialog) {
        await delay(100)
      }
    }
    assert(dialog, 'Owned Xvfb native save chooser did not appear')
    const grab = spawnSync(
      'import',
      ['-window', dialog.window, path.join(run, `dialog-${name}.png`)],
      {
        timeout: 5000,
        env: xenv
      }
    )
    assert.equal(grab.status, 0, String(grab.stderr))
    console.log(`Owned chooser ${name}: ${dialog.title}, window ${dialog.window}`)
    await delay(400)
    assert.equal(x('windowfocus', '--sync', dialog.window).status, 0)
    if (name === 'reload-and-cancel') {
      await cdp.evaluate('setTimeout(() => location.reload(), 0); true')
      let replaced = false
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          if (
            (
              await cdp.evaluate(
                'Boolean(window.electron && !Object.hasOwn(window, "laneDialogResult"))'
              )
            ).result.value
          ) {
            replaced = true
            break
          }
        } catch (error) {
          if (!error.message.includes('Execution context')) {
            throw error
          }
        }
        await delay(100)
      }
      assert(replaced, 'Renderer document was not replaced with native chooser open')
      assert(visible().includes(dialog.window), 'Native chooser closed on renderer reload')
      assert.equal(x('windowfocus', '--sync', dialog.window).status, 0)
      assert.equal(x('key', '--clearmodifiers', 'Escape').status, 0)
      for (let attempt = 0; attempt < 50 && visible().includes(dialog.window); attempt++) {
        await delay(100)
      }
      assert(!visible().includes(dialog.window), 'Native chooser did not close after Escape')
      assert(!existsSync(path.join(path.dirname(media), 'native-reload-fixture.mkv')))
      evidence.push({ name, dialog: dialog.title, outcome: 'closed without a file' })
      continue
    }
    if (name === 'cancel') {
      assert.equal(x('key', '--clearmodifiers', 'Escape').status, 0)
    } else {
      const geometry = x('getwindowgeometry', '--shell', dialog.window).stdout
      console.log(geometry)
      const width = Number(/^WIDTH=(\d+)$/m.exec(geometry)?.[1])
      const height = Number(/^HEIGHT=(\d+)$/m.exec(geometry)?.[1])
      assert(width > 400 && height > 400)
      assert.equal(
        x(
          'mousemove',
          '--window',
          dialog.window,
          String(width - 50),
          String(height - 24),
          'click',
          '1'
        ).status,
        0
      )
    }
    let value
    for (let attempt = 0; attempt < 50; attempt++) {
      value = (await cdp.evaluate('window.laneDialogResult')).result.value
      if (value) {
        break
      }
      await delay(100)
    }
    assert(value, `Native chooser did not respond to ${name}`)
    if (name === 'cancel') {
      assert.deepEqual(value, { status: 'canceled' })
    } else {
      assert.deepEqual(value, {
        path: path.join(path.dirname(media), 'native-fixture.mkv'),
        status: 'saved'
      })
    }
    evidence.push({ name, dialog: dialog.title, outcome: value.status })
  }
  const saved = spawnSync(
    path.join(build, 'resources/resources/ffmpeg/ffprobe'),
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,codec_name',
      '-of',
      'json',
      path.join(path.dirname(media), 'native-fixture.mkv')
    ],
    { encoding: 'utf8', timeout: 5000 }
  )
  assert.equal(saved.status, 0, saved.stderr)
  return { cases: evidence, savedTracks: JSON.parse(saved.stdout).streams }
}

async function observeVisual(cdp, display, run) {
  const route = `#/downloads/${FIXTURE_IDS.completed}/transcript`
  const xenv = { DISPLAY: display, PATH: '/usr/bin:/bin' }
  const grabApp = (name) => {
    const result = spawnSync('import', ['-window', 'root', path.join(run, `${name}.png`)], {
      timeout: 5000,
      env: xenv
    })
    assert.equal(result.status, 0, String(result.stderr))
  }
  const see = async (expression, message) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const observed = await cdp.evaluate(expression)
      if (observed.result.value === true) {
        return
      }
      await delay(100)
    }
    assert.fail(message)
  }
  await see(
    `Boolean(document.querySelector('#root')?.childElementCount)`,
    'Renderer shell did not initialize'
  )
  let shown = false
  for (let attempt = 0; attempt < 120; attempt++) {
    const state = await cdp.evaluate(`(() => {
        if (document.querySelector('[data-testid="transcript-captions-list"]')) return true
        if (location.hash !== ${JSON.stringify(route)}) location.hash = ${JSON.stringify(route)}
        return false
      })()`)
    if (state.result.value === true) {
      shown = true
      break
    }
    await delay(100)
  }
  assert(shown, 'Transcript route was not visible')
  await see(`Boolean(document.querySelector('video'))`, 'Video player was not visible')
  grabApp('transcript')
  await cdp.evaluate(
    `document.querySelector('[data-testid="transcript-bilingual-toggle"]').click()`
  )
  await see(
    `Boolean(document.querySelector('[data-testid="transcript-secondary-caption"]'))`,
    'Bilingual caption was not visible'
  )
  grabApp('transcript-bilingual')
  await cdp.evaluate(
    `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Export').click()`
  )
  await see(
    `Boolean(document.querySelector('[data-testid="transcript-export-action"]'))`,
    'Export preview was not visible'
  )
  await delay(350)
  grabApp('transcript-export')
  await cdp.evaluate(
    `document.querySelector('[data-testid="transcript-export-action"]').closest('[role="dialog"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`
  )
  await see(
    `!document.querySelector('[data-testid="transcript-export-action"]')`,
    'Export preview did not close'
  )
  return { transcriptRoute: true, videoPlayer: true, bilingualCaption: true, exportPreview: true }
}

async function replay() {
  assert.equal(
    argv.length,
    2,
    'Usage: node native.mjs <linux-unpacked> <packaged receipt directory>'
  )
  const [build, previous] = argv.map((arg) => path.resolve(arg))
  const expected = readJson(new URL('./native.expected.json', import.meta.url))
  const packaged = readJson(path.join(previous, 'build-receipt.json'))
  assert.equal(packaged.exit, 0)
  assert.equal(packaged.node, process.version)
  assert.equal(expected.node, process.version)
  assert.equal(packaged.revision, expected.revision)
  assert.deepEqual(
    packaged.input,
    expected.input,
    'Native fixture seed uses different packaged inputs'
  )
  const hashes = () =>
    Object.fromEntries(
      Object.keys(expected.input).map((file) => [
        file,
        createHash('sha256')
          .update(readFileSync(path.join(build, file)))
          .digest('hex')
      ])
    )
  assert.deepEqual(hashes(), expected.input)
  const base = path.join(root, '.cache/asr-goldens')
  const work = mkdtempSync(path.join(base, 'nativeB-'))
  const wrapper = path.join(work, 'launcher')
  const run = path.join(work, 'run')
  const seed = path.join(work, 'seed')
  const output = path.join(work, 'exports')
  mkdirSync(wrapper)
  mkdirSync(output)
  cpSync(path.join(previous, 'export-seed'), seed, { recursive: true })
  const media = path.join(output, 'synthetic.mp4')
  const source = path.join(previous, 'export-files/synthetic.mp4')
  copyFileSync(source, media)
  // The seeded video's synthetic skill outputs can move it into a managed folder.
  // Use an independent fixture for the explicit native export request.
  const chooserSource = path.join(output, 'chooser-source.mp4')
  copyFileSync(source, chooserSource)
  writeFileSync(
    path.join(output, 'synthetic.es.srt'),
    '1\n00:00:00,000 --> 00:00:08,000\nSubtítulo sintético de prueba\n'
  )
  const db = new DatabaseSync(path.join(seed, 'vidbee.db'))
  try {
    const now = Date.now()
    db.prepare(
      "UPDATE tasks SET status='cancelled', next_retry_at=NULL WHERE kind<>'model-download' AND status IN ('queued','running','processing','paused','retry-scheduled')"
    ).run()
    assert.equal(
      Number(
        db
          .prepare("UPDATE tasks SET output_json=json_set(output_json, '$.filePath', ?) WHERE id=?")
          .run(media, FIXTURE_IDS.completed).changes
      ),
      1
    )
    assert.equal(
      Number(
        db
          .prepare('UPDATE transcripts SET source_file_path=? WHERE id=?')
          .run(media, FIXTURE_IDS.transcript).changes
      ),
      1
    )
    db.prepare(`INSERT INTO tasks
      (id, kind, status, prev_status, entered_status_at, priority, group_key, attempt,
       max_attempts, next_retry_at, created_at, updated_at, input_json)
      VALUES (?, 'model-download', 'retry-scheduled', 'failed', ?, 0, 'model-download', 1, 3,
       ?, ?, ?, ?)`).run(
      modelTask,
      now,
      now + 600_000,
      now,
      now,
      JSON.stringify({
        kind: 'model-download',
        url: `asr:${modelTier}`,
        title: 'Fixture pending model',
        options: { asrTier: modelTier }
      })
    )
  } finally {
    db.close()
  }
  const config = JSON.parse(readFileSync(path.join(seed, 'config.json'), 'utf8'))
  config.downloadPath = output
  writeFileSync(path.join(seed, 'config.json'), JSON.stringify(config))
  writeFileSync(path.join(wrapper, 'target'), `${path.join(build, 'vidbee')}\n`)
  writeFileSync(
    path.join(wrapper, 'vidbee'),
    [
      '#!/usr/bin/env bash',
      'set -eu',
      'args=()',
      'for arg in "$@"; do',
      '  if [[ "$arg" == --ozone-platform=headless ]]; then arg=--ozone-platform=x11; fi',
      '  args+=("$arg")',
      'done',
      `target=$(cat -- "\${BASH_SOURCE[0]%/*}/target")`,
      `exec "$target" "\${args[@]}"`,
      ''
    ].join('\n'),
    { mode: 0o700 }
  )
  const port = path.join(root, 'apps/desktop/scripts/port')
  const screen = path.join(work, 'display.sh')
  const displayScript = readFileSync(path.join(port, 'golden/browser-capture-display.sh'), 'utf8')
  assert(displayScript.includes('1280x800x24'))
  writeFileSync(screen, displayScript.replace('1280x800x24', '1920x1200x24'))
  const launcher = spawn(
    'bash',
    [path.join(port, 'offline-launch.sh'), wrapper, run, '160', seed, '', screen],
    { stdio: 'inherit' }
  )
  const ended = new Promise((resolve) => launcher.once('close', resolve))
  console.log('Owned native dialog work:', work)
  try {
    let namespace
    let display
    for (let attempt = 0; attempt < 300; attempt++) {
      assert.equal(launcher.exitCode, null, 'Offline X11 launcher exited')
      try {
        const candidate = readFileSync(path.join(run, 'namespace.pid'), 'utf8').trim()
        const appPid = readFileSync(path.join(run, 'app.pid'), 'utf8').trim()
        const args = readFileSync(`/proc/${appPid}/cmdline`, 'utf8').split('\0')
        if (
          !(
            args.includes(`--user-data-dir=${run}/userdata`) &&
            args.includes('--ozone-platform=x11')
          )
        ) {
          await delay(100)
          continue
        }
        assert.notEqual(readlinkSync(`/proc/${appPid}/ns/net`), readlinkSync('/proc/self/ns/net'))
        const env = readFileSync(`/proc/${appPid}/environ`, 'utf8').split('\0')
        display = env.find((entry) => entry.startsWith('DISPLAY='))?.slice('DISPLAY='.length)
        assert.match(display, /^:(9[0-9]|1[012][0-9])$/)
        if (readFileSync(path.join(run, 'mcp.json')).length) {
          namespace = candidate
          break
        }
      } catch (error) {
        if (error.code !== 'ENOENT') {
          throw error
        }
      }
      await delay(100)
    }
    assert(namespace)
    const result = spawnSync(
      'nsenter',
      [
        '-t',
        namespace,
        '-U',
        '-n',
        '--preserve-credentials',
        process.execPath,
        fileURLToPath(import.meta.url),
        '--worker',
        display,
        chooserSource,
        run,
        build
      ],
      { stdio: 'inherit', timeout: 105_000 }
    )
    assert.equal(result.status, 0, result.error?.message)
  } finally {
    launcher.kill('SIGTERM')
    await ended
  }
  await auditDns(work, ['run'])
  assert.deepEqual(hashes(), expected.input)
  assert.deepEqual(readJson(path.join(run, 'native-receipt.json')), expected.observed)
  console.log(`PASS packaged pending model, native chooser and headed visuals: ${work}`)
}

async function observeModelWait(cdp, run) {
  const client = createClient(run)
  async function evaluate(expression) {
    const result = await cdp.evaluate(expression)
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const task = async () => {
    const response = await client.http('POST', '/automation/v1/get', { id: modelTask })
    assert.equal(response.status, 200, JSON.stringify(response))
    return response.body.task
  }
  const startedStatus = (await task()).status
  assert.equal(startedStatus, 'retry-scheduled')
  const invoke = (method) =>
    `window.electron.ipcRenderer.invoke('transcript.${method}', ${JSON.stringify(modelTier)})`
  const start = `(() => {
    window.laneModelState = { state: 'pending' }
    ${invoke('ensureTier')}.then(
      () => { window.laneModelState = { state: 'fulfilled' } },
      error => { window.laneModelState = { state: 'rejected', message: error.message } }
    )
    return true
  })()`
  assert.equal(await evaluate(start), true)
  await delay(150)
  assert.deepEqual(await evaluate('window.laneModelState'), { state: 'pending' })
  await evaluate('setTimeout(() => location.reload(), 0); true')
  let newDocument = false
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      if (await evaluate('Boolean(window.electron && !window.laneModelState)')) {
        newDocument = true
        break
      }
    } catch (error) {
      if (!error.message.includes('Execution context')) {
        throw error
      }
    }
    await delay(100)
  }
  assert(newDocument, 'Renderer did not reload during model wait')
  const afterReload = (await task()).status
  assert.equal(afterReload, 'retry-scheduled')
  assert.equal(await evaluate(start), true)
  await delay(150)
  assert.deepEqual(await evaluate('window.laneModelState'), { state: 'pending' })
  await evaluate(`${invoke('cancelTier')}.then(({ pendingTiers }) => pendingTiers)`)
  const reply = await evaluate('window.laneModelState')
  assert.equal(reply.state, 'rejected')
  assert.match(reply.message, /ASR model download cancelled or paused/)
  const finalTask = await task()
  assert.equal(finalTask.status, 'cancelled')
  return { startedStatus, afterReload, finalStatus: finalTask.status, reply }
}
