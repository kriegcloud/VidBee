import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import { runPowerSaveStep } from '../src/main/lib/DesktopPowerSave.entry'
import { layer } from '../src/main/lib/DesktopPowerSave.layer'
import { DesktopPowerSave } from '../src/main/lib/DesktopPowerSave.service'
import { startDownloadPowerSaveGuard } from '../src/main/lib/download-power-save'
import {
  mediaFileDialogFilters as legacyFilters,
  localMediaKind as legacyKind
} from '../src/main/lib/import-local-media'
import { localMediaKind, mediaFileDialogFilters } from '../src/main/lib/LocalMediaDialog.model'

test('strict dialog values match the legacy module', () => {
  const strictFilters = mediaFileDialogFilters().map((filter) => ({
    extensions: [...filter.extensions],
    name: filter.name
  }))
  assert.deepEqual(strictFilters, legacyFilters())
  for (const path of ['a.MP4', 'a.mp3', '.mp4', 'a.', 'no', 'a.jpeg', 'a.mkv']) {
    assert.equal(localMediaKind(path), legacyKind(path))
  }
  for (const path of ['C:\\dir\\a.mp4\\', 'file.mp4\\', 'file.mp4\\\\']) {
    assert.equal(legacyKind(path), null)
    assert.equal(localMediaKind(path), null)
  }
})

const frozenInactive = [
  ['page', null],
  ['page', 'next'],
  ['subscribe', 'transition'],
  ['start', 'prevent-app-suspension', 11],
  ['isStarted', 11, true],
  ['isStarted', 11, true],
  ['isStarted', 11, true],
  ['isStarted', 11, true],
  ['isStarted', 11, true],
  ['stop', 11],
  ['start', 'prevent-app-suspension', 12],
  ['isStarted', 12, false],
  ['start', 'prevent-app-suspension', 13],
  ['unsubscribe'],
  ['isStarted', 13, true],
  ['stop', 13],
  ['unsubscribe']
]

const frozenActive = [
  ['page', null],
  ['page', 'next'],
  ['subscribe', 'transition'],
  ['start', 'prevent-app-suspension', 11],
  ['isStarted', 11, true],
  ['isStarted', 11, true],
  ['isStarted', 11, true],
  ['isStarted', 11, true],
  ['isStarted', 11, true],
  ['isStarted', 11, true],
  ['stop', 11],
  ['start', 'prevent-app-suspension', 12],
  ['isStarted', 12, false],
  ['start', 'prevent-app-suspension', 13],
  ['unsubscribe'],
  ['isStarted', 13, true],
  ['stop', 13],
  ['unsubscribe']
]

const classicEvents = [
  { taskId: 'a', to: 'running' },
  { taskId: 'a', to: 'running' },
  { taskId: 'running', to: 'completed' },
  { taskId: 'processing', to: 'cancelled' },
  { taskId: 'a', to: 'processing' },
  { taskId: 'a', to: 'paused' },
  { taskId: 'b', to: 'running' }
]

const classicPages = (initial) => [
  {
    cursor: null,
    tasks: [{ id: 'running', status: initial ? 'running' : 'paused', kind: 'conversion' }],
    nextCursor: 'next'
  },
  {
    cursor: 'next',
    tasks: [
      { id: 'processing', status: initial ? 'processing' : 'queued', kind: 'model-download' }
    ],
    nextCursor: null
  }
]

const classicShape = (trace) =>
  trace.map((entry) => {
    if (entry[0] === 'list') {
      return ['page', entry[1]]
    }
    if (entry[0] === 'stop') {
      return ['stop', entry[1]]
    }
    return entry
  })

const idsOf = (trace, name) =>
  trace
    .filter((entry) => entry[0] === name && typeof entry[1] === 'number')
    .map((entry) => entry[1])

const startedIds = (trace) =>
  trace.filter((entry) => entry[0] === 'start' && entry.length === 3).map((entry) => entry[2])

