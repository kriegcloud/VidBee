import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { browserCaptureCdp } from './browser-capture-cdp.mjs'
import { goldenExtensionOrigin } from './client.mjs'
import { until } from './downloads-case-support.mjs'
import { extensionFileFacts } from './downloads-export-cases.mjs'
import { replyFixture } from './downloads-fixture.mjs'

function extensionClient({ client, raw }) {
  const request = async (method, route, input, token) => {
    const response = await client.http(method, route, input, { token })
    raw.push({ route, method, input, response })
    return response
  }
  const token = async () => {
    const response = await request('POST', '/token', {})
    assert.equal(response.status, 200)
    assert.equal(typeof response.body?.token, 'string')
    return response.body.token
  }
  return { request, token }
}

export async function runDownloadsChat(context) {
  const { client, mcp, record, raw, runDir } = context
  const { request, token } = extensionClient(context)
  const { threadId, messageId, artifactId, runId } = replyFixture
  const prefix = '/extension/v1/chat'
  const start = async (input) => {
    const response = await request('POST', prefix, input, await token())
    assert.equal(response.status, 200, JSON.stringify(response))
    return response
  }
  const imported = await start({
    sourceUrl: 'https://example.invalid/inline-captions',
    title: 'Inline captions fixture',
    duration: 2,
    auto: false,
    language: 'en',
    segments: [
      { start: 0, end: 1, text: 'First inline note.' },
      { start: 1, end: 2, text: 'Second inline note.' }
    ]
  })
  const importedDownloadId = imported.body.catalog.downloadId
  const importedTranscript = await mcp('get_transcript', { downloadId: importedDownloadId })
  assert.ok(importedTranscript.result.structuredContent.result)
  await record('http/extension/chat/import-captions', {
    ...imported,
    transcript: importedTranscript.result.structuredContent.result
  })
  const chat = await start({ downloadId: 'golden-completed' })
  const session = chat.body.session
  const route = `${prefix}/${session.id}`
  const post = (operation, input) => request('POST', `${route}/${operation}`, input, session.token)
  const opened = await request(
    'POST',
    route,
    { type: 'open', threadId, promptId: 'golden-summary' },
    session.token
  )
  assert.equal(opened.status, 200, JSON.stringify(opened))
  assert.equal(opened.body.thread.id, threadId)
  const tasks = await post('tasks', { threadId, ids: ['golden-completed'] })
  assert.equal(tasks.status, 200, JSON.stringify(tasks))
  assert.equal(tasks.body.result[0].id, 'golden-completed')
  const foreign = await post('tasks', { threadId, ids: ['golden-audio'] })
  assert.equal(foreign.status, 400)
  await record('http/extension/chat/tasks/referenced-download', { tasks, foreign })
  const firstPage = await post('videos', {})
  const cursor = firstPage.body.result.nextCursor
  assert.equal(typeof cursor, 'string')
  const nextPage = await post('videos', { cursor })
  assert.equal(nextPage.status, 200)
  assert.ok(nextPage.body.result.videos.length > 0)
  const firstIds = firstPage.body.result.videos.map(({ id }) => id)
  assert.ok(nextPage.body.result.videos.every(({ id }) => !firstIds.includes(id)))
  await record('http/extension/chat/videos/next-page', {
    firstPage: { count: firstIds.length, last: firstIds.at(-1) },
    nextPage
  })
  const stream = await client.eventStream(`${route}/events`, session.token, {
    origin: goldenExtensionOrigin,
    'x-vidbee-extension': goldenExtensionOrigin
  })
  try {
    await until(
      async () => stream.frames,
      (frames) => frames[0]?.data.type === 'snapshot',
      'chat initial state'
    )
    await mcp('manage_task', { id: 'golden-audio', action: 'rename', name: 'Unreferenced audio' })
    await mcp('manage_task', {
      id: 'golden-completed',
      action: 'rename',
      name: 'Scoped fixture title'
    })
    const frames = await until(
      async () => stream.frames,
      (values) => values.some(({ data }) => data.type === 'task' && data.id === 'golden-completed'),
      'chat task event'
    )
    raw.push({ chatFrames: frames })
    await record('http/extension/chat/events-task-update', {
      first: frames[0].data.type,
      tasks: [
        ...new Set(frames.filter(({ data }) => data.type === 'task').map(({ data }) => data.id))
      ]
    })
    await mcp('manage_task', {
      id: 'golden-completed',
      action: 'rename',
      name: 'Golden completed field notes'
    })
  } finally {
    await stream.close()
  }
  for (const [format, split] of [
    ['png', true],
    ['md', false],
    ['pdf', false]
  ]) {
    const response = await post('export', {
      threadId,
      messageId,
      format,
      split,
      ...(split ? { imageCount: 2 } : {})
    })
    assert.equal(response.status, 200, JSON.stringify(response))
    const result = []
    for (const [index, file] of response.body.result.entries()) {
      result.push(await extensionFileFacts(file, index, context))
    }
    await record(`http/extension/chat/export/reply-${format}${split ? '-pages' : ''}`, {
      ...response,
      body: { ...response.body, result }
    })
  }
  for (const [name, input] of [
    ['artifact', { artifactId }],
    ['artifact-poster', { artifactId, poster: true }],
    ['artifact-unknown', { artifactId: '00000000-0000-4000-8000-000000000099' }]
  ]) {
    const response = await post('media', { threadId, ...input })
    if (name === 'artifact-unknown') {
      assert.equal(response.status, 404)
      await record(`http/extension/chat/media/${name}`, response)
    } else {
      assert.equal(response.status, 200)
      const result = await extensionFileFacts({ name, ...response.body }, 0, context)
      await record(`http/extension/chat/media/${name}`, { ...response, body: result })
    }
  }
  const bytes = await readFile(
    path.join(runDir, 'userdata/agent-media', threadId, runId, 'poster.png')
  )
  const otherThread = await mcp('get_agent_thread', { threadId: 'golden-thread' })
  const upload = await post('images', {
    threadId,
    name: 'fixture.png',
    data: bytes.toString('base64')
  })
  assert.equal(upload.status, 200, JSON.stringify(upload))
  assert.equal(upload.body.state.thread.images.length, 1)
  const image = upload.body.state.thread.images[0]
  assert.equal(image.path, '')
  assert.deepEqual(await mcp('get_agent_thread', { threadId: 'golden-thread' }), otherThread)
  await record('http/extension/chat/images/fixture-upload', upload)
  return importedDownloadId
}

