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
import {
  installBindingTrace,
  readBindingTrace,
  removeBindingTrace
} from '../../../../../scripts/desktop-foundation/binding-observe.mjs'
import { connectMainInspector } from '../../../../../scripts/desktop-foundation/inspector.mjs'
import { browserCaptureCdp } from '../golden/browser-capture-cdp.mjs'
import { FIXTURE_IDS } from '../golden/build-fixture.mjs'
import { createClient } from '../golden/client.mjs'
import { auditDns } from '../golden/dns-audit.mjs'
import { verifyTranscriptionModels } from '../golden/transcription-models.mjs'
import {
  fingerprintReplaySeed,
  readCandidateArtifact,
  sha256,
  verifyCandidateArtifact
} from './candidate-artifact.mjs'

const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const cliEntry = path.join(root, 'apps/cli/dist/index.mjs')
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const argv = process.argv.slice(2)
const modelTier = 'whisper-base'
const modelTask = '10000000-0000-4000-8000-000000000933'
const typedModelTier = 'balanced'
const typedModelTask = '10000000-0000-4000-8000-000000000934'
const transcriptMounted = ` && document.querySelector('[data-testid="transcript-captions-list"]')`
if (argv[0] === '--worker') {
  const [, display, media, run, build, mode] = argv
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
    const { visual, appearance } = await observeVisual(cdp, x, display, run)
    writeFileSync(
      path.join(run, 'native-receipt.json'),
      `${JSON.stringify({ model, chooser, visual, appearance }, null, 2)}\n`,
      { flag: 'wx' }
    )
    if (mode === '--candidate') {
      await observeTypedNative(cdp, x, visible, display, media, run, build)
    }
  } finally {
    cdp.close()
  }
} else {
  await replay()
}

