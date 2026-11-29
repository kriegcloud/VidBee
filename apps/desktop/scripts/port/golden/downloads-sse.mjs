import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { get } from 'node:http'
import { Readable } from 'node:stream'
import { until } from './downloads-case-support.mjs'

export async function openObservedEventStream(url, headers) {
  // A dedicated loopback socket makes the accepted server peer distinguishable
  // from the pool used for Automation calls. This executes in the app namespace.
  const request = get(url, { agent: false, headers, signal: AbortSignal.timeout(90_000) })
  const [response] = await once(request, 'response')
  if (response.statusCode !== 200) {
    request.destroy()
    throw new Error(`Event stream failed: ${response.statusCode}`)
  }
  const socket = response.socket
  const address = (port) => `0100007F:${port.toString(16).toUpperCase().padStart(4, '0')}`
  const server = address(socket.remotePort)
  const client = address(socket.localPort)
  const peerState = async () => {
    const tcp = await readFile('/proc/self/net/tcp', 'utf8')
    return tcp
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .find(([, local, remote]) => local === server && remote === client)?.[3]
  }
  try {
    assert.equal(await peerState(), '01', 'Automation SSE server peer must be established')
  } catch (error) {
    request.destroy()
    throw error
  }
  return {
    body: Readable.toWeb(response),
    async observedDisconnect() {
      return until(
        async () => {
          const state = await peerState()
          // TIME_WAIT holds no live server response or file descriptor.
          return socket.closed && (state === undefined || state === '06')
        },
        (closed) => closed,
        'Automation SSE client and accepted server peer closed',
        5000
      )
    }
  }
}

export function automationLifecycle(frames, id, input, state) {
  const [connected, ...events] = frames
  const connectionMessage = 'Automation SSE requires one leading connected frame'
  assert.equal(connected?.event, 'connected', connectionMessage)
  const lifecycle = events.filter(({ event, data }) => {
    assert.notEqual(event, 'connected', connectionMessage)
    assert.equal(event, data.type, 'Automation SSE event name must match payload type')
    return data.taskId === id && event !== 'log' && event !== 'progress'
  })
  const sequence = lifecycle.map(({ event, data }) => [
    event,
    data.type,
    data.type === 'transition' ? data.to : data.task?.status
  ])
  assert.deepEqual(
    sequence,
    [
      ['transition', 'transition', 'queued'],
      ['snapshot-changed', 'snapshot-changed', 'queued'],
      ['transition', 'transition', 'running'],
      ['snapshot-changed', 'snapshot-changed', 'running'],
      ['transition', 'transition', 'cancelled'],
      ['snapshot-changed', 'snapshot-changed', 'cancelled']
    ],
    'ordered Automation SSE lifecycle'
  )
  const [
    { data: queued },
    { data: queuedSnapshot },
    { data: running },
    { data: runningSnapshot },
    { data: cancelled },
    { data: final }
  ] = lifecycle
  assert.equal(queued.from, null, 'Automation SSE queued predecessor')
  for (const snapshot of [queuedSnapshot, runningSnapshot, final]) {
    assert.equal(snapshot.task.id, snapshot.taskId, 'Automation SSE snapshot task ID')
    assert.equal(snapshot.projection?.id, snapshot.taskId, 'Automation SSE snapshot projection ID')
    assert.equal(
      snapshot.projection.internalStatus,
      snapshot.task.status,
      'Automation SSE snapshot internal status'
    )
  }
  for (const [snapshot, publicStatus, attempt] of [
    [queuedSnapshot, 'pending', 0],
    [runningSnapshot, 'downloading', 1]
  ]) {
    assert.equal(snapshot.projection.status, publicStatus, 'Automation SSE snapshot public status')
    assert.equal(snapshot.task.attempt, attempt, 'Automation SSE snapshot attempt')
    assert.ok(snapshot.task.input, 'Automation SSE snapshot input is present')
    assert.equal(snapshot.task.input.kind, input.kind, 'Automation SSE snapshot input kind')
    assert.equal(snapshot.task.input.url, input.url, 'Automation SSE snapshot input URL')
  }
  const transition = ({ type, from, to, taskId }) => ({ type, from, to, taskId })
  return {
    connected,
    running: transition(running),
    cancelled: transition(cancelled),
    finalSnapshot: { type: final.type, ...state({ body: final }) }
  }
}
