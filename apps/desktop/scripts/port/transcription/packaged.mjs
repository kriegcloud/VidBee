import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { browserCaptureCdp } from '../golden/browser-capture-cdp.mjs'
import { FIXTURE_IDS } from '../golden/build-fixture.mjs'
import { capture } from '../golden/capture.mjs'
import { createClient } from '../golden/client.mjs'
import { auditDns } from '../golden/dns-audit.mjs'
import { verifyTranscriptionCpuBuild } from '../golden/transcription-cpu.mjs'
import { verifyTranscriptionModels } from '../golden/transcription-models.mjs'

const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const args = process.argv.slice(2)
if (args[0] === '--export-worker') {
  await worker(args[1], args[2], args[3])
} else {
  await packaged(args)
}

async function packaged(args) {
  assert.equal(args.length, 2, 'Usage: node packaged.mjs <linux-unpacked> <verified models parent>')
  assert.equal(process.version, 'v22.23.4')
  const [build, models] = args.map((entry) => path.resolve(entry))
  const cache = path.join(root, '.cache', 'asr-goldens')
  mkdirSync(cache, { recursive: true })
  const work = mkdtempSync(path.join(cache, 'laneB-'))
  const tmp = path.join(work, 'tmp')
  mkdirSync(tmp)
  const inputHashes = () =>
    Object.fromEntries(
      ['vidbee', 'resources/app.asar', 'resources/resources/yt-dlp_linux'].map((file) => [
        file,
        createHash('sha256')
          .update(readFileSync(path.join(build, file)))
          .digest('hex')
      ])
    )
  const input = inputHashes()
  const manifest = await verifyTranscriptionModels(models)
  const providers = await verifyTranscriptionCpuBuild(build)
  const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
  assert.equal(revision.status, 0, revision.stderr)
  const observed = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL('../golden/run.mjs', import.meta.url)),
      '--build',
      build,
      '--scratch',
      work,
      '--models',
      models,
      '--loopback-only',
      '--subset',
      'transcription'
    ],
    {
      cwd: root,
      stdio: 'inherit',
      env: {
        PATH: process.env.PATH,
        TMPDIR: tmp,
        LANG: 'C.UTF-8'
      }
    }
  )
  assert.deepEqual(inputHashes(), input, 'Packaged executable/resources changed during observation')
  writeFileSync(
    path.join(work, 'build-receipt.json'),
    JSON.stringify(
      {
        revision: revision.stdout.trim(),
        node: process.version,
        input,
        manifest,
        providers,
        exit: observed.status,
        signal: observed.signal
      },
      null,
      2
    ),
    { flag: 'wx' }
  )
  assert.equal(
    observed.status,
    0,
    observed.error?.message ?? observed.signal ?? 'Packaged characterization failed'
  )
  console.log(`PASS packaged transcription receipt: ${work}`)

  await exportInOwnedProfile(work, build)
  assert.deepEqual(inputHashes(), input, 'Packaged executable/resources changed during export')
}