async function observeChooser(cdp, x, visible, display, media, run, build, typed = false) {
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
  if (!typed) {
    const appImage = spawnSync('import', ['-window', 'root', path.join(run, 'transcript.png')], {
      timeout: 5000,
      env: xenv
    })
    assert.equal(appImage.status, 0, String(appImage.stderr))
  }
  const filePrefix = typed ? 'typed-native' : 'native'
  const cases = typed ? ['reload-and-cancel', 'cancel'] : ['cancel', 'save', 'reload-and-cancel']
  for (const name of cases) {
    const prior = new Set(visible())
    const input = {
      mode: 'soft',
      sourcePath: media,
      defaultFileName:
        name === 'reload-and-cancel'
          ? `${filePrefix}-reload-fixture.mkv`
          : `${filePrefix}-fixture.mkv`,
      subtitleText: '1\n00:00:00,100 --> 00:00:01,950\nNative save fixture\n'
    }
    const invocation = typed
      ? selectedTranscript('exportVideo', input)
      : `window.electron.ipcRenderer.invoke('transcript.exportVideo', ${JSON.stringify(input)})`
    const triggered = await cdp.evaluate(`(() => {
        window.laneDialogResult = null
        void ${invocation}.then(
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
      ['-window', dialog.window, path.join(run, `${typed ? 'typed-' : ''}dialog-${name}.png`)],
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
                `Boolean(window.electron && !Object.hasOwn(window, "laneDialogResult")${typed ? transcriptMounted : ''})`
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
      assert(!existsSync(path.join(path.dirname(media), input.defaultFileName)))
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
      assert(!existsSync(path.join(path.dirname(media), input.defaultFileName)))
    } else {
      assert.deepEqual(value, {
        path: path.join(path.dirname(media), 'native-fixture.mkv'),
        status: 'saved'
      })
    }
    evidence.push({ name, dialog: dialog.title, outcome: value.status })
  }
  if (typed) {
    return { cases: evidence }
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

// Runs in the packaged renderer and borrows the same module instance the app mounts.
async function invokeSelectedTranscript(method, input) {
  const entry = document.querySelector('script[type="module"][src]')?.src
  if (!entry) {
    throw new Error('Packaged renderer module URL is missing')
  }
  const response = await fetch(entry)
  if (!response.ok) {
    throw new Error('Packaged renderer module could not be read')
  }
  const imports = (await response.text()).matchAll(
    /import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g
  )
  for (const [, names, source] of imports) {
    const imported = names.match(/(?:^|,)\s*([\w$]+)\s+as\s+transcriptActions\s*(?:,|$)/)
    if (imported) {
      const module = await import(new URL(source, entry).href)
      return module[imported[1]]()[method](input)
    }
  }
  throw new Error('Packaged renderer did not import the transcript action supplier')
}

function selectedTranscript(method, input) {
  return `(${invokeSelectedTranscript.toString()})(${JSON.stringify(method)}, ${JSON.stringify(input)})`
}

async function observeTypedNative(cdp, x, visible, display, media, run, build) {
  const pid = readFileSync(path.join(run, 'app.pid'), 'utf8').trim()
  assert.match(pid, /^[1-9][0-9]*$/)
  assert.equal(readlinkSync(`/proc/${pid}/ns/net`), readlinkSync('/proc/self/ns/net'))
  assert.equal(readlinkSync(`/proc/${pid}/exe`), path.join(build, 'vidbee'))
  assert(
    readFileSync(`/proc/${pid}/cmdline`, 'utf8')
      .split('\0')
      .includes(`--user-data-dir=${run}/userdata`)
  )
  const main = await connectMainInspector(pid)
  try {
    assert.equal(await installBindingTrace(main), 1)
    const model = await observeModelWait(cdp, run, true)
    const chooser = await observeChooser(cdp, x, visible, display, media, run, build, true)
    const trace = await readBindingTrace(main)
    const procedures = ['Transcript.EnsureTier', 'Transcript.CancelTier', 'Transcript.ExportVideo']
    const requests = trace
      .filter((event) => event.kind === 'send' && procedures.includes(event.frame?.procedure))
      .map((event) => ({ procedure: event.frame.procedure, session: event.frame.session }))
    assert.deepEqual(
      requests.map((request) => request.procedure),
      [
        'Transcript.EnsureTier',
        'Transcript.EnsureTier',
        'Transcript.CancelTier',
        'Transcript.ExportVideo',
        'Transcript.ExportVideo'
      ]
    )
    const [beforeModelReload, afterModelReload, cancel, beforeChooserReload, afterChooserReload] =
      requests.map((request) => request.session)
    for (const session of requests.map((request) => request.session)) {
      assert.match(session, /^\d+\/\d+$/)
    }
    assert.notEqual(beforeModelReload, afterModelReload)
    assert.equal(afterModelReload, cancel)
    assert.equal(cancel, beforeChooserReload)
    assert.notEqual(beforeChooserReload, afterChooserReload)
    assert(
      !trace.some(
        (event) =>
          event.kind === 'invoke' &&
          ['transcript.ensureTier', 'transcript.cancelTier', 'transcript.exportVideo'].includes(
            event.channel
          )
      ),
      'Typed native case fell back to a retained invocation'
    )
    writeFileSync(
      path.join(run, 'typed-native-receipt.json'),
      `${JSON.stringify({ model, chooser, requests }, null, 2)}\n`,
      { flag: 'wx' }
    )
    console.log(`PASS packaged typed model wait and native chooser across renderer reload: ${run}`)
  } finally {
    try {
      await removeBindingTrace(main)
    } finally {
      main.close()
    }
  }
}

// Runs in the packaged renderer, with CSS, clipping and stacking resolved by Chromium.
async function visibleAppearance(selector, hideTarget) {
  const target = document.querySelector(selector)
  if (!target || document.visibilityState !== 'visible' || !document.hasFocus()) {
    return null
  }
  const display = target.style.getPropertyValue('display')
  const displayPriority = target.style.getPropertyPriority('display')
  try {
    if (hideTarget) {
      target.style.setProperty('display', 'none', 'important')
    }
    if (!target.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
      return null
    }
    const bounds = target.getBoundingClientRect()
    const left = Math.max(0, bounds.left)
    const top = Math.max(0, bounds.top)
    const right = Math.min(innerWidth, bounds.right)
    const bottom = Math.min(innerHeight, bounds.bottom)
    if (right <= left || bottom <= top) {
      return null
    }
    // A media skin can paint its controls over the video and set pointer-events
    // to none on the video itself. Check clipping geometrically in that case.
    const style = getComputedStyle(target)
    const hitStack = document.elementsFromPoint((left + right) / 2, (top + bottom) / 2)
    const video = target instanceof HTMLVideoElement
    if (!(video || target.contains(hitStack[0]))) {
      return null
    }
    if (video) {
      if (!target.videoWidth) {
        return null
      }
      const onScreen = await new Promise((resolve) => {
        const observer = new IntersectionObserver(([entry]) => {
          observer.disconnect()
          resolve(entry.isIntersecting && entry.intersectionRatio >= 0.5)
        })
        observer.observe(target)
      })
      if (!onScreen) {
        return null
      }
    }
    return {
      tag: target.localName,
      size: [bounds.width, bounds.height].map((length) => Math.round(length / 16) * 16),
      foreground: style.color,
      background: style.backgroundColor,
      font: [style.fontSize, style.fontWeight],
      text: target.innerText.trim().replace(/\s+/g, ' ').slice(0, 120),
      ...(video ? { mediaSize: [target.videoWidth, target.videoHeight], fit: style.objectFit } : {})
    }
  } finally {
    if (hideTarget) {
      target.style.setProperty('display', display, displayPriority)
    }
  }
}

async function observeVisual(cdp, x, display, run) {
  const route = `#/downloads/${FIXTURE_IDS.completed}/transcript`
  const captions = '[data-testid="transcript-captions-list"]'
  const bilingual = '[data-testid="transcript-secondary-caption"]'
  const action = '[data-testid="transcript-export-action"]'
  const preview = '[role="dialog"] pre'
  const xenv = { DISPLAY: display, PATH: '/usr/bin:/bin' }
  const grabApp = (name) => {
    const result = spawnSync('import', ['-window', 'root', path.join(run, `${name}.png`)], {
      timeout: 5000,
      env: xenv
    })
    assert.equal(result.status, 0, String(result.stderr))
  }
  const evaluate = async (expression) => {
    const result = await cdp.evaluate(expression)
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const see = async (expression, message) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const observed = await evaluate(expression)
      if (observed) {
        return observed
      }
      await delay(100)
    }
    assert.fail(message)
  }
  await see(
    'document.title && document.querySelector("#root")?.childElementCount && document.title',
    'Renderer shell did not initialize'
  )
  const title = await evaluate('document.title')
  const windows = x('search', '--onlyvisible', '--name', '.').stdout.trim().split('\n')
  const appWindows = windows.filter((id) => x('getwindowname', id).stdout.trim() === title)
  assert.equal(appWindows.length, 1, `Expected one owned renderer window named ${title}`)
  const [windowId] = appWindows
  assert.equal(x('windowfocus', '--sync', windowId).status, 0)

  const appearance = {}
  const probe = (selector, hideTarget) =>
    `(${visibleAppearance})(${JSON.stringify(selector)}, ${hideTarget})`
  const capture = async (name, targets) => {
    for (const selector of Object.values(targets)) {
      await see(probe(selector, false), `Renderer target was not visible: ${selector}`).catch(
        async (error) => {
          const details =
            await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)}), node => ({
          bounds: node.getBoundingClientRect().toJSON(),
          mediaSize: [node.videoWidth, node.videoHeight],
          mediaError: node.error?.message,
          visibility: node.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
          focused: document.hasFocus()
        }))`)
          throw new Error(`${error.message} ${JSON.stringify(details)}`, { cause: error })
        }
      )
    }
    assert.equal(x('getwindowfocus').stdout.trim(), windowId, 'Renderer window lost focus')
    const selectors = Object.values(targets)
    const read = `(${visibleAppearance})`
    const observed = await evaluate(
      `Promise.all(${JSON.stringify(Object.entries(targets))}.map(async ([key, selector]) =>
        [key, await ${read}(selector, false)])).then(Object.fromEntries)`
    )
    for (const [key, value] of Object.entries(observed)) {
      assert(value, `Renderer target disappeared before capture: ${key}`)
    }
    grabApp(name)
    for (const selector of selectors) {
      assert.equal(await evaluate(probe(selector, true)), null, `Hidden target passed: ${selector}`)
      assert(await evaluate(probe(selector, false)), `Restored target not visible: ${selector}`)
      console.log(`REJECTED hidden native target: ${selector}`)
    }
    Object.assign(appearance, observed)
  }
  await evaluate(`location.hash = ${JSON.stringify(route)}; void 0`)
  await capture('transcript', { captions, player: 'video' })
  await evaluate(`document.querySelector('[data-testid="transcript-bilingual-toggle"]').click()`)
  await capture('transcript-bilingual', { bilingual })
  await evaluate(
    `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Export').click()`
  )
  // Allow the packaged dialog entrance transition before taking its appearance.
  await delay(350)
  await capture('transcript-export', { preview, action })
  await evaluate(
    `document.querySelector('${action}').closest('[role="dialog"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`
  )
  await see(`!document.querySelector('${action}')`, 'Export preview did not close')
  return {
    visual: {
      transcriptRoute: Boolean(appearance.captions),
      videoPlayer: Boolean(appearance.player),
      bilingualCaption: Boolean(appearance.bilingual),
      exportPreview: Boolean(appearance.preview && appearance.action)
    },
    appearance
  }
}

