import assert from 'node:assert/strict'
import { mkdir, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { runDownloadsAutomationCases } from './downloads-automation-cases.mjs'
import { outputBytes, sha256, taskState, toolValue, until } from './downloads-case-support.mjs'
import { runDownloadsExports } from './downloads-export-cases.mjs'
import { runDownloadsChat, runDownloadsExtension } from './downloads-extension-cases.mjs'
import { runDownloadsRenderer } from './downloads-renderer-cases.mjs'
import { startLoopback } from './loopback.mjs'

/** Absolute Downloads alias length the admitted documents were recorded with. */
const DOWNLOADS_ALIAS_LENGTH = 107
const fixtureId = 'golden-completed'
async function runMcpTasks({ mcp, record, server, alias, wait, runDir, probe }) {
  const once = async (tool, name, args) => record(`mcp/${tool}/${name}`, await mcp(tool, args))
  const url = (name) => `${server.url}/${name}`
  const media = (name) => ({
    url: url(name),
    title: name,
    customDownloadPath: alias,
    customFilenameTemplate: `${name}.%(ext)s`
  })
  const create = await mcp('create_task', {
    kind: 'video',
    url: url('raw-create.mp4'),
    title: 'Raw create'
  })
  await record('mcp/create_task/loopback-admission', create)
  await wait(toolValue(create).task.id, 'completed')
  const convert = { kind: 'conversion', format: 'mp3', startSeconds: 0.25, durationSeconds: 1 }
  const conversion = await mcp('create_task', { ...convert, parentId: fixtureId })
  const converted = await wait(toolValue(conversion).task.id, 'completed')
  assert.equal(converted.parentId, fixtureId)
  await record('mcp/create_task/convert-clip', {
    ...conversion,
    state: taskState(converted),
    probe: await probe(converted.output.filePath)
  })
  await once('create_task', 'unknown-parent', { ...convert, parentId: 'golden-no-parent' })

  const slow = media('slow-raw-mcp.mp4')
  const admission = await mcp('download_media', slow)
  const id = toolValue(admission).task.id
  const duplicate = await mcp('download_media', slow)
  assert.equal(toolValue(duplicate).task.id, id)
  await record('mcp/download_media/loopback-admission', {
    ...admission,
    duplicate: {
      ...duplicate,
      result: { ...duplicate.result, content: duplicate.result.content.map(jsonText) }
    }
  })
  await once('download_media', 'invalid-options', { ...slow, language: 'en', type: 'audio' })

  await until(
    async () => toolValue(await mcp('get_task', { id })),
    (task) =>
      task?.status === 'running' &&
      task.progress.bytesDownloaded > 0 &&
      server.requests.filter((request) => request.path === '/slow-raw-mcp.mp4').length >= 3,
    'live media bytes before MCP pause'
  )
  const pause = await mcp('manage_task', { action: 'pause', id })
  await record('mcp/manage_task/pause-running', {
    ...pause,
    state: taskState(await wait(id, 'paused'))
  })
  const resume = await mcp('manage_task', { action: 'resume', id })
  const completed = await wait(id, 'completed')
  await record('mcp/manage_task/resume-paused', { ...resume, state: taskState(completed) })
  const before = await outputBytes(completed.output.filePath, runDir)
  const rename = await mcp('manage_task', { action: 'rename_file', id, name: 'renamed-fixture' })
  const renamed = await wait(id, 'completed')
  const renamedFile = await outputBytes(renamed.output.filePath, runDir)
  assert.notEqual(renamed.output.filePath, completed.output.filePath)
  assert.equal(before.sha256, renamedFile.sha256)
  await assert.rejects(readFile(completed.output.filePath), { code: 'ENOENT' })
  const fileFacts = ({ name, bytes }) => ({ name, bytes })
  await record('mcp/manage_task/rename-file', {
    ...rename,
    before: fileFacts(before),
    renamedFile: fileFacts(renamedFile),
    sameBytes: true
  })
  const remove = await mcp('manage_task', { action: 'remove', id })
  const after = await mcp('get_task', { id })
  const retained = await outputBytes(renamed.output.filePath, runDir)
  assert.deepEqual(retained, renamedFile)
  await record('mcp/manage_task/remove-completed', {
    ...remove,
    after: toolValue(after) ?? after.error ?? after.result?.isError,
    file: fileFacts(retained),
    sameBytes: true
  })

  const retry = await mcp('download_media', media('recover-raw-mcp.mp4'))
  const retryId = toolValue(retry).task.id
  await wait(retryId, 'failed')
  server.recover()
  const retried = await mcp('manage_task', { action: 'retry', id: retryId })
  await record('mcp/manage_task/retry-failed', {
    ...retried,
    state: taskState(await wait(retryId, 'completed'))
  })
  server.resetRecovery()

  const repeated = url('slow-raw-batch.mp4')
  const batch = await mcp('download_batch', {
    urls: [repeated, repeated, url('batch-admission-error.mp4')],
    options: { customDownloadPath: alias, customFilenameTemplate: 'raw-batch.%(ext)s' }
  })
  const entries = toolValue(batch).results
  assert.equal(entries[0].task.id, entries[1].task.id)
  assert.match(entries[2].error, /Synthetic batch admission refused/)
  await record('mcp/download_batch/mixed-admission', batch)
  await wait(entries[0].task.id, 'completed')
  await once('download_batch', 'invalid-empty', { urls: [] })
}

function jsonText(entry) {
  return typeof entry.text === 'string' && /^[{[]/.test(entry.text)
    ? { ...entry, text: { $jsonText: JSON.parse(entry.text) } }
    : entry
}

async function runMcpReads({ client, mcp, record, server, alias }) {
  for (const [name, uri] of [
    ['tasks', 'tasks'],
    ['task-detail', `tasks/${fixtureId}`],
    ['task-unknown', 'tasks/golden-no-task'],
    ['status', 'status'],
    ['settings', 'settings']
  ]) {
    const reply = await client.rpc('resources/read', { uri: `vidbee://${uri}` })
    await record(`mcp/resources/${name}`, {
      ...reply,
      ...(reply.result?.contents
        ? { result: { ...reply.result, contents: reply.result.contents.map(jsonText) } }
        : {})
    })
  }
  const preferences = await mcp('update_settings', {
    downloadPath: alias,
    browserForCookies: 'none',
    cookiesPath: '',
    oneClickDownload: false,
    maxConcurrentDownloads: 5,
    downloadSubtitles: false,
    embedThumbnail: false,
    embedMetadata: false,
    embedChapters: false,
    filenameViaVidBee: false,
    sequentialFilenames: false,
    downloadWithoutChannelSubfolders: true,
    autoTranscribeAfterDownload: false
  })
  await record('mcp/update_settings/download-preferences', {
    ...preferences,
    readback: toolValue(await mcp('get_settings'))
  })
  for (const [name, action, route, offset] of [
    ['formats-loopback', 'formats', 'formats-fixture.mp4'],
    ['playlist-loopback', 'playlist', 'downloads-playlist.html'],
    ['playlist-offset', 'playlist', 'downloads-playlist.html', 1],
    ['formats-loopback-error', 'formats', '404-raw-formats.mp4']
  ]) {
    await record(
      `mcp/inspect_media_engine/${name}`,
      await mcp('inspect_media_engine', {
        action,
        url: `${server.url}/${route}`,
        offset
      })
    )
  }
  await record(
    'mcp/create_agent_thread/unknown-download',
    await mcp('create_agent_thread', {
      downloadId: 'golden-no-download'
    })
  )
}

async function runOfflinePrompt({ mcp, record }) {
  const prompt = { downloadId: fixtureId, promptId: 'golden-summary' }
  await record(
    'mcp/start_ai_prompt/missing-transcript',
    await mcp('start_ai_prompt', {
      ...prompt,
      downloadId: 'golden-no-download'
    })
  )
  const admission = await mcp('start_ai_prompt', { ...prompt, forceRegenerate: true })
  const terminal = await until(
    async () => {
      await delay(500)
      return mcp('get_ai_prompt_run', prompt)
    },
    (reply) => ['error', 'failed'].includes(toolValue(reply)?.status),
    'offline AI provider',
    80_000
  )
  await record('mcp/start_ai_prompt/fixture-offline-provider', {
    ...admission,
    terminal: toolValue(terminal)
  })
}

async function runKernelCases({ mcp, record, runDir, build }) {
  const binary = path.join(build, 'resources/resources/yt-dlp_linux')
  const before = sha256(await readFile(binary))
  for (const [name, action] of [
    ['update-offline', 'update_ytdlp'],
    ['repair-offline', 'repair_ytdlp']
  ]) {
    const reply = await mcp('inspect_media_engine', { action })
    assert.ok(toolValue(reply)?.ytDlp, JSON.stringify(reply))
    const files = await readdir(path.join(runDir, 'userdata/kernels/yt-dlp')).catch((error) => {
      if (error.code !== 'ENOENT') {
        throw error
      }
      return []
    })
    const staging = files.filter((name) => name.startsWith('.staging-')).sort()
    const bundledBytesRetained = sha256(await readFile(binary)) === before
    assert.ok(bundledBytesRetained)
    assert.deepEqual(staging, [])
    await record(`mcp/inspect_media_engine/${name}`, { ...reply, bundledBytesRetained, staging })
  }
}

export async function runDownloadsCases({ client, runDir, build, record, roots, command }) {
  // yt-dlp `--trim-filenames` trims against the absolute output path, so the
  // admitted documents encode the alias length they were recorded with (107
  // characters). The alias lives in the suite scratch and is padded to that fixed
  // length, so the documents do not depend on where the checkout or scratch is.
  const aliasPrefix = path.join(path.dirname(runDir), '.golden-downloads-')
  assert.ok(
    aliasPrefix.length < DOWNLOADS_ALIAS_LENGTH,
    `Suite scratch path is too long for the ${DOWNLOADS_ALIAS_LENGTH}-character Downloads alias`
  )
  const alias = aliasPrefix + 'x'.repeat(DOWNLOADS_ALIAS_LENGTH - aliasPrefix.length)
  const downloads = path.join(runDir, 'files')
  await mkdir(downloads, { recursive: true })
  const server = await startLoopback(runDir, { downloads: true })
  const raw = []
  let aliasCreated = false
  const mcp = async (tool, args) => {
    const response = await client.mcp(tool, args)
    raw.push({ tool, args, response })
    return response
  }
  const wait = (id, status) =>
    until(
      async () => toolValue(await mcp('get_task', { id })),
      (task) => task?.status === status,
      `${id} ${status}`
    )
  const probe = async (file) => {
    const physical = await realpath(file)
    assert.ok(physical.startsWith(`${runDir}/`), 'probe input must be in the owned run')
    const result = await command(path.join(build, 'resources/resources/ffmpeg/ffprobe'), [
      '-v',
      'error',
      '-show_entries',
      'format=format_name,duration:stream=codec_name,codec_type,width,height,sample_rate,channels',
      '-of',
      'json',
      physical
    ])
    assert.equal(result.code, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  try {
    await symlink(downloads, alias)
    aliasCreated = true
    roots.unshift([alias, '<run>/files'])
    for (const id of ['golden-queued', 'golden-running', 'golden-processing']) {
      await until(
        async () => toolValue(await mcp('get_task', { id })),
        (task) => ['failed', 'cancelled', 'completed', 'retry-scheduled'].includes(task?.status),
        `startup recovery of ${id}`
      )
    }
    const context = {
      client,
      mcp,
      record,
      server,
      alias,
      wait,
      runDir,
      probe,
      raw,
      command,
      build,
      roots
    }
    const failures = []
    const run = async (name, exercise) => {
      try {
        return await exercise(context)
      } catch (error) {
        failures.push(new Error(name, { cause: error }))
      }
    }
    await run('MCP reads and preferences', runMcpReads)
    await run('MCP tasks', runMcpTasks)
    await run('Automation', runDownloadsAutomationCases)
    const importedDownloadId = await run('Extension chat', runDownloadsChat)
    await run('MCP exports', () => runDownloadsExports({ ...context, importedDownloadId }))
    await run('Renderer', runDownloadsRenderer)
    await run('Extension metadata and jobs', runDownloadsExtension)
    await run('Offline AI prompt', runOfflinePrompt)
    await run('Kernel operations', runKernelCases)
    const log = await readFile(path.join(runDir, 'userdata/logs/main.log'), 'utf8')
    const allowed = [
      'Using fallback thinking options: TypeError: fetch failed',
      'Failed to cache thumbnail: TypeError: fetch failed',
      ...['404-raw-formats', '404-extension-metadata', 'recover-raw-mcp'].map(
        (name) =>
          `Failed to fetch metadata for: ${server.url}/${name}.mp4 Error: ERROR: [generic] ${name}:`
      )
    ]
    const unexpected = log
      .split('\n')
      .filter(
        (line) => line.includes('[error]') && !allowed.some((signature) => line.includes(signature))
      )
    assert.deepEqual(unexpected, [], 'unexpected application errors')
    if (failures.length) {
      throw new AggregateError(failures, 'Downloads golden exercises failed')
    }
  } finally {
    try {
      await writeFile(path.join(runDir, 'downloads-raw.json'), JSON.stringify(raw, null, 2))
    } finally {
      try {
        await server.close()
      } finally {
        if (aliasCreated) {
          await rm(alias, { force: true })
        }
      }
    }
  }
}
