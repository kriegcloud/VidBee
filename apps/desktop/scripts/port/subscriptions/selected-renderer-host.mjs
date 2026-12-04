import assert from 'node:assert/strict'
import * as Effect from 'effect/Effect'
import * as Logger from 'effect/Logger'
import * as Queue from 'effect/Queue'
import * as AtomRegistry from 'effect/reactivity/AtomRegistry'
import * as Stream from 'effect/Stream'
import { renderer, retained } from './harness.mjs'

export const projectionModule = '@renderer/runtime/SubscriptionProjection.atoms'
export const capabilitiesModule = '@renderer/composition/SubscriptionCapabilitiesProvider'
export const capabilitiesSource = `${renderer}composition/SubscriptionCapabilitiesProvider.tsx`
const projectionSource = `${renderer}runtime/SubscriptionProjection.atoms.ts`
const token = {
  document: 'fixture-document',
  client: '1',
  generation: 1,
  family: 'subscriptions',
  serial: 1
}
const epoch = 'fixture-epoch'
const unwrapArrays = (value) => (Array.isArray(value) ? value[1].map(unwrapArrays) : value)

const dialogCommandOrder = {
  page: {
    create:
      'downloadType downloadQuality downloadContainer url keywords tags onlyDownloadLatest autoDownload downloadDirectory namingTemplate categories enabled checkIntervalMs',
    update:
      'downloadType downloadQuality downloadContainer sourceUrl feedUrl platform keywords tags onlyDownloadLatest autoDownload enabled downloadDirectory namingTemplate categories checkIntervalMs'
  },
  download: {
    create:
      'url keywords tags onlyDownloadLatest autoDownload downloadDirectory categories downloadType downloadQuality downloadContainer namingTemplate enabled checkIntervalMs'
  }
}

function dialogExpectation(baseline) {
  const expected = structuredClone(baseline)
  for (const [, fields] of expected[1]) {
    const traceField = fields.find(([key]) => key === 'trace')
    if (!traceField) {
      continue
    }
    const parent = fields.find(([key]) => key === 'parent')[1]
    const [, trace] = unwrapArrays(traceField[1])
    for (const [, entry] of trace) {
      const order = dialogCommandOrder[parent][entry[0]]
      if (!order) {
        continue
      }
      const [, fields] = entry.at(-1)
      const names = order.split(' ')
      assert.deepEqual(new Set(names), new Set(fields.map(([key]) => key)))
      entry.at(-1)[1] = names.map((name) => fields.find(([key]) => key === name))
    }
    traceField[1] = retained(['array', trace])
  }
  return expected
}

export function selectedProjection(
  load,
  store,
  commands,
  { observe = () => {}, log = () => {} } = {}
) {
  const registry = AtomRegistry.make()
  const { makeSubscriptionAtoms, makeSubscriptionSession, subscriptionState } = load(
    `${renderer}runtime/Subscription.atoms.ts`
  )
  const projection = load(projectionSource)
  const atoms = makeSubscriptionAtoms()
  const state = subscriptionState({ registry, atoms })
  const changes = Effect.runSync(Queue.unbounded())
  let sequence = 0
  const logger = Logger.layer([Logger.make(({ message }) => log(...message))])
  const invoke = (effect) => Effect.runPromise(effect.pipe(Effect.provide(logger)))

  const complete = (name, ...args) =>
    Effect.tryPromise({ try: () => commands[name](...args), catch: (error) => error }).pipe(
      Effect.match({
        onSuccess: (value) => ({ cuts: [], exit: { _tag: 'Success', value } }),
        onFailure: (error) => ({ cuts: [], exit: { _tag: 'Failure', error } })
      })
    )
  const session = makeSubscriptionSession({
    state,
    client: {
      changes: Stream.fromQueue(changes).pipe(Stream.ensuring(Effect.sync(() => observe('close')))),
      list: () => complete('list'),
      resolve: (url) => complete('resolve', url),
      update: ({ id, updates }) => complete('update', id, updates),
      create: ({ payload }) => complete('create', payload),
      remove: ({ id }) => complete('remove', id),
      refresh: ({ id }) => complete('refresh', id),
      queueItem: ({ id, itemId }) => complete('queueItem', id, itemId)
    },
    delivery: {
      applied: (cut) => observe('applied', cut),
      end: (cut) => observe('end', cut),
      awaitCuts: () => Effect.void
    },
    downloads: { token: Effect.succeed(token) }
  })
  const unbind = projection.bindSubscriptionProjection({
    atoms,
    invoke,
    registry,
    session,
    state,
    store
  })
  return {
    load: () => invoke(session.load()),
    register: () => Queue.offerUnsafe(changes, { _tag: 'Registered', token, epoch }),
    publish: (value) =>
      Queue.offerUnsafe(changes, {
        _tag: 'Observation',
        token,
        epoch,
        value,
        sequence: ++sequence
      }),
    close: async (beforeShutdown = () => {}) => {
      try {
        await invoke(session.close())
        unbind()
        registry.dispose()
        beforeShutdown()
      } finally {
        Effect.runSync(Queue.shutdown(changes))
      }
    },
    projection
  }
}