export async function runDownloadsExtension(context) {
  const { server, record, mcp, runDir } = context
  const { request, token } = extensionClient(context)
  const errorUrl = encodeURIComponent(`${server.url}/404-extension-metadata.mp4`)
  const failed = await request('GET', `/video-info?url=${errorUrl}&token=${await token()}`)
  assert.equal(failed.status, 500)
  // Remove bundled stack frames, whose line/column numbers vary with unrelated code.
  // The message prefix and presence of stack frames remain observable here.
  const stack = failed.body.details.split('\n')
  const stackStart = stack.findIndex((line) => /^\s+at /.test(line))
  assert.ok(stackStart > 0)
  await record('extension-api/metadata-loopback-error', {
    response: {
      ...failed,
      body: { ...failed.body, details: stack.slice(0, stackStart).join('\n'), detailsStack: true }
    }
  })
  for (const kind of ['overview', 'transcript']) {
    const route = `/extension/v1/${kind}`
    const admitted = await request(
      'POST',
      route,
      {
        requestId: '00000000-0000-4000-8000-000000000096',
        sourceUrl: `https://example.invalid/extension-${kind}`,
        ...(kind === 'overview'
          ? { transcriptText: 'The synthetic river is clear.' }
          : { language: 'en' })
      },
      await token()
    )
    assert.equal(admitted.status, 200, JSON.stringify(admitted))
    await record(`http/extension/${kind}/fixture-start`, admitted)
    const state = await request(
      'GET',
      `${route}/${admitted.body.id}`,
      undefined,
      admitted.body.token
    )
    assert.equal(state.status, 200)
    await record(`http/extension/${kind}/fixture-state`, state)
    const cancel = await request(
      'POST',
      `${route}/${admitted.body.id}/cancel`,
      {},
      admitted.body.token
    )
    assert.equal(cancel.status, 200)
    await record(`http/extension/${kind}/fixture-cancel`, cancel)
  }

  const connect = async (clientId, browser) =>
    request(
      'POST',
      '/extension/v1/connect',
      {
        clientId,
        browser,
        sites: []
      },
      await token()
    )
  const firstId = '00000000-0000-4000-8000-000000000097'
  const first = await connect(firstId, 'chrome')
  const second = await connect('00000000-0000-4000-8000-000000000098', 'firefox')
  const next = await connect(firstId, 'chrome')
  assert.equal(next.status, 200)
  assert.notEqual(first.body.session, next.body.session)
  const waitPath = '/extension/v1/wait'
  const replaced = await request('GET', waitPath, undefined, first.body.session)
  assert.equal(replaced.status, 401)
  const config = JSON.parse(await readFile(path.join(runDir, 'userdata/config.json'), 'utf8'))
  await record('http/extension/connect/reconnect', {
    first,
    next,
    replaced,
    sources: config.extensionCookieSources
  })

  const [firstSource, secondSource] = config.extensionCookieSources
  assert.equal(firstSource.browser, 'chrome')
  assert.equal(secondSource.browser, 'firefox')
  const cdp = await browserCaptureCdp()
  const cookie = {
    domain: '127.0.0.1',
    name: 'synthetic',
    value: 'offline-fixture',
    path: '/',
    session: true
  }
  const requests = []
  const accepted = []
  let outside
  const pendingJobs = []
  try {
    for (const [label, auth, order] of [
      ['first', next.body.session, [firstSource.id, secondSource.id]],
      ['second', second.body.session, [secondSource.id, firstSource.id]]
    ]) {
      const result = await cdp.evaluate(
        `window.electron.ipcRenderer.invoke('browserCookies.setExtensionSourceOrder', ${JSON.stringify(order)})`
      )
      assert.ok(!result.exceptionDetails, result.exceptionDetails?.exception?.description)
      const url = `${server.url}/cookies-${label}.mp4`
      const pending = request('GET', waitPath, undefined, auth)
      const metadata = mcp('inspect_media_engine', { action: 'formats', url })
      const job = await pending
      assert.equal(job.status, 200)
      assert.equal(job.body.url, url)
      assert.deepEqual(job.body.domains, ['127.0.0.1'])
      requests.push({ ...job, body: { ...job.body, id: `<cookie-request:${label}>` } })
      pendingJobs.push({ auth, job, metadata, label })
    }
    const firstJob = pendingJobs[0]
    assert.notEqual(firstJob.job.body.id, pendingJobs[1].job.body.id)
    outside = await request(
      'POST',
      '/extension/v1/cookies',
      {
        id: firstJob.job.body.id,
        cookies: [{ ...cookie, domain: 'example.invalid' }]
      },
      firstJob.auth
    )
    assert.equal(outside.status, 400)
    for (const { auth, job, metadata, label } of pendingJobs.reverse()) {
      const fulfilled = await request(
        'POST',
        '/extension/v1/cookies',
        {
          id: job.body.id,
          cookies: [cookie]
        },
        auth
      )
      assert.equal(fulfilled.status, 200)
      accepted.push({
        label,
        fulfilled,
        metadata: (await metadata).result.structuredContent.result
      })
    }
  } finally {
    cdp.close()
  }
  await record('http/extension/wait/pending-cookie-request', requests)
  await record('http/extension/cookies/out-of-scope', outside)
  await record('http/extension/cookies/fulfilled', accepted)
  const idle = await request('GET', waitPath, undefined, next.body.session)
  assert.equal(idle.body.type, 'idle')
  await record('http/extension/wait/idle', idle)
}
