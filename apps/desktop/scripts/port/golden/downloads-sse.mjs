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

export function automationLifecycle(frames, id, state) {
  const lifecycle = frames.filter(({ event, data }) => {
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
  const [, , { data: running }, , { data: cancelled }, { data: final }] = lifecycle
  const transition = ({ type, from, to, taskId }) => ({ type, from, to, taskId })
  return {
    connected: frames[0],
    running: transition(running),
    cancelled: transition(cancelled),
    finalSnapshot: { type: final.type, ...state({ body: final }) }
  }
}
