import { describe, expect, it, vi } from 'vitest'

const send = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  BrowserWindow: {
    getAllWindows: () => [{ isDestroyed: () => false, webContents: { id: 1, send } }]
  },
  dialog: {}
}))
vi.mock('../src/main/settings.compatibility', () => ({ settingsManager: {} }))
vi.mock('../src/main/utils/logger', () => ({ scopedLoggers: { engine: {} } }))
vi.mock('../src/main/lib/ffmpeg-manager', () => ({ ffmpegManager: {} }))
vi.mock('../src/main/lib/playable-media', () => ({}))

import {
  getVideoSubtitleExportProgress,
  runExportFfmpeg
} from '../src/main/lib/export-video-subtitles'

/** A small program in place of ffmpeg: it reports half of two seconds, then waits to be stopped. */
const halfway = ['-e', "console.log('out_time=00:00:01.0'); setInterval(() => {}, 1000)"]
const start = (args: string[], duration: number, signal = new AbortController().signal) =>
  runExportFfmpeg(process.execPath, args, duration, signal)

describe('Progress of a subtitle video export', () => {
  it('can be read while the export runs and is gone after it stops', async () => {
    expect(getVideoSubtitleExportProgress()).toBeNull()
    const stop = new AbortController()
    const run = start(halfway, 2000, stop.signal)
    const stopped = expect(run).rejects.toThrow('export cancelled')
    expect(getVideoSubtitleExportProgress()).toEqual({ percent: 0 })
    await vi.waitFor(
      () => expect(getVideoSubtitleExportProgress()).toEqual({ percent: 50 }),
      20_000
    )
    expect(send).toHaveBeenCalledWith('transcript:export-progress', { percent: 50 })
    stop.abort()
    await stopped
    expect(getVideoSubtitleExportProgress()).toBeNull()
  })

  it('has no percent for a video of unknown length and ends with a normal or failed run', async () => {
    const done = start(['-e', ''], 0)
    expect(getVideoSubtitleExportProgress()).toEqual({ percent: null })
    await done
    expect(getVideoSubtitleExportProgress()).toBeNull()
    await expect(start(['-e', 'process.exit(3)'], 0)).rejects.toThrow('code 3')
    expect(getVideoSubtitleExportProgress()).toBeNull()
  })

  it('keeps the progress of a newer export when a replaced one ends', async () => {
    const stop = new AbortController()
    const old = start(['-e', ''], 0)
    const newer = expect(start(halfway, 2000, stop.signal)).rejects.toThrow()
    await old
    expect(getVideoSubtitleExportProgress()).not.toBeNull()
    stop.abort()
    await newer
    expect(getVideoSubtitleExportProgress()).toBeNull()
  })
})
