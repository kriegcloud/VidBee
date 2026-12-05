import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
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
import { capture } from '../golden/capture.mjs'
import { createClient } from '../golden/client.mjs'
import { auditDns } from '../golden/dns-audit.mjs'
import { verifyTranscriptionCpuBuild } from '../golden/transcription-cpu.mjs'
import { verifyTranscriptionModels } from '../golden/transcription-models.mjs'
import {
  fingerprintReplaySeed,
  readCandidateArtifact,
  verifyCandidateArtifact
} from './candidate-artifact.mjs'

const root = fileURLToPath(new URL('../../../../../', import.meta.url))
const cliEntry = path.join(root, 'apps/cli/dist/index.mjs')
const args = process.argv.slice(2)
if (args[0] === '--export-worker') {
  await worker(args[1], args[2], args[3], args[4] === '--candidate')
} else {
  await packaged(args)
}

async function packaged(args) {
  const recordReview = args[2] === '--record-review'
  const candidateMode = args[2] === '--candidate'
  assert.equal(
    args.length,
    candidateMode ? 5 : recordReview ? 3 : 2,
    'Usage: node packaged.mjs <linux-unpacked> <verified models parent> [--record-review | --candidate <expected commit> <build manifest>]'
  )
  const candidate = candidateMode ? await readCandidateArtifact(args[4], args[3]) : undefined
  const reviewPath = new URL('./packaged.review.expected.json', import.meta.url)
  const baseline = JSON.parse(
    readFileSync(new URL('./packaged.expected.json', import.meta.url), 'utf8')
  )
  const review = recordReview ? undefined : JSON.parse(readFileSync(reviewPath, 'utf8'))
  assert.equal(process.version, 'v22.23.4')
  const [build, models] = args.slice(0, 2).map((entry) => path.resolve(entry))
  const inputHashes = () =>
    Object.fromEntries(
      ['vidbee', 'resources/app.asar', 'resources/resources/yt-dlp_linux'].map((file) => [
        file,
        createHash('sha256')
          .update(readFileSync(path.join(build, file)))
          .digest('hex')
      ])
    )
  const artifact = candidate?.artifact ?? baseline
  const input = artifact.input
  const verifyBuild = () =>
    candidate
      ? verifyCandidateArtifact(build, cliEntry, candidate.artifact)
      : assert.deepEqual(inputHashes(), input, 'Expected the pinned Linux baseline build')
  await verifyBuild()
  assert.equal(process.version, baseline.node)
  const cliSha256 =
    candidate?.artifact.cliSha256 ??
    createHash('sha256').update(readFileSync(cliEntry)).digest('hex')
  if (review) {
    assert.deepEqual(review.input, baseline.input)
    assert.equal(review.revision, baseline.revision)
    assert.equal(review.node, baseline.node)
    if (!candidate) {
      assert.equal(cliSha256, review.cliSha256, 'CLI bundle fingerprint')
    }
  }
  const manifest = await verifyTranscriptionModels(models)
  const providers = await verifyTranscriptionCpuBuild(build)
  const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
  assert.equal(revision.status, 0, revision.stderr)
  const cache = path.join(root, '.cache', 'asr-goldens')
  mkdirSync(cache, { recursive: true })
  const work = mkdtempSync(path.join(cache, 'laneB-'))
  const tmp = path.join(work, 'tmp')
  mkdirSync(tmp)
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
  if (!candidate) {
    await verifyBuild()
  }
  assert.equal(
    observed.status,
    0,
    observed.error?.message ?? observed.signal ?? 'Packaged characterization failed'
  )

  const supplemental = await exportInOwnedProfile(work, build, baseline, candidateMode)
  await verifyBuild()
  if (recordReview) {
    writeFileSync(
      reviewPath,
      `${JSON.stringify(
        {
          revision: baseline.revision,
          node: process.version,
          input,
          cliSha256,
          observed: supplemental
        },
        null,
        2
      )}\n`,
      { flag: 'wx' }
    )
  } else {
    assert.deepEqual(supplemental, review.observed, 'Packaged supplemental observations changed')
    const { cli } = supplemental
    const success = cli[0].envelope
    for (const result of [null, { ...success.result, id: cli[1].id }]) {
      const plant = [{ ...cli[0], envelope: { ...success, result } }, cli[1]]
      assert.throws(() => assert.deepEqual(plant, review.observed.cli), { code: 'ERR_ASSERTION' })
    }
    console.log('REJECTED CLI plants: dropped task and wrong task identity')
  }
  assert.equal(createHash('sha256').update(readFileSync(cliEntry)).digest('hex'), cliSha256)
  let candidateEvidence
  if (candidate) {
    const seed = path.join(work, 'export-seed')
    assert.deepEqual(await verifyTranscriptionModels(path.join(seed, 'models')), manifest)
    candidateEvidence = {
      manifestSha256: candidate.manifestSha256,
      seed: await fingerprintReplaySeed(seed, path.join(work, 'export-files/synthetic.mp4'))
    }
  }
  writeFileSync(
    path.join(work, 'build-receipt.json'),
    JSON.stringify(
      {
        revision: artifact.revision,
        baselineRevision: baseline.revision,
        ...candidateEvidence,
        cliSha256,
        harnessRevision: revision.stdout.trim(),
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
  console.log(`PASS packaged transcription receipt: ${work}`)
}

async function exportInOwnedProfile(work, build, baseline, candidateMode) {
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
  let ownedLaunch = launch
  if (candidateMode) {
    ownedLaunch = path.join(work, 'offline-launch.sh')
    const original = readFileSync(launch, 'utf8')
    const anchor = '--remote-debugging-port=9230'
    assert.equal(original.split(anchor).length, 2, 'Owned launcher debug port changed')
    writeFileSync(ownedLaunch, original.replace(anchor, `${anchor} --inspect=127.0.0.1:9231`), {
      flag: 'wx'
    })
    copyFileSync(path.join(path.dirname(launch), 'dns-logger.py'), path.join(work, 'dns-logger.py'))
  }
  const child = spawn('bash', [ownedLaunch, build, run, '140', seed], {
    stdio: ['ignore', 'ignore', 'inherit']
  })
  const ended = new Promise((resolve) => child.once('close', resolve))
  let supplemental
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
        sourcePath,
        ...(candidateMode ? ['--candidate'] : [])
      ],
      110_000
    )
    writeFileSync(path.join(work, 'export-receipt.json'), output, { flag: 'wx' })
    const { screen, legacyEdit, review, ...observed } = JSON.parse(output)
    supplemental = review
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
  return supplemental
}

function ffmpeg(build, name) {
  return path.join(build, 'resources/resources/ffmpeg', name)
}

async function commands(command, args, timeoutMs = 30_000) {
  const result = await capture(command, args, { timeoutMs })
  assert.equal(result.code, 0, result.stderr || result.stdout)
  return result.stdout
}

async function worker(run, build, sourcePath, candidateMode) {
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
  let main
  if (candidateMode) {
    const pid = readFileSync(path.join(run, 'app.pid'), 'utf8').trim()
    assert.match(pid, /^[1-9][0-9]*$/)
    assert.equal(readlinkSync(`/proc/${pid}/ns/net`), readlinkSync('/proc/self/ns/net'))
    assert.equal(readlinkSync(`/proc/${pid}/exe`), path.join(build, 'vidbee'))
    assert(
      readFileSync(`/proc/${pid}/cmdline`, 'utf8')
        .split('\0')
        .includes(`--user-data-dir=${run}/userdata`)
    )
    main = await connectMainInspector(pid)
    assert.equal(await installBindingTrace(main), 1)
  }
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
    const cli = await observeCli(run, transcriptId)
    receipt.cli = { ok: cli[0].envelope.ok, code: cli[0].code, stderr: cli[0].stderr }
    receipt.review = { cli, hardAudio: null }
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
      let result
      if (mode === 'hard') {
        const audioFixture = path.join(path.dirname(sourcePath), 'non-copyable.mp4')
        const originalSource = `${sourcePath}.video-only`
        await commands(ffmpeg(build, 'ffmpeg'), [
          '-nostdin',
          '-loglevel',
          'error',
          '-i',
          sourcePath,
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:sample_rate=48000:duration=2',
          '-map',
          '0:v:0',
          '-map',
          '1:a:0',
          '-c:v',
          'copy',
          '-c:a',
          'libopus',
          '-shortest',
          audioFixture
        ])
        const inputAudio = (await probeTracks(build, audioFixture))
          .filter((track) => track.codec_type === 'audio')
          .map((track) => track.codec_name)
        assert.deepEqual(inputAudio, ['opus'])
        renameSync(sourcePath, originalSource)
        try {
          renameSync(audioFixture, sourcePath)
          result = await observeScreenReload(cdp, transcriptId, requestExport, receipt)
        } finally {
          renameSync(originalSource, sourcePath)
        }
        receipt.review.hardAudio = { input: inputAudio, output: [] }
      } else {
        result = await requestExport()
      }
      assert.equal(result.status, 200)
      assert(!result.result?.isError, JSON.stringify(result))
      const value = result.result.structuredContent.result
      assert.equal(value.status, 'saved')
      const output = value.path
      assert(output.startsWith(path.dirname(sourcePath) + path.sep))
      const tracks = await probeTracks(build, output)
      if (mode === 'hard') {
        const audio = tracks.filter((track) => track.codec_type === 'audio')
        receipt.review.hardAudio.output = audio.map((track) => track.codec_name)
        assert.deepEqual(receipt.review.hardAudio.output, ['aac'])
      }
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
      receipt.exports.push({
        mode,
        tracks: tracks.filter((track) => mode === 'soft' || track.codec_type !== 'audio'),
        frameChanged: frame(decoded) !== frame(original)
      })
    }
    if (main) {
      const trace = await readBindingTrace(main)
      const requests = trace.filter((event) => event.kind === 'send' && event.frame?.procedure)
      const tags = requests.map((event) => event.frame.procedure)
      writeFileSync(
        path.join(run, 'selected-transcript-rpc.json'),
        JSON.stringify({ requests: tags }),
        { flag: 'wx' }
      )
      for (const tag of [
        'Transcript.WatchChanges',
        'Transcript.GetForDownload',
        'Transcript.GetPlaybackCues',
        'Transcript.WatchExportProgress'
      ]) {
        assert(tags.includes(tag), `Packaged transcript screen did not invoke ${tag}`)
      }
      assert(
        trace.some((event) => event.kind === 'invoke' && event.channel === 'transcript.getDetail')
      )
    }
    process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`)
  } finally {
    if (main) {
      try {
        await removeBindingTrace(main)
      } finally {
        main.close()
      }
    }
    cdp.close()
  }
}

async function probeTracks(build, file) {
  return JSON.parse(
    await commands(ffmpeg(build, 'ffprobe'), [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,codec_name',
      '-of',
      'json',
      file
    ])
  ).streams
}

async function observeCli(run, transcriptId) {
  const descriptor = JSON.parse(readFileSync(path.join(run, 'automation.json'), 'utf8'))
  assert.equal(descriptor.host, '127.0.0.1')
  const wire = []
  const errors = []
  // Forward real requests to the packaged app and retain only non-secret request and reply fields.
  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.method, 'POST')
      assert(['/automation/v1/handshake', '/automation/v1/get'].includes(request.url))
      const chunks = []
      for await (const chunk of request) {
        chunks.push(chunk)
      }
      const body = Buffer.concat(chunks)
      wire.push([
        'request',
        request.method,
        request.url,
        JSON.parse(body),
        Boolean(request.headers.authorization)
      ])
      const headers = { 'content-type': 'application/json' }
      if (request.headers.authorization) {
        headers.authorization = request.headers.authorization
      }
      const upstream = await fetch(`http://127.0.0.1:${descriptor.port}${request.url}`, {
        method: request.method,
        headers,
        body,
        signal: AbortSignal.timeout(10_000)
      })
      const text = await upstream.text()
      wire.push(['reply', request.url, upstream.status])
      response.writeHead(upstream.status, { 'content-type': 'application/json' }).end(text)
    } catch (error) {
      errors.push(error)
      response.writeHead(500).end()
    }
  })
  const ready = once(server, 'listening')
  server.listen(0, '127.0.0.1')
  await ready
  const proxyDescriptor = path.join(run, 'cli-observer.json')
  try {
    writeFileSync(proxyDescriptor, JSON.stringify({ ...descriptor, port: server.address().port }), {
      flag: 'wx'
    })
    const observations = []
    for (const id of [transcriptId, 'golden-missing-transcript']) {
      wire.length = 0
      const cli = await capture(
        process.execPath,
        [cliEntry, '--vidbee-no-autostart', '--vidbee-json', ':download', 'status', id],
        {
          timeoutMs: 30_000,
          env: {
            PATH: process.env.PATH,
            HOME: path.join(run, 'home'),
            XDG_CONFIG_HOME: path.join(run, 'home/.config'),
            XDG_CACHE_HOME: path.join(run, 'home/.cache'),
            VIDBEE_AUTOMATION_DESCRIPTOR: proxyDescriptor
          }
        }
      )
      assert.deepEqual(errors, [])
      const normalize = (text) =>
        text
          .trim()
          .replaceAll(path.dirname(run), '/fixture')
          .replaceAll(/\/fixture\/suite-[A-Za-z0-9]+(?=\/)/g, '/fixture/suite')
      const envelope = JSON.parse(normalize(cli.stdout))
      if (id === transcriptId) {
        assert.equal(cli.code, 0, cli.stderr)
        assert.equal(envelope.ok, true)
        assert.equal(envelope.result.id, transcriptId)
        assert.equal(envelope.result.status, 'completed')
      } else {
        assert.notEqual(cli.code, 0)
        assert.equal(envelope.ok, false)
      }
      observations.push({
        id,
        wire: [...wire, ['cli exit', cli.code]],
        code: cli.code,
        stderr: normalize(cli.stderr),
        envelope
      })
    }
    return observations
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    )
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
