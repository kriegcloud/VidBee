import assert from 'node:assert/strict'
import { outputBytes, taskState, until } from './downloads-case-support.mjs'

export async function runDownloadsAutomationCases({ client, record, server, alias, runDir, raw }) {
  const post = async (operation, input) => {
    const response = await client.http('POST', `/automation/v1/${operation}`, input)
    raw.push({ operation, input, response })
    assert.equal(response.status, 200, JSON.stringify(response))
    return response
  }
  const add = (route) =>
    post('add', {
      maxAttempts: 1,
      input: {
        kind: 'video',
        url: `${server.url}/${route}`,
        title: route,
        options: {
          type: 'video',
          customDownloadPath: alias,
          customFilenameTemplate: `${route}.%(ext)s`
        }
      }
    })
  const get = (id) => post('get', { id })
  const wait = (id, status) =>
    until(
      () => get(id),
      ({ body }) => body?.task?.status === status,
      `automation ${status}`
    )
  const live = (id, route) =>
    until(
      () => get(id),
      ({ body }) =>
        body?.task?.status === 'running' &&
        body.task.progress.bytesDownloaded > 0 &&
        server.requests.some((request) => request.path === `/${route}` && request.method === 'GET'),
      `live automation transfer ${route}`
    )
  const state = ({ body }) => ({
    task: taskState(body.task),
    projection: {
      id: body.projection.id,
      status: body.projection.status,
      internalStatus: body.projection.internalStatus,
      statusReason: body.projection.statusReason,
      filePath: body.projection.filePath
    }
  })
  const stream = await client.events()
  let lifecycle
  try {
    const admitted = await add('slow-automation-cancel.mp4')
    const { id } = admitted.body
    const running = await live(id, 'slow-automation-cancel.mp4')
    await record('http/automation/add/loopback-reply', { ...admitted, get: state(running) })
    const cancel = await post('cancel', { id })
    await record('http/automation/cancel/running', {
      ...cancel,
      get: state(await wait(id, 'cancelled'))
    })
    const frames = await until(
      async () => stream.values,
      (values) =>
        values.some((event) => event.task?.id === id && event.task.status === 'cancelled'),
      'cancelled SSE projection'
    )
    const transition = (to) => frames.find((event) => event.taskId === id && event.to === to)
    const cancelled = frames.find(
      (event) => event.task?.id === id && event.task.status === 'cancelled'
    )
    const runningFrame = transition('running')
    const cancelledFrame = transition('cancelled')
    assert.ok(runningFrame && cancelledFrame)
    assert.ok(frames.indexOf(runningFrame) < frames.indexOf(cancelledFrame))
    lifecycle = {
      connected: stream.frames[0],
      running: {
        type: runningFrame.type,
        from: runningFrame.from,
        to: runningFrame.to,
        taskId: runningFrame.taskId
      },
      cancelled: {
        type: cancelledFrame.type,
        from: cancelledFrame.from,
        to: cancelledFrame.to,
        taskId: cancelledFrame.taskId
      },
      finalSnapshot: { type: cancelled.type, ...state({ body: cancelled }) }
    }
    raw.push({ sse: frames })
  } finally {
    await stream.close()
  }
  await record('http/automation/events/task-lifecycle', { ...lifecycle, disconnected: true })

  const {
    body: { id }
  } = await add('slow-automation-pause.mp4')
  await live(id, 'slow-automation-pause.mp4')
  const pause = await post('pause', { id, reason: 'fixture pause' })
  await record('http/automation/pause/running', { ...pause, get: state(await wait(id, 'paused')) })
  const resume = await post('resume', { id })
  const completed = await wait(id, 'completed')
  await record('http/automation/resume/paused', { ...resume, get: state(completed) })
  const file = completed.body.task.output.filePath
  const before = await outputBytes(file, runDir)
  const remove = await post('removeFromHistory', { id })
  const after = await get(id)
  const retained = await outputBytes(file, runDir)
  assert.deepEqual(retained, before)
  await record('http/automation/removeFromHistory/completed', {
    ...remove,
    get: after,
    retained: { name: retained.name, bytes: retained.bytes, sameBytes: true }
  })

  const {
    body: { id: failedId }
  } = await add('recover-automation.mp4')
  // This fixture starts recovering only after a failed download has been observed.
  await wait(failedId, 'failed')
  server.recover()
  const retry = await post('retry', { id: failedId })
  await record('http/automation/retry/failed', {
    ...retry,
    get: state(await wait(failedId, 'completed'))
  })
}
