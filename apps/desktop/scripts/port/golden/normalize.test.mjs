import assert from 'node:assert/strict'
import { test } from 'node:test'
import { differences, normalize } from './normalize.mjs'

test('comparison preserves array/object type and missing fields', () => {
  assert.equal(differences([], {}).length, 1)
  assert.equal(differences({ items: [] }, { items: {} }).length, 1)
  assert.equal(differences({ title: 'stable' }, {}).length, 1)
})

test('only known MCP JSON text is decoded and its wire type remains visible', () => {
  const text = { status: 200, result: { content: [{ type: 'text', text: '{"title":"stable"}' }] } }
  const object = { status: 200, result: { content: [{ type: 'text', text: { title: 'stable' } }] } }
  assert.ok(differences(normalize(text), normalize(object)).length)
  assert.deepEqual(normalize({ text: '{"title":"stable"}' }), { text: '{"title":"stable"}' })
})

test('normalization preserves stable media facts and fixed fixture clocks', () => {
  const value = {
    sha256: 'a'.repeat(64),
    durationMs: 3750,
    createdAt: 1_735_689_600_000,
    title: 'stable',
    items: [2, 1]
  }
  assert.deepEqual(normalize(value), value)
  assert.deepEqual(normalize({ createdAt: 1_794_986_338_269, port: 27_100 }), {
    createdAt: '<timestamp>',
    port: '<port>'
  })
})

test('generated identity aliases stay visible within each document', () => {
  const a = '01M7PR58GJ8RDW3061N9RZ1DFC'
  const b = '01M7PR58GJ8RDW3061N9RZ1DFD'
  assert.deepEqual(normalize({ id: a, parentId: a, childId: b }), {
    id: '<id:1>',
    parentId: '<id:1>',
    childId: '<id:2>'
  })
})

test('an event cursor keeps its run and loses only its position', () => {
  const run = '3f0c8a52-6f0e-4f0f-9b6a-0d7a6d0f3b11'
  assert.deepEqual(normalize({ next: `${run}.17`, after: '17', page: { next: '2.17' } }), {
    next: '<id:1>.<position>',
    after: '17',
    page: { next: '2.17' }
  })
})

test('the app status loses the versions of the system and keeps those of its tools', () => {
  assert.deepEqual(
    normalize({
      version: '2.4.0',
      platform: 'linux',
      osVersion: 'Linux 7.3.10',
      electronVersion: '43.8.10',
      chromiumVersion: '150.0.7871.250',
      nodeVersion: '24.22.1',
      ytDlp: { nodeVersion: '22.23.4' }
    }),
    {
      version: '2.4.0',
      platform: 'linux',
      osVersion: '<osVersion>',
      electronVersion: '<electronVersion>',
      chromiumVersion: '<chromiumVersion>',
      nodeVersion: '<nodeVersion>',
      ytDlp: { nodeVersion: '22.23.4' }
    }
  )
})

test('only ffmpeg-muxed file sizes are replaced, with every other media fact kept', () => {
  const muxed = {
    output: {
      filePath: '<run>/downloads/loopback-remux/loopback-remux.mkv',
      size: 34_565,
      formatId: 'mp4'
    },
    history: { savedFileName: 'loopback-remux.mkv', fileSize: 34_565 },
    file: {
      size: 34_565,
      name: 'loopback-remux.mkv',
      probe: { format: { format_name: 'matroska,webm', duration: '2.112000', size: '34565' } }
    }
  }
  assert.deepEqual(normalize(muxed), {
    output: {
      filePath: '<run>/downloads/loopback-remux/loopback-remux.mkv',
      size: '<ffmpeg-muxed-size>',
      formatId: 'mp4'
    },
    history: { savedFileName: 'loopback-remux.mkv', fileSize: '<ffmpeg-muxed-size>' },
    file: {
      size: '<ffmpeg-muxed-size>',
      name: 'loopback-remux.mkv',
      probe: {
        format: { format_name: 'matroska,webm', duration: '2.112000', size: '<ffmpeg-muxed-size>' }
      }
    }
  })
  const served = { filePath: '<run>/downloads/loopback-video/loopback-video.mp4', size: 35_476 }
  assert.deepEqual(normalize(served), served)
  const captions = { filePath: '<run>/transcription-downloads/captions.mkv', size: 1234 }
  assert.deepEqual(normalize(captions), captions)
})