async function replay() {
  const candidateMode = argv[2] === '--candidate'
  assert.equal(
    argv.length,
    candidateMode ? 5 : 2,
    'Usage: node native.mjs <linux-unpacked> <packaged receipt directory> [--candidate <expected commit> <build manifest>]'
  )
  const candidate = candidateMode ? await readCandidateArtifact(argv[4], argv[3]) : undefined
  const [build, previous] = argv.slice(0, 2).map((arg) => path.resolve(arg))
  const expected = readJson(new URL('./native.expected.json', import.meta.url))
  const visualBaseline = readJson(new URL('./native.visual.expected.json', import.meta.url))
  assert.equal(visualBaseline.node, expected.node)
  assert.equal(visualBaseline.revision, expected.revision)
  assert.deepEqual(visualBaseline.input, expected.input)
  const packagedBytes = readFileSync(path.join(previous, 'build-receipt.json'))
  const packaged = JSON.parse(packagedBytes)
  assert.equal(packaged.exit, 0)
  assert.equal(packaged.node, process.version)
  assert.equal(expected.node, process.version)
  const artifact = candidate?.artifact ?? expected
  if (candidate) {
    assert.equal(
      packaged.manifestSha256,
      candidate.manifestSha256,
      'Packaged receipt uses a different candidate manifest'
    )
    assert.equal(packaged.baselineRevision, expected.revision)
    assert.equal(packaged.cliSha256, candidate.artifact.cliSha256)
  }
  assert.equal(packaged.revision, artifact.revision)
  assert.deepEqual(
    packaged.input,
    artifact.input,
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
  const verifyBuild = () =>
    candidate
      ? verifyCandidateArtifact(build, cliEntry, candidate.artifact)
      : assert.deepEqual(hashes(), artifact.input)
  await verifyBuild()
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
  if (candidate) {
    assert.deepEqual(
      await fingerprintReplaySeed(seed, media),
      packaged.seed,
      'Copied native replay seed differs from the packaged receipt'
    )
    assert.deepEqual(await verifyTranscriptionModels(path.join(seed, 'models')), packaged.manifest)
  }
  // The seeded video's synthetic skill outputs can move it into a managed folder.
  // Use an independent fixture for the explicit native export request.
  const chooserSource = path.join(output, 'chooser-source.mp4')
  copyFileSync(media, chooserSource)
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
    const insertModel = db.prepare(`INSERT INTO tasks
      (id, kind, status, prev_status, entered_status_at, priority, group_key, attempt,
       max_attempts, next_retry_at, created_at, updated_at, input_json)
      VALUES (?, 'model-download', 'retry-scheduled', 'failed', ?, 0, 'model-download', 1, 3,
       ?, ?, ?, ?)`)
    const seedModel = (id, tier) =>
      insertModel.run(
        id,
        now,
        now + 600_000,
        now,
        now,
        JSON.stringify({
          kind: 'model-download',
          url: `asr:${tier}`,
          title: 'Fixture pending model',
          options: { asrTier: tier }
        })
      )
    seedModel(modelTask, modelTier)
    if (candidate) {
      seedModel(typedModelTask, typedModelTier)
    }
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
  let launch = path.join(port, 'offline-launch.sh')
  if (candidate) {
    const original = readFileSync(launch, 'utf8')
    const anchor = '--remote-debugging-port=9230'
    assert.equal(original.split(anchor).length, 2, 'Owned launcher debug port changed')
    launch = path.join(work, 'offline-launch.sh')
    writeFileSync(launch, original.replace(anchor, `${anchor} --inspect=127.0.0.1:9231`), {
      flag: 'wx'
    })
    copyFileSync(path.join(port, 'dns-logger.py'), path.join(work, 'dns-logger.py'))
  }
  const launcher = spawn('bash', [launch, wrapper, run, '160', seed, '', screen], {
    stdio: 'inherit'
  })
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
        build,
        ...(candidate ? ['--candidate'] : [])
      ],
      { stdio: 'inherit', timeout: 105_000 }
    )
    assert.equal(result.status, 0, result.error?.message)
  } finally {
    launcher.kill('SIGTERM')
    await ended
  }
  await auditDns(work, ['run'])
  await verifyBuild()
  const { appearance, ...observed } = readJson(path.join(run, 'native-receipt.json'))
  assert.deepEqual(observed, expected.observed)
  assert.deepEqual(appearance, visualBaseline.appearance, 'Packaged renderer appearance changed')
  if (candidate) {
    writeFileSync(
      path.join(work, 'build-receipt.json'),
      `${JSON.stringify(
        {
          revision: artifact.revision,
          baselineRevision: expected.revision,
          manifestSha256: candidate.manifestSha256,
          packagedReceiptSha256: sha256(packagedBytes),
          observationSha256: sha256(readFileSync(path.join(run, 'native-receipt.json'))),
          typedObservationSha256: sha256(readFileSync(path.join(run, 'typed-native-receipt.json')))
        },
        null,
        2
      )}\n`,
      { flag: 'wx' }
    )
  }
  console.log(`PASS packaged pending model, native chooser and headed visuals: ${work}`)
}

