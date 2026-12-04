import { describe, expect, it } from '@effect/vitest'
import {
  rpcChannels,
  summarizeFrame
} from '../../../../../scripts/desktop-foundation/binding-trace.mjs'
import { packagedArguments } from './packaged-fixtures.mjs'
import { assessSubscriptionJourney } from './packaged-rpc-assess.mjs'

const url = 'vidbee://renderer/index.html#/'
const fixture = {
  firstPoll: [{ start: 0, delay: 5000, ticks: [5000] }],
  secondPoll: [{ start: 5000, delay: 5000, ticks: [10_000] }],
  feedUrl: 'http://127.0.0.1:1234/rpc-feed.xml',
  profileUrl: 'https://www.tiktok.com/@fixture',
  id: 'synthetic-feed',
  itemId: 'original',
  firstItem: 'Packaged RPC original',
  nextItem: 'Packaged RPC revision'
}
const wrap = (value) => {
  if (typeof value === 'string') {
    return { t: 's', v: value }
  }
  if (Array.isArray(value)) {
    return { t: 'a', v: value.map(wrap) }
  }
  return { t: 'o', v: Object.entries(value).map(([key, entry]) => [key, wrap(entry)]) }
}

function replay(secondPollOffsets = [5000]) {
  let at = 0
  const trace = []
  const add = (event) => trace.push({ ...event, at, seq: trace.length + 1 })
  const mark = (name) => add({ kind: 'mark', name })
  let owner = 0
  let id = 0
  const frames = (message) =>
    summarizeFrame(JSON.stringify({ session: `1/${owner}`, client: 2, message }))
  const send = (message) =>
    add({ kind: 'send', channel: rpcChannels.message, sender: 1, frame: frames(message) })
  const deliver = (message) =>
    add({ kind: 'deliver', channel: rpcChannels.message, target: 1, frame: frames(message) })
  const token = (family, serial) => ({
    document: `1/${owner}`,
    client: '2',
    generation: owner + 20,
    family,
    serial
  })
  const open = (tag, payload) => {
    const requestId = String(++id)
    send({ _tag: 'Request', id: requestId, tag, payload })
    return requestId
  }
  const operation = (tag, payload, result = {}, cuts = []) => {
    const requestId = open(tag, payload)
    deliver({
      _tag: 'Exit',
      requestId,
      exit: { _tag: 'Success', value: { exit: { _tag: 'Success', value: result }, cuts } }
    })
  }
  let subscriptions
  let downloads
  let changes
  let watch
  const load = () => operation('Subscriptions.List', { token: subscriptions })
  const boot = (name) => {
    mark(name)
    owner++
    add({ kind: 'navigate', target: 1, url })
    add({ kind: 'connect', sender: 1, url, session: `1/${owner}` })
    downloads = token('downloads', 1)
    subscriptions = token('subscriptions', 2)
    watch = open('Downloads.Watch')
    deliver({
      _tag: 'Chunk',
      requestId: watch,
      values: [{ _tag: 'Registered', token: downloads, epoch: 'build' }]
    })
    changes = open('Subscriptions.Changes')
    deliver({
      _tag: 'Chunk',
      requestId: changes,
      values: [{ _tag: 'Registered', token: subscriptions }]
    })
    add({ kind: 'invoke', sender: 1, channel: 'download.getActiveDownloads' })
    load()
  }
  const page = (name) => {
    mark(name)
    add({ kind: 'navigate', target: 1, url: `${url}subscriptions`, sameDocument: true })
    load()
    const start = at
    for (const offset of name === 'second-page' ? secondPollOffsets : [5000]) {
      at = start + offset
      load()
    }
  }
  const delivery = () => ({ subscriptions, downloads })
  const snapshot = (title, downloadId) => {
    const items = [{ id: fixture.itemId, title, ...(downloadId ? { downloadId } : {}) }]
    const rows = title ? [{ id: fixture.id, title: 'Packaged RPC feed', items }] : []
    add({
      kind: 'deliver',
      channel: 'subscriptions:updated',
      target: 1,
      rows: rows.map((row) => ({ id: row.id, items: row.items }))
    })
    deliver({
      _tag: 'Chunk',
      requestId: changes,
      values: [{ _tag: 'Observation', token: subscriptions, sequence: id, value: wrap(rows) }]
    })
    send({ _tag: 'Ack', requestId: changes })
  }
  boot('first-boot')
  page('first-page')
  mark('add')
  operation('Files.SelectDirectory')
  operation('Subscriptions.Resolve', { url: fixture.feedUrl })
  operation('Subscriptions.Create', {
    input: { url: fixture.feedUrl, autoDownload: { _tag: 'RpcValue', value: false } },
    delivery: delivery()
  })
  snapshot(fixture.firstItem)
  mark('disable')
  operation('Subscriptions.Update', {
    id: fixture.id,
    updates: { enabled: { _tag: 'RpcValue', value: false } },
    delivery: { subscriptions }
  })
  operation('Subscriptions.Refresh', {
    id: { _tag: 'RpcValue', value: fixture.id },
    delivery: delivery()
  })
  mark('queue')
  operation(
    'Subscriptions.QueueItem',
    { id: fixture.id, itemId: fixture.itemId, delivery: delivery() },
    true,
    [{ token: downloads, epoch: 'build', through: 1 }]
  )
  deliver({
    _tag: 'Chunk',
    requestId: watch,
    values: [
      {
        _tag: 'Observation',
        token: downloads,
        epoch: 'build',
        sequence: 1,
        value: wrap({ _tag: 'Queued', item: { id: 'task-one' } })
      }
    ]
  })
  snapshot(fixture.firstItem, 'task-one')
  mark('home')
  mark('profile')
  operation('Files.SelectDirectory')
  operation('Subscriptions.Resolve', { url: fixture.profileUrl })
  boot('second-boot')
  page('second-page')
  mark('refresh')
  operation('Subscriptions.Refresh', {
    id: { _tag: 'RpcValue', value: fixture.id },
    delivery: delivery()
  })
  snapshot(fixture.nextItem)
  mark('remove')
  operation('Subscriptions.Remove', { id: fixture.id, delivery: delivery() }, true)
  snapshot()
  mark('done')
  return trace
}