// Project the digest-checked legacy expectation across the explicit ownership
// changes. The candidate trace is compared in full, including every new marker.
export function cutoverExpectation(name, baseline) {
  if (name === 'dialog-parents') {
    return dialogExpectation(baseline)
  }
  if (name === 'renderer-startup') {
    const [layout, _on, page, timer, _event, firstPoll, nextPoll, _off, clear] = baseline[1]
    return {
      ordinary: ['array', [layout, page, timer, firstPoll, nextPoll, clear]],
      developmentReplay: [
        'array',
        [layout, page, timer, clear, layout, timer, firstPoll, nextPoll, clear]
      ]
    }
  }
  if (name !== 'renderer-react') {
    return baseline
  }

  const expected = structuredClone(baseline)
  const fields = (label) => expected[1].find(([, entries]) => entries[0][1] === label)[1]
  const set = (row, key, value) => {
    fields(row).find(([name]) => name === key)[1] = value
  }
  for (const [row, previous] of [
    ['strict-mount', 'subscriptionListeners'],
    ['failed-initial', 'listeners'],
    ['cleanup-pending', 'listeners'],
    ['remount', 'listeners']
  ]) {
    const old = fields(row).find(([key]) => key === previous)
    old.splice(0, 2, 'legacySubscriptionListeners', retained(0))
  }
  // The page ref guards its replay. The layout issues a read on each effect setup.
  const developmentMountReads = ['list', 'list', 'list']
  set('strict-mount', 'calls', retained(developmentMountReads))
  fields('strict-mount').splice(2, 0, ['layoutReads', retained(2)])
  set(
    'remount',
    'calls',
    retained([
      ...developmentMountReads,
      'list',
      'list',
      'update',
      'update',
      'list',
      ...developmentMountReads
    ])
  )
  fields('remount').splice(
    2,
    0,
    ['mountReads', retained(developmentMountReads)],
    ['layoutReads', retained(2)]
  )

  const traceField = fields('final-trace').find(([key]) => key === 'trace')
  // The outer retained value contains the inner retained trace.
  const [, oldTrace] = unwrapArrays(traceField[1])
  const chrome = (entry, action) =>
    entry[1][0] === action && entry[1][1] !== 'subscriptions:updated'
  const subscribe = oldTrace.filter((entry) => chrome(entry, 'on')).slice(0, 8)
  const unsubscribe = oldTrace.filter((entry) => chrome(entry, 'off')).slice(0, 8)
  const replay = [...subscribe, ...unsubscribe, ...subscribe]
  const [list] = oldTrace
  const failures = oldTrace
    .filter(([, parts]) => parts[0] === 'error')
    .slice(0, developmentMountReads.length)
  const views = oldTrace.filter(([, parts]) => parts[0] === 'view')
  const firstView = oldTrace.indexOf(views[0])
  const pendingView = oldTrace.indexOf(views.at(-2))
  const retainedBehavior = oldTrace
    .slice(firstView + 1, pendingView)
    .filter(([, parts]) => parts[0] !== 'on' && parts[0] !== 'off')
  const cut = (action, through) => retained(['changes', action, { token, epoch, through }])
  const empty = views.at(-1)
  traceField[1] = retained([
    'array',
    [
      ...replay,
      cut('applied', 0),
      ...developmentMountReads.map(() => list),
      ...failures,
      views[0],
      cut('applied', 1),
      ...retainedBehavior,
      ...unsubscribe,
      views.at(-2),
      list,
      ...subscribe,
      list,
      ...unsubscribe,
      ...subscribe,
      list,
      empty,
      ...unsubscribe,
      cut('end', 0),
      retained(['changes', 'close']),
      empty
    ]
  ])
  return expected
}