async function exportInOwnedProfile(work, build) {
  const suite = readdirSync(work).find((entry) => entry.startsWith('suite-'))
  assert(suite, 'The golden runner must create its fixture seed')
  const seed = path.join(work, 'export-seed')
  const run = path.join(work, 'export-run')
  const downloads = path.join(work, 'export-files')
  mkdirSync(seed)
  mkdirSync(downloads)
  const sourcePath = path.join(downloads, 'synthetic.mp4')
  await commands(ffmpeg(build, 'ffmpeg'), [
    '-nostdin',
    '-loglevel',
    'error',
    '-threads',
    '1',
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=320x240:r=20',
    '-t',
    '2',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    sourcePath
  ])
  copyFileSync(path.join(work, suite, 'seed/vidbee.db'), path.join(seed, 'vidbee.db'))
  const config = JSON.parse(readFileSync(path.join(work, suite, 'seed/config.json'), 'utf8'))
  cpSync(path.join(work, suite, 'seed/models'), path.join(seed, 'models'), { recursive: true })
  config.downloadPath = downloads
  writeFileSync(path.join(seed, 'config.json'), JSON.stringify(config))
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path.join(seed, 'vidbee.db'))
  try {
    assert.equal(
      Number(
        db
          .prepare('UPDATE transcripts SET source_file_path = ? WHERE id = ?')
          .run(sourcePath, FIXTURE_IDS.transcript).changes
      ),
      1
    )
  } finally {
    db.close()
  }

  const launch = fileURLToPath(new URL('../offline-launch.sh', import.meta.url))
  const child = spawn('bash', [launch, build, run, '140', seed], {
    stdio: ['ignore', 'ignore', 'inherit']
  })
  const ended = new Promise((resolve) => child.once('close', resolve))
  try {
    const hostNamespace = readlinkSync('/proc/self/ns/net')
    let namespace
    for (let attempt = 0; attempt < 300; attempt++) {
      assert.equal(child.exitCode, null, 'Owned offline launcher exited before export')
      try {
        const pid = readFileSync(path.join(run, 'namespace.pid'), 'utf8').trim()
        const appPid = readFileSync(path.join(run, 'app.pid'), 'utf8').trim()
        const commandLine = readFileSync(`/proc/${appPid}/cmdline`, 'utf8').split('\0')
        if (
          commandLine.includes(`--user-data-dir=${run}/userdata`) &&
          readlinkSync(`/proc/${pid}/ns/net`) !== hostNamespace &&
          readFileSync(path.join(run, 'mcp.json')).length > 0
        ) {
          namespace = pid
          break
        }
      } catch (error) {
        if (error.code !== 'ENOENT') {
          throw error
        }
      }
      await delay(100)
    }
    assert(namespace, 'Owned offline export renderer failed to initialize')
    const output = await commands(
      'nsenter',
      [
        '-t',
        namespace,
        '-U',
        '-n',
        '--preserve-credentials',
        process.execPath,
        fileURLToPath(import.meta.url),
        '--export-worker',
        run,
        build,
        sourcePath
      ],
      110_000
    )
    writeFileSync(path.join(work, 'export-receipt.json'), output, { flag: 'wx' })
    const baseline = JSON.parse(
      readFileSync(new URL('./packaged.expected.json', import.meta.url), 'utf8')
    )
    const { screen, legacyEdit, ...observed } = JSON.parse(output)
    const { legacyEdit: eventFirst, ...expected } = baseline.observed
    assert.deepEqual(observed, expected, 'Packaged consumer observations changed')
    // The main-process send order has its own source oracle. Electron delivered the
    // same payloads in both orders on the identical packaged baseline.
    const expectedOrder = legacyEdit[0]?.event === 'reply' ? [...eventFirst].reverse() : eventFirst
    assert.deepEqual(legacyEdit, expectedOrder, 'Packaged edit event or reply changed')
    assert.deepEqual(screen, {
      opened: { hasCaptionList: true, hasSearch: true, text: 'Synthetic edit for export' },
      exportDialog: { actionEnabled: true, showsEditedText: true },
      reloaded: { hasCaptionList: true, hasSearch: true, text: 'Synthetic edit for export' },
      dialogGone: true,
      reloadTriggeredByExportStart: true
    })
    console.log(`PASS packaged soft mux, hard burn and transcript reload, evidence ${work}`)
  } finally {
    child.kill('SIGTERM')
    await ended
  }
  await auditDns(work, ['export-run'])
}

function ffmpeg(build, name) {
  return path.join(build, 'resources/resources/ffmpeg', name)
}

async function commands(command, args, timeoutMs = 30_000) {
  const result = await capture(command, args, { timeoutMs })
  assert.equal(result.code, 0, result.stderr || result.stdout)
  return result.stdout
}

