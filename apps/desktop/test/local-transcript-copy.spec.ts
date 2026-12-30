import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import {
  captureVideo,
  followLocalTranscript,
  saveLocalTranscript
} from '../src/main/lib/legacy/LocalTranscript.driver'
import { saveCopy, transcriptText } from '../src/main/lib/legacy/transcript-copy.driver'

const state = vi.hoisted(() => ({
  source: '',
  status: 'running',
  text: 'Hello',
  listener: (_event: { type: string; taskId: string }) => {},
  unsubscribe: vi.fn(),
  notices: vi.fn()
}))
vi.mock('electron', () => ({
  Notification: class {
    static isSupported() {
      return true
    }
    constructor(options: unknown) {
      state.notices(options)
    }
    on() {}
    show() {}
  }
}))
vi.mock('../src/main/settings.compatibility', () => ({ settingsManager: { get: () => 'en' } }))
vi.mock('../src/main/utils/logger', () => ({ scopedLoggers: { storage: { warn: vi.fn() } } }))
vi.mock('@vidbee/transcription-legacy', () => ({
  listTranscriptionChildren: () => [{ id: 'job' }]
}))
vi.mock('../src/main/lib/queue-ref', () => ({
  getDesktopTaskQueueRef: () => ({
    get: () => ({ status: state.status }),
    subscribe: (listener: typeof state.listener) => {
      state.listener = listener
      return state.unsubscribe
    }
  })
}))
vi.mock('../src/main/lib/transcript-host', () => {
  const record = () => ({
    sourceFilePath: state.source,
    downloadTaskId: 'video',
    segments: [{ startMs: 0, endMs: 900, speakerId: '1', text: state.text }]
  })
  return {
    getTranscriptStore: () => ({ getByTranscriptionTaskId: record }),
    readTranscriptDetail: () => ({ record: record() })
  }
})

let dir: string
const file = (name = 'clip.v2.txt') => join(dir, name)
const request = () => {
  const video = captureVideo(state.source)
  if (!video) {
    throw new Error('No video fixture')
  }
  return { downloadId: 'video', video }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'video-copy-'))
  state.source = file('clip.v2.mp4')
  writeFileSync(state.source, 'synthetic')
  state.status = 'running'
  state.text = 'Hello'
  vi.clearAllMocks()
})
afterEach(() => {
  chmodSync(dir, 0o700)
  rmSync(dir, { recursive: true, force: true })
})

it('matches the timestamped preview and omits speakers', () => {
  expect(
    transcriptText([
      { startMs: 0, endMs: 500, speakerId: '1', text: 'Hi' },
      { startMs: 2264, endMs: 3000, speakerId: '2', text: 'Hello' }
    ])
  ).toBe('00:00.000\nHi\n\n00:02.264\nHello')
})

it('reuses identical text across gaps and preserves edits and symlinks', async () => {
  const { video } = request()
  writeFileSync(file(), 'edits')
  const third = file('clip.v2 (3).txt')
  writeFileSync(third, 'matching')
  const before = statSync(third)
  expect(await saveCopy(video, 'matching')).toBe(third)
  expect(statSync(third).mtimeMs).toBe(before.mtimeMs)
  symlinkSync(state.source, file('clip.v2 (2).txt'))
  expect(await saveCopy(video, 'synthetic')).toBe(file('clip.v2 (4).txt'))
  expect(readFileSync(file(), 'utf8')).toBe('edits')
  expect(readFileSync(state.source, 'utf8')).toBe('synthetic')
})

it('publishes complete files once under concurrent retries', async () => {
  const { video } = request()
  const [a, b, c] = await Promise.all(['one', 'two', 'one'].map((text) => saveCopy(video, text)))
  expect(a).toBe(c)
  expect(readFileSync(a, 'utf8')).toBe('one')
  expect(readFileSync(b, 'utf8')).toBe('two')
  expect(readdirSync(dir)).toHaveLength(3)
})

it('rejects a replaced or missing source', async () => {
  const { video } = request()
  writeFileSync(state.source, 'different size')
  await expect(saveCopy(video, 'test')).rejects.toThrow()
  rmSync(state.source)
  await expect(saveCopy(video, 'test')).rejects.toThrow()
  expect(existsSync(file())).toBe(false)
})

it.effect('saves the current correction without any queue work', () =>
  Effect.gen(function* () {
    state.text = 'Corrected'
    const path = yield* saveLocalTranscript(request())
    expect(readFileSync(path, 'utf8')).toBe('00:00.000\nCorrected')
    expect(state.unsubscribe).not.toHaveBeenCalled()
  })
)

it('waits for the requested job and handles completed reuse', async () => {
  followLocalTranscript(request())
  state.status = 'completed'
  state.listener({ type: 'transition', taskId: 'other' })
  expect(state.unsubscribe).not.toHaveBeenCalled()
  state.listener({ type: 'transition', taskId: 'job' })
  await vi.waitFor(() => expect(state.notices).toHaveBeenCalledTimes(1))
  expect(readFileSync(file(), 'utf8')).toBe('00:00.000\nHello')
  followLocalTranscript(request())
  await vi.waitFor(() => expect(state.notices).toHaveBeenCalledTimes(2))
  expect(readdirSync(dir)).toHaveLength(2)
})

it.each(['failed', 'cancelled', 'completed'])('skips %s jobs without speech', (status) => {
  state.status = status
  if (status === 'completed') {
    state.text = ''
  }
  followLocalTranscript(request())
  expect(state.unsubscribe).toHaveBeenCalledOnce()
  expect(existsSync(file())).toBe(false)
})

it.skipIf(process.getuid?.() === 0)(
  'reports a read-only destination and permits retry',
  async () => {
    state.status = 'completed'
    chmodSync(dir, 0o500)
    followLocalTranscript(request())
    await vi.waitFor(() =>
      expect(state.notices).toHaveBeenCalledWith(expect.objectContaining({ body: file() }))
    )
    expect(existsSync(file())).toBe(false)
    chmodSync(dir, 0o700)
    expect(await saveCopy(request().video, 'retry')).toBe(file())
  }
)