async function observeModelWait(cdp, run, typed = false) {
  const client = createClient(run)
  async function evaluate(expression) {
    const result = await cdp.evaluate(expression)
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const task = async () => {
    const response = await client.http('POST', '/automation/v1/get', {
      id: typed ? typedModelTask : modelTask
    })
    assert.equal(response.status, 200, JSON.stringify(response))
    return response.body.task
  }
  const startedStatus = (await task()).status
  assert.equal(startedStatus, 'retry-scheduled')
  const invoke = (method) =>
    typed
      ? selectedTranscript(method, typedModelTier)
      : `window.electron.ipcRenderer.invoke('transcript.${method}', ${JSON.stringify(modelTier)})`
  const start = `(() => {
    window.laneModelState = { state: 'pending' }
    void ${invoke('ensureTier')}.then(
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
      if (
        await evaluate(
          `Boolean(window.electron && !window.laneModelState${typed ? transcriptMounted : ''})`
        )
      ) {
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
  let reply = await evaluate('window.laneModelState')
  for (let attempt = 0; typed && reply.state === 'pending' && attempt < 50; attempt++) {
    await delay(100)
    reply = await evaluate('window.laneModelState')
  }
  assert.equal(reply.state, 'rejected')
  assert.match(reply.message, /ASR model download cancelled or paused/)
  const finalTask = await task()
  assert.equal(finalTask.status, 'cancelled')
  return { startedStatus, afterReload, finalStatus: finalTask.status, reply }
}
