import assert from 'node:assert/strict'
import { test } from 'node:test'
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
})

test('legacy power-save scan, listener and blocker counts stay as they are', () => {
  const observed: Array<{
    initial: boolean
    trace: Array<ReadonlyArray<string | number | boolean | null>>
  }> = []
  for (const initial of [false, true]) {
    const trace: Array<ReadonlyArray<string | number | boolean | null>> = []
    let listen: ((event: { taskId: string; to: string }) => void) | undefined
    let started = false
    let id = 10
    const queue = {
      list: ({ cursor }) => {
        trace.push(['page', cursor])
        return cursor
          ? {
              tasks: [
                {
                  id: 'processing',
                  status: initial ? 'processing' : 'queued',
                  kind: 'model-download'
                }
              ],
              nextCursor: null
            }
          : {
              tasks: [
                { id: 'running', status: initial ? 'running' : 'paused', kind: 'conversion' }
              ],
              nextCursor: 'next'
            }
      },
      on: (name, fn) => {
        trace.push(['subscribe', name])
        listen = fn
        return () => trace.push(['unsubscribe'])
      }
    }
    const blocker = {
      isStarted: (value) => {
        trace.push(['isStarted', value, started])
        return started
      },
      start: (type) => {
        started = true
        trace.push(['start', type, ++id])
        return id
      },
      stop: (value) => {
        started = false
        trace.push(['stop', value])
        return true
      }
    }
    const stop = startDownloadPowerSaveGuard(queue, blocker)
    if (listen === undefined) {
      throw new Error('missing transition listener')
    }
    for (const [taskId, to] of [
      ['a', 'running'],
      ['a', 'running'],
      ['running', 'completed'],
      ['processing', 'cancelled'],
      ['a', 'processing'],
      ['a', 'paused'],
      ['b', 'running']
    ]) {
      listen({ taskId, to })
    }
    started = false
    listen({ taskId: 'b', to: 'processing' })
    stop()
    stop()
    observed.push({ initial, trace })
  }
  assert.deepEqual(observed, [
    {
      initial: false,
      trace: [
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
    },
    {
      initial: true,
      trace: [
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
    }
  ])
})
