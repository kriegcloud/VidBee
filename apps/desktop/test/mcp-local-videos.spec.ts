import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, vi } from 'vitest'
import type { LocalVideosShape } from '../src/main/lib/LocalVideos.service'

const host = vi.hoisted(() => ({
  list: vi.fn<LocalVideosShape['list']>(),
  probe: vi.fn<LocalVideosShape['probe']>(),
  trash: vi.fn<LocalVideosShape['trash']>()
}))
vi.mock('../src/main/lib/legacy/LocalVideos.driver', () => ({ localVideos: host }))

import { createMcpLocalVideoTools } from '../src/main/mcp/local-video-tools'
import { DesktopOperationError } from '../src/shared/DesktopOperation.errors'
import { type LocalVideo, maxProbedVideos } from '../src/shared/LocalVideos.model'

const tools = createMcpLocalVideoTools()
const find = (name: string) => {
  const tool = tools.find((entry) => entry.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return tool
}
// An agent gets the answer as JSON and sends parts of it back.
const invoke = async (name: string, input: unknown, signal = new AbortController().signal) =>
  JSON.parse(JSON.stringify(await find(name).execute(input, signal)))

const video = (name: string, mtimeMs: number, more: Partial<LocalVideo> = {}): LocalVideo => ({
  path: `/videos/${name}`,
  size: 10,
  mtimeMs,
  name,
  folder: '',
  library: null,
  ...more
})
const known = { downloadId: 'known', transcript: true }
const revision = ({ path, size, mtimeMs }: LocalVideo) => ({ path, size, mtimeMs })

let disk: LocalVideo[]
beforeEach(() => {
  vi.resetAllMocks()
  disk = [
    video('old.mp4', 1),
    video('b.mp4', 5.25),
    video('new.mp4', 9, { library: known }),
    video('a.mp4', 5.25)
  ]
  host.list.mockImplementation((source) => {
    const videos =
      source._tag === 'Folder'
        ? disk
        : source.paths.flatMap((path) => disk.filter((entry) => entry.path === path))
    return Effect.succeed({
      name: 'videos',
      videos,
      folders: 2,
      linkedFolders: 3,
      otherVideos: 4,
      unreadable: 1,
      truncated: false
    })
  })
  host.probe.mockImplementation((videos) =>
    Effect.succeed(
      videos.map(({ path }) =>
        path.includes('broken')
          ? { _tag: 'Unreadable', path }
          : {
              _tag: 'Known',
              path,
              width: path.length,
              height: 1080,
              durationMs: 4000,
              videoCodec: 'h264',
              audioCodec: null
            }
      )
    )
  )
  host.trash.mockImplementation((videos) =>
    Effect.succeed({ trashed: videos.map(({ path }) => path), failed: [] })
  )
})

describe('MCP tools for the videos of a folder', () => {
  it('asks for approval only where files leave their place', () => {
    expect(
      Object.fromEntries(
        tools.map(({ definition: { name, annotations } }) => [
          name,
          [annotations?.readOnlyHint, annotations?.destructiveHint]
        ])
      )
    ).toEqual({
      list_folder_videos: [true, false],
      preview_trash_videos: [true, false],
      trash_videos: [false, true]
    })
  })

  it('lists a folder newest first with its subfolders unless the agent leaves them out', async () => {
    const listing = await invoke('list_folder_videos', { path: '/videos/' })
    expect(host.list).toHaveBeenLastCalledWith({
      _tag: 'Folder',
      path: '/videos',
      recursive: true
    })
    expect(listing).toEqual({
      name: 'videos',
      total: 4,
      folders: 2,
      linkedFolders: 3,
      otherVideos: 4,
      unreadable: 1,
      truncated: false,
      videos: ['new.mp4', 'a.mp4', 'b.mp4', 'old.mp4'].map((name) =>
        disk.find((entry) => entry.name === name)
      ),
      nextCursor: null
    })
    expect(host.probe).not.toHaveBeenCalled()

    await invoke('list_folder_videos', { path: '/videos', recursive: false })
    expect(host.list).toHaveBeenLastCalledWith({
      _tag: 'Folder',
      path: '/videos',
      recursive: false
    })
  })

  it('pages without losing or repeating a file when the folder changes in between', async () => {
    const page = { path: '/videos', limit: 2 }
    const first = await invoke('list_folder_videos', page)
    expect(first.videos.map(({ name }: LocalVideo) => name)).toEqual(['new.mp4', 'a.mp4'])

    // The last file of the page is gone and a newer one has arrived.
    disk = [video('newest.mp4', 10), ...disk.filter(({ name }) => name !== 'a.mp4')]
    const second = await invoke('list_folder_videos', { ...page, cursor: first.nextCursor })
    expect(second.videos.map(({ name }: LocalVideo) => name)).toEqual(['b.mp4', 'old.mp4'])
    expect(second.nextCursor).toBeNull()
  })

  it('measures only the files of the page, in batches that the window could send too', async () => {
    disk = Array.from({ length: 50 }, (_, index) => video(`${index}.mp4`, 100 - index))
    disk[1] = video('broken.mp4', 99)
    const { videos } = await invoke('list_folder_videos', {
      path: '/videos',
      details: true,
      limit: 40
    })
    expect(videos).toHaveLength(40)
    expect(videos[0]).toEqual({
      ...disk[0],
      details: {
        width: '/videos/0.mp4'.length,
        height: 1080,
        durationMs: 4000,
        videoCodec: 'h264',
        audioCodec: null
      }
    })
    expect(videos[1]).toEqual({ ...disk[1], details: null })
    expect(videos[39].details.width).toBe('/videos/39.mp4'.length)
    const batches = host.probe.mock.calls.map(([batch]) => batch)
    expect(batches.map((batch) => batch.length)).toEqual([maxProbedVideos, 40 - maxProbedVideos])
    expect(batches.flat()).toEqual(disk.slice(0, 40).map(revision))
  })

  it('trashes what the preview showed, with the sizes and times of the preview', async () => {
    const preview = await invoke('preview_trash_videos', {
      paths: ['/videos/new.mp4', '/videos/gone.mp4', '/videos/b.mp4', '/videos/new.mp4']
    })
    expect(preview).toEqual({
      videos: [
        { path: '/videos/new.mp4', size: 10, mtimeMs: 9 },
        { path: '/videos/b.mp4', size: 10, mtimeMs: 5.25 }
      ],
      totalBytes: 20,
      missing: ['/videos/gone.mp4'],
      library: [{ path: '/videos/new.mp4', ...known }]
    })
    expect(host.trash).not.toHaveBeenCalled()

    const answer = {
      trashed: ['/videos/new.mp4'],
      failed: [{ path: '/videos/b.mp4', reason: 'changed' as const }]
    }
    host.trash.mockReturnValue(Effect.succeed(answer))
    const { videos } = preview
    expect(await invoke('trash_videos', { videos, confirm: true })).toEqual(answer)
    expect(host.trash).toHaveBeenCalledExactlyOnceWith(videos)
  })

  it('moves nothing without a confirmation, a complete revision or a path of a video', async () => {
    const [target] = disk.map(revision)
    const document = { ...target, path: '/home/user/letter.odt' }
    for (const input of [
      { videos: [target] },
      { videos: [target], confirm: false },
      { videos: [], confirm: true },
      { videos: [{ path: target?.path }], confirm: true },
      { videos: [document], confirm: true },
      { videos: [target, { ...target, path: 'old.mp4' }], confirm: true },
      { videos: [{ ...target, path: '/videos/../old.mp4' }], confirm: true },
      { videos: [target], paths: ['/videos/b.mp4'], confirm: true }
    ]) {
      await expect(invoke('trash_videos', input), JSON.stringify(input)).rejects.toThrow()
    }
    await expect(invoke('preview_trash_videos', { paths: [document.path] })).rejects.toThrow(
      'list_folder_videos'
    )
    await expect(
      invoke('trash_videos', { videos: [target], confirm: true }, AbortSignal.abort())
    ).rejects.toThrow()
    expect(host.trash).not.toHaveBeenCalled()
  })

  it('rejects a relative folder and passes on why a folder cannot be read', async () => {
    await expect(invoke('list_folder_videos', { path: 'videos' })).rejects.toThrow()
    await expect(
      invoke('list_folder_videos', { path: '/videos', cursor: '/videos/a.mp4' })
    ).rejects.toThrow()
    expect(host.list).not.toHaveBeenCalled()
    host.list.mockReturnValue(
      Effect.fail(
        DesktopOperationError.make({
          operation: 'LocalVideos.List',
          message: 'The folder /videos cannot be read.'
        })
      )
    )
    await expect(invoke('list_folder_videos', { path: '/videos' })).rejects.toThrow(
      'The folder /videos cannot be read.'
    )
  })

  it('stops measuring when the agent cancels the call', async () => {
    const request = new AbortController()
    let stopped = false
    host.probe.mockReturnValue(
      Effect.never.pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            stopped = true
          })
        )
      )
    )
    const call = invoke('list_folder_videos', { path: '/videos', details: true }, request.signal)
    await vi.waitFor(() => expect(host.probe).toHaveBeenCalled())
    request.abort()
    await expect(call).rejects.toThrow()
    expect(stopped).toBe(true)
  })
})