const request = (trace, tag) => trace.find((event) => event.frame?.procedure === tag)
const insertBefore = (trace, before, event) => {
  trace.splice(trace.indexOf(before), 0, structuredClone(event))
  trace.forEach((entry, index) => {
    entry.seq = index + 1
  })
}

describe('packaged selected subscription RPC assessment', () => {
  it('accepts the expected wire and lifecycle with real RPC frame summaries', () => {
    expect(assessSubscriptionJourney(replay(), fixture)).toEqual([])
  })

  it('matches a delayed callback and the following on-time callback to separate reads', () => {
    const trace = replay([9700, 10_000])
    const clocks = {
      ...fixture,
      secondPoll: [{ start: 5000, delay: 5000, ticks: [14_700, 15_000] }]
    }
    expect(assessSubscriptionJourney(trace, clocks)).toEqual([])
    const accelerated = {
      ...fixture,
      secondPoll: [{ start: 5000, delay: 5000, ticks: [14_000, 14_100] }]
    }
    expect(assessSubscriptionJourney(trace, accelerated).join(' ')).toContain(
      'ahead of its five-second schedule'
    )
  })

  it('rejects a poll without a renderer tick and two timers on one page', () => {
    const missing = { ...fixture, secondPoll: [{ ...fixture.secondPoll[0], ticks: [] }] }
    expect(assessSubscriptionJourney(replay(), missing).join(' ')).toContain('duplicate List')
    const doubled = { ...fixture, firstPoll: [...fixture.firstPoll, ...fixture.firstPoll] }
    expect(assessSubscriptionJourney(replay(), doubled).join(' ')).toContain(
      'expected one five-second'
    )
  })

  it.each([
    ['Create', 'autoDownload', 'manual queueing'],
    ['Update', 'enabled', 'disable the synthetic feed'],
    ['Refresh', 'id', 'targeted the wrong feed']
  ])('rejects a malformed optional field on %s', (procedure, key, message) => {
    const trace = replay()
    request(trace, `Subscriptions.${procedure}`).frame.subscription[key]._tag = 'RpcUndefined'
    expect(assessSubscriptionJourney(trace, fixture).join(' ')).toContain(message)
  })

  it.each([
    [
      'a legacy invoke even before connect',
      (trace) => {
        insertBefore(
          trace,
          trace.find(({ kind }) => kind === 'connect'),
          { kind: 'invoke', sender: 1, channel: 'subscriptions.list' }
        )
      },
      /legacy subscription invoke/
    ],
    [
      'a List sent before Registered',
      (trace) => {
        const list = request(trace, 'Subscriptions.List')
        const registered = trace.find((event) =>
          event.frame?.values?.some((entry) => entry.token.family === 'subscriptions')
        )
        insertBefore(trace, registered, list)
      },
      /List did not wait/
    ],
    [
      'a hidden Downloads.Watch with a foreign session',
      (trace) => {
        const watch = structuredClone(request(trace, 'Downloads.Watch'))
        watch.frame.session = '999/1'
        insertBefore(trace, trace.at(-1), watch)
      },
      /outside either measured visible document/
    ],
    [
      'a duplicate Downloads.Watch on the visible session',
      (trace) => {
        const watch = request(trace, 'Downloads.Watch')
        insertBefore(trace, watch, watch)
      },
      /exactly one Downloads.Watch/
    ],
    [
      'a duplicate startup List beside the real mount List',
      (trace) => {
        const list = request(trace, 'Subscriptions.List')
        insertBefore(trace, list, list)
      },
      /first-boot: expected/
    ],
    [
      'a duplicate poll',
      (trace) => {
        const list = trace.filter((event) => event.frame?.procedure === 'Subscriptions.List')[2]
        insertBefore(trace, list, list)
      },
      /duplicate List/
    ],
    [
      'a different owner with apparently matching request tokens',
      (trace) => {
        for (const event of trace) {
          const tokens = [
            ...(event.frame?.values ?? []).map((value) => value.token),
            event.frame?.subscription?.downloads
          ]
          for (const token of tokens) {
            if (token?.document === '1/1' && token.family === 'downloads') {
              token.generation++
            }
          }
        }
      },
      /different owners/
    ],
    [
      'a wrong token serial for real queue admission',
      (trace) => {
        request(trace, 'Subscriptions.QueueItem').frame.subscription.downloads.serial++
      },
      /QueueItem used the wrong downloads token/
    ],
    [
      'a right-looking observation delivered to another webContents',
      (trace) => {
        const revised = trace.find((event) =>
          event.frame?.values?.some((value) =>
            value.rows?.some((row) => row.items.some((item) => item.title === fixture.nextItem))
          )
        )
        revised.target = 5
      },
      /Missing Changes observation for refreshed revision/
    ],
    [
      'a successful outer Exit hiding an operation failure',
      (trace) => {
        const call = request(trace, 'Subscriptions.QueueItem')
        trace.find(
          (event) => event.frame?.tag === 'Exit' && event.frame.requestId === call.frame.id
        ).frame.completion.exit = 'Failure'
      },
      /QueueItem has no unique successful operation completion/
    ],
    [
      'duplicate selected queue requests beside real success',
      (trace) => {
        const queue = request(trace, 'Subscriptions.QueueItem')
        insertBefore(trace, queue, queue)
      },
      /queue: expected/
    ],
    [
      'a native queue result without a matching admitted download',
      (trace) => {
        const admitted = trace.find((event) =>
          event.frame?.values?.some((value) => value.queuedDownloadId)
        )
        admitted.frame.values[0].queuedDownloadId = 'other-task'
      },
      /no matching native Downloads.Watch admission/
    ],
    [
      'a download admission without the request delivery cut',
      (trace) => {
        const done = trace.find((event) => event.frame?.completion?.cuts?.length)
        done.frame.completion.cuts = []
      },
      /omitted the matching download delivery cut/
    ],
    [
      'an old observation delivered after reload',
      (trace) => {
        const old = trace.find((event) =>
          event.frame?.values?.some((entry) => entry.tag === 'Observation')
        )
        insertBefore(trace, trace.at(-1), old)
      },
      /frame delivered to replaced session/
    ],
    [
      'legacy broadcasts with no native acknowledgement',
      (trace) => {
        const ack = trace.findIndex((event) => event.frame?.tag === 'Ack')
        trace.splice(ack, 1)
      },
      /Missing renderer Ack for created feed/
    ],
    [
      'native delivery with the retained legacy route removed',
      (trace) => {
        const legacy = trace.findIndex((event) => event.channel === 'download.getActiveDownloads')
        trace.splice(legacy, 1)
      },
      /retained legacy active-download invoke missing/
    ]
  ])('rejects %s', (_name, mutate, reason) => {
    const trace = replay()
    mutate(trace)
    expect(assessSubscriptionJourney(trace, fixture).some((failure) => reason.test(failure))).toBe(
      true
    )
  })

  it('keeps the immutable observer argument contract', () => {
    expect(packagedArguments([])).toBeUndefined()
    expect(packagedArguments(['--build', '/tmp/candidate'])).toBe('/tmp/candidate')
    for (const args of [
      ['--record'],
      ['--build', '/tmp/candidate', '--record'],
      ['--selected-rpc']
    ]) {
      expect(() => packagedArguments(args)).toThrow(/packaged recording is frozen/)
    }
  })
})