const makeCore = (options) => {
  const trace: (string | number | boolean | null)[][] = []
  let started = false
  let id = 10
  let listener: ((event: { taskId: string; to: string }) => void) | undefined
  let unsubscribes = 0
  let stopCalls = 0
  let startThrew = false
  const list = (request) => {
    const cursor = request.cursor ?? null
    const limit = request.limit
    if (options.listThrows) {
      trace.push(['list', cursor, limit])
      throw options.listError
    }
    const page = options.pages.find((item) => item.cursor === cursor) ?? {
      tasks: [],
      nextCursor: null
    }
    trace.push(['list', cursor, limit, page.nextCursor, page.tasks.length])
    return {
      tasks: page.tasks.map((task) => ({ id: task.id, status: task.status, kind: task.kind })),
      nextCursor: page.nextCursor
    }
  }
  const subscribe = (name, fn) => {
    trace.push(['subscribe', name])
    listener = fn
    return () => {
      unsubscribes += 1
      trace.push(['unsubscribe'])
    }
  }
  const emit = (event) => {
    if (listener === undefined) {
      throw new Error('missing transition listener')
    }
    listener(event)
  }
  const isStarted = (value) => {
    trace.push(['isStarted', value, started])
    return started
  }
  const start = (type) => {
    if (options.startThrows === 'once' && !startThrew) {
      startThrew = true
      trace.push(['start', type])
      throw options.startError
    }
    const next = ++id
    started = true
    trace.push(['start', type, next])
    if (options.reenterStart && next === 11) {
      emit({ taskId: 'nested', to: 'running' })
    }
    return next
  }
  const stop = (value) => {
    stopCalls += 1
    if (options.stopThrowsOnce && stopCalls === 1) {
      trace.push(['stop', value])
      throw options.stopError
    }
    started = false
    trace.push(['stop', value, true])
    if (options.reenterStop && stopCalls === 1) {
      emit({ taskId: 'revived', to: 'running' })
    }
    return true
  }
  return {
    trace,
    unsubscribes: () => unsubscribes,
    emit,
    setStarted: (value) => {
      started = value
    },
    queue: {
      list: ({ cursor, limit }) => list({ cursor, limit }),
      on: (name, fn) => subscribe(name, fn)
    },
    blocker: { isStarted, start, stop },
    effectQueue: {
      list: (request) =>
        Effect.sync(() => list({ cursor: request?.cursor ?? null, limit: request?.limit })),
      on: (type, fn) => Effect.sync(() => subscribe(type, fn))
    },
    effectBlocker: {
      isStarted: (value) => Effect.sync(() => isStarted(value)),
      start: (type) => Effect.sync(() => start(type)),
      stop: (value) => Effect.sync(() => stop(value))
    }
  }
}

const drive = (kind, guard, options) => {
  const core = makeCore(options)
  const errors: unknown[] = []
  let stop: (() => void) | undefined
  try {
    stop =
      kind === 'legacy'
        ? startDownloadPowerSaveGuard(core.queue, core.blocker)
        : runPowerSaveStep(guard.startGuard(core.effectQueue, core.effectBlocker))
  } catch (error) {
    errors.push(error)
  }
  for (const event of options.events ?? []) {
    try {
      core.emit(event)
    } catch (error) {
      errors.push(error)
    }
  }
  if (options.clearStarted) {
    core.setStarted(false)
  }
  if (options.afterClear) {
    try {
      core.emit(options.afterClear)
    } catch (error) {
      errors.push(error)
    }
  }
  if (stop) {
    const times = options.cleanups ?? 2
    for (let index = 0; index < times; index += 1) {
      try {
        stop()
      } catch (error) {
        errors.push(error)
      }
    }
  }
  return { trace: core.trace, errors, unsubscribes: core.unsubscribes() }
}

const sameErrors = (left, right) => {
  assert.equal(left.length, right.length)
  for (let index = 0; index < left.length; index += 1) {
    assert.equal(left[index], right[index])
  }
}