async function worker(run, build, sourcePath) {
  const interfaces = readFileSync('/proc/self/net/dev', 'utf8').trim().split('\n').slice(2)
  assert.deepEqual(
    interfaces.map((line) => line.split(':')[0].trim()),
    ['lo']
  )
  const client = createClient(run)
  await client.rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'transcription-characterization', version: '1' }
  })
  await client.rpc('notifications/initialized', {}, true)
  const cdp = await browserCaptureCdp()
  const transcriptId = FIXTURE_IDS.completed
  assert(transcriptId, 'Synthetic fixture download id')
  try {
    const detail = await cdp.evaluate(
      `window.electron.ipcRenderer.invoke('transcript.getDetail', ${JSON.stringify(transcriptId)})`
    )
    assert(!detail.exceptionDetails)
    assert(Array.isArray(detail.result.value.record?.segments))
    const receipt = {
      legacyDetail: {
        segments: detail.result.value.record.segments.length,
        sourceKind: detail.result.value.record.sourceKind
      },
      exports: []
    }
    const edited = await cdp.evaluate(`(async () => {
      const input = { downloadId: ${JSON.stringify(transcriptId)}, segmentId: ${JSON.stringify(FIXTURE_IDS.segment)}, text: 'Synthetic edit for export' }
      const order = []
      let delivered
      const event = new Promise(resolve => { delivered = resolve })
      const callback = window.api.on('transcript:updated', (value) => {
        if (value.downloadTaskId === input.downloadId) {
          order.push({ event: 'updated', bodyPresent: 'segments' in value.record, sourceCount: value.sources.length })
          delivered()
        }
      })
      let timer
      try {
        const reply = await window.electron.ipcRenderer.invoke('transcript.updateSegment', input)
        order.push({ event: 'reply', text: reply.record.segments.find(segment => segment.id === input.segmentId).text })
        await Promise.race([event, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('No transcript update event')), 3000) })])
        return order
      } finally {
        clearTimeout(timer)
        window.api.removeListener('transcript:updated', callback)
      }
    })()`)
    assert(!edited.exceptionDetails, JSON.stringify(edited.exceptionDetails))
    receipt.legacyEdit = edited.result.value
    const http = await client.http('POST', '/automation/v1/get', { id: transcriptId })
    const denied = await client.http('POST', '/automation/v1/get', { id: transcriptId }, 'bad')
    assert.equal(http.status, 200)
    assert.equal(denied.status, 401)
    assert.equal(http.body.task.id, transcriptId)
    receipt.http = { status: http.status, taskStatus: http.body.task.status, unauthorized: denied }
    const cli = await capture(
      process.execPath,
      [
        path.join(root, 'apps/cli/dist/index.mjs'),
        '--vidbee-no-autostart',
        '--vidbee-json',
        ':download',
        'status',
        transcriptId
      ],
      {
        timeoutMs: 30_000,
        env: {
          PATH: process.env.PATH,
          HOME: path.join(run, 'home'),
          XDG_CONFIG_HOME: path.join(run, 'home/.config'),
          XDG_CACHE_HOME: path.join(run, 'home/.cache'),
          VIDBEE_AUTOMATION_DESCRIPTOR: path.join(run, 'automation.json')
        }
      }
    )
    assert.equal(cli.code, 0, cli.stderr)
    const cliOutput = JSON.parse(cli.stdout)
    assert.equal(cliOutput.ok, true)
    receipt.cli = { ok: cliOutput.ok, code: cli.code, stderr: cli.stderr.trim() }
    const extension = { token: 'invalid-fixture-token' }
    const preflight = await client.http('OPTIONS', '/extension/v1/transcript', undefined, extension)
    const start = await client.http('POST', '/extension/v1/transcript', {}, extension)
    const unknown = await client.http(
      'GET',
      '/extension/v1/transcript/unknown',
      undefined,
      extension
    )
    assert.equal(preflight.status, 204)
    assert.equal(start.status, 401)
    assert.equal(unknown.status, 401)
    receipt.extension = { preflight, start, unknown }
    for (const mode of ['soft', 'hard']) {
      const requestExport = () =>
        client.mcp('export_subtitled_video', { downloadId: transcriptId, mode })
      const result =
        mode === 'hard'
          ? await observeScreenReload(cdp, transcriptId, requestExport, receipt)
          : await requestExport()
      assert.equal(result.status, 200)
      assert(!result.result?.isError, JSON.stringify(result))
      const value = result.result.structuredContent.result
      assert.equal(value.status, 'saved')
      const output = value.path
      assert(output.startsWith(path.dirname(sourcePath) + path.sep))
      const tracks = JSON.parse(
        await commands(ffmpeg(build, 'ffprobe'), [
          '-v',
          'error',
          '-show_entries',
          'stream=codec_type,codec_name',
          '-of',
          'json',
          output
        ])
      ).streams
      const hasSubtitles = tracks.some((track) => track.codec_type === 'subtitle')
      assert.equal(hasSubtitles, mode === 'soft')
      const decoded = await commands(ffmpeg(build, 'ffmpeg'), [
        '-nostdin',
        '-v',
        'error',
        '-threads',
        '1',
        '-ss',
        '0.5',
        '-i',
        output,
        '-map',
        '0:v:0',
        '-frames:v',
        '1',
        '-f',
        'framehash',
        '-'
      ])
      const original = await commands(ffmpeg(build, 'ffmpeg'), [
        '-nostdin',
        '-v',
        'error',
        '-threads',
        '1',
        '-ss',
        '0.5',
        '-i',
        sourcePath,
        '-map',
        '0:v:0',
        '-frames:v',
        '1',
        '-f',
        'framehash',
        '-'
      ])
      const frame = (value) => value.trim().split('\n').at(-1).split(',').at(-1).trim()
      assert.match(frame(decoded), /^[0-9a-f]{64}$/)
      assert.equal(frame(decoded) !== frame(original), mode === 'hard')
      receipt.exports.push({ mode, tracks, frameChanged: frame(decoded) !== frame(original) })
    }
    process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`)
  } finally {
    cdp.close()
  }
}

async function observeScreenReload(cdp, id, startExport, receipt) {
  const selector = `[data-segment-id="${FIXTURE_IDS.segment}"]`
  const read = `(() => {
    const row = document.querySelector(${JSON.stringify(selector)})
    return row ? {
      hasCaptionList: Boolean(document.querySelector('[data-testid="transcript-captions-list"]')),
      hasSearch: Boolean(document.querySelector('[data-testid="transcript-search"]')),
      text: row.querySelector('p')?.textContent.trim()
    } : null
  })()`
  const waitForScreen = async () => {
    for (let attempt = 0; attempt < 120; attempt++) {
      const response = await cdp.evaluate(read)
      assert(!response.exceptionDetails, JSON.stringify(response.exceptionDetails))
      if (response.result.value !== null) {
        return response.result.value
      }
      await delay(100)
    }
    assert.fail('Packaged transcript route did not hydrate the edited caption')
  }
  const target = `#/downloads/${encodeURIComponent(id)}/transcript`
  await cdp.evaluate(`location.hash = ${JSON.stringify(target)}; void 0`)
  const opened = await waitForScreen()
  const dialog = await cdp.evaluate(`(async () => {
    const trigger = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Export')
    if (!trigger) throw Error('Transcript export action is missing')
    trigger.click()
    for (let attempt = 0; attempt < 40; attempt++) {
      const action = document.querySelector('[data-testid="transcript-export-action"]')
      if (action) {
        const preview = action.closest('[role="dialog"]')?.querySelector('pre')
        return { actionEnabled: !action.disabled, showsEditedText: preview?.textContent.includes('Synthetic edit for export') }
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw Error('Transcript export dialog did not open')
  })()`)
  assert(!dialog.exceptionDetails, JSON.stringify(dialog.exceptionDetails))
  const marker = 'vidbeeTranscriptionCharacterization'
  const armed = await cdp.evaluate(`(() => {
    const marker = ${JSON.stringify(marker)}
    window[marker] = true
    sessionStorage.removeItem(marker)
    window.api.on('transcript:export-progress', progress => {
      if (progress.percent === 0) {
        sessionStorage.setItem(marker, 'start')
        location.reload()
      }
    })
    return true
  })()`)
  assert.equal(armed.result.value, true)
  const exported = await startExport()
  let replaced = false
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      const response = await cdp.evaluate(`window[${JSON.stringify(marker)}] === undefined`)
      if (response.result.value === true) {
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
  assert(replaced, 'Packaged renderer document was not replaced')
  const reloaded = await waitForScreen()
  const after = await cdp.evaluate(`({
    dialogGone: document.querySelector('[data-testid="transcript-export-action"]') === null,
    reloadTriggeredByExportStart: sessionStorage.getItem(${JSON.stringify(marker)}) === 'start'
  })`)
  assert(!after.exceptionDetails, JSON.stringify(after.exceptionDetails))
  receipt.screen = { opened, exportDialog: dialog.result.value, reloaded, ...after.result.value }
  return exported
}