test('legacy and strict power-save traces match on every scripted queue', () => {
  const guard = runPowerSaveStep(
    Effect.flatMap(DesktopPowerSave, (service) => Effect.succeed(service)).pipe(
      Effect.provide(layer)
    )
  )
  const runBoth = (options) => {
    const legacy = drive('legacy', guard, options)
    const strict = drive('strict', guard, options)
    assert.deepEqual(strict.trace, legacy.trace)
    sameErrors(strict.errors, legacy.errors)
    assert.equal(strict.unsubscribes, legacy.unsubscribes)
    return legacy
  }

  for (const initial of [false, true]) {
    const classic = runBoth({
      pages: classicPages(initial),
      events: classicEvents,
      clearStarted: true,
      afterClear: { taskId: 'b', to: 'processing' }
    })
    assert.deepEqual(classicShape(classic.trace), initial ? frozenActive : frozenInactive)
    for (const entry of classic.trace) {
      if (entry[0] === 'list') {
        assert.equal(entry[2], 200)
      }
    }
  }

  const paged = runBoth({
    pages: [
      { cursor: null, tasks: [], nextCursor: 'p2' },
      { cursor: 'p2', tasks: [{ id: 'idle', status: 'paused' }], nextCursor: 'p3' },
      { cursor: 'p3', tasks: [{ id: 'live', status: 'processing' }], nextCursor: null }
    ]
  })
  assert.deepEqual(
    paged.trace.filter((entry) => entry[0] === 'list').map((entry) => entry[1]),
    [null, 'p2', 'p3']
  )
  assert.deepEqual(startedIds(paged.trace), [11])
  assert.deepEqual(idsOf(paged.trace, 'stop'), [11])

  const emptyCursor = runBoth({
    pages: [
      { cursor: null, tasks: [], nextCursor: '' },
      { cursor: '', tasks: [{ id: 'hidden', status: 'running' }], nextCursor: null }
    ]
  })
  assert.equal(emptyCursor.trace.filter((entry) => entry[0] === 'list').length, 1)
  assert.equal(
    emptyCursor.trace.some((entry) => entry[0] === 'start'),
    false
  )

  const outsideClear = runBoth({
    pages: classicPages(true),
    clearStarted: true
  })
  assert.equal(
    outsideClear.trace.some((entry) => entry[0] === 'stop'),
    false
  )
  assert.deepEqual(startedIds(outsideClear.trace), [11])
  assert.ok(outsideClear.trace.some((entry) => entry[0] === 'isStarted' && entry[2] === false))

  const reenteredStop = runBoth({
    pages: [{ cursor: null, tasks: [{ id: 'a', status: 'running' }], nextCursor: null }],
    events: [{ taskId: 'a', to: 'paused' }],
    reenterStop: true
  })
  const leakedStop = startedIds(reenteredStop.trace).filter(
    (id) => !idsOf(reenteredStop.trace, 'stop').includes(id)
  )
  assert.deepEqual(leakedStop, [12])

  const reenteredStart = runBoth({
    pages: [{ cursor: null, tasks: [{ id: 'a', status: 'running' }], nextCursor: null }],
    reenterStart: true
  })
  const leakedStart = startedIds(reenteredStart.trace).filter(
    (id) => !idsOf(reenteredStart.trace, 'stop').includes(id)
  )
  assert.deepEqual(startedIds(reenteredStart.trace), [11, 12])
  assert.deepEqual(leakedStart, [12])

  const initialStart = new Error('initial-start')
  const initialFailure = runBoth({
    pages: [{ cursor: null, tasks: [{ id: 'a', status: 'running' }], nextCursor: null }],
    startThrows: 'once',
    startError: initialStart
  })
  sameErrors(initialFailure.errors, [initialStart])
  assert.equal(initialFailure.unsubscribes, 0)
  assert.equal(
    initialFailure.trace.some((entry) => entry[0] === 'subscribe'),
    true
  )

  const laterStart = new Error('later-start')
  const laterFailure = runBoth({
    pages: [{ cursor: null, tasks: [], nextCursor: null }],
    events: [
      { taskId: 'a', to: 'running' },
      { taskId: 'a', to: 'running' }
    ],
    startThrows: 'once',
    startError: laterStart
  })
  sameErrors(laterFailure.errors, [laterStart])
  assert.deepEqual(startedIds(laterFailure.trace), [11])

  const stopError = new Error('stop-threw')
  const stopFailure = runBoth({
    pages: [{ cursor: null, tasks: [{ id: 'a', status: 'running' }], nextCursor: null }],
    events: [{ taskId: 'a', to: 'paused' }],
    stopThrowsOnce: true,
    stopError
  })
  sameErrors(stopFailure.errors, [stopError])
  assert.equal(stopFailure.trace.filter((entry) => entry[0] === 'stop').length, 2)
  assert.deepEqual(idsOf(stopFailure.trace, 'stop'), [11, 11])

  const listError = new Error('list-threw')
  const listFailure = runBoth({
    pages: [{ cursor: null, tasks: [{ id: 'a', status: 'running' }], nextCursor: null }],
    listThrows: true,
    listError
  })
  sameErrors(listFailure.errors, [listError])
  assert.equal(
    listFailure.trace.some((entry) => entry[0] === 'subscribe'),
    false
  )

  const duplicates = runBoth({
    pages: [
      {
        cursor: null,
        tasks: [
          { id: 'dup', status: 'running' },
          { id: 'dup', status: 'running' }
        ],
        nextCursor: null
      }
    ]
  })
  assert.deepEqual(startedIds(duplicates.trace), [11])
  assert.deepEqual(idsOf(duplicates.trace, 'stop'), [11])

  const unknown = runBoth({
    pages: [{ cursor: null, tasks: [{ id: 'known', status: 'running' }], nextCursor: null }],
    events: [{ taskId: 'unknown', to: 'paused' }]
  })
  assert.deepEqual(startedIds(unknown.trace), [11])
  assert.deepEqual(idsOf(unknown.trace, 'stop'), [11])
})

test('runPowerSaveStep throws the failure Effect.runSync squashes from a die followed by a fail', () => {
  const defect = new Error('die-then-fail-defect')
  const failure = new Error('die-then-fail-failure')
  const effect = Effect.failCause(
    Cause.fromReasons([Cause.makeDieReason(defect), Cause.makeFailReason(failure)])
  )
  let stepped: unknown
  let synced: unknown
  try {
    runPowerSaveStep(effect)
  } catch (error) {
    stepped = error
  }
  try {
    Effect.runSync(effect)
  } catch (error) {
    synced = error
  }
  assert.equal(stepped, failure)
  assert.equal(synced, failure)
  assert.equal(stepped, synced)
})
