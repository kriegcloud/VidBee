import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { it } from '@effect/vitest'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'

const caches = vi.hoisted(() => ({
  cachedPath: vi.fn(),
  getThumbnailUrl: vi.fn(),
  getPosterUrl: vi.fn(),
  userData: ''
}))
vi.mock('electron', () => ({ app: { getPath: () => caches.userData } }))
vi.mock('../src/main/lib/thumbnail-cache', () => ({ thumbnailCache: caches }))
vi.mock('../src/main/lib/local-poster', () => ({ localPosterCache: caches }))

import { downloadPicture } from '../src/main/lib/download-picture'
import { APP_PROTOCOL_SCHEME } from '../src/shared/constants'

const cover = 'https://example.com/cover.webp'
const item = { filePath: '/media/clip.mp4', thumbnail: cover }
const shown = (source: string) => ({
  dataUrl: `data:image/jpeg;base64,${Buffer.from('small').toString('base64')}`,
  source
})

describe('Picture of a stored download', () => {
  beforeEach(async () => {
    vi.resetAllMocks()
    caches.userData = await mkdtemp(path.join(tmpdir(), 'vidbee-picture-'))
    await mkdir(path.join(caches.userData, 'posters'))
    await writeFile(path.join(caches.userData, 'posters', 'x.jpg'), 'small')
    caches.cachedPath.mockResolvedValue(null)
    caches.getPosterUrl.mockResolvedValue(`${APP_PROTOCOL_SCHEME}posters/x.jpg`)
  })
  afterEach(async () => {
    await rm(caches.userData, { recursive: true, force: true })
  })

  it('takes the cover that is on disk already without loading anything', async () => {
    caches.cachedPath.mockResolvedValue('/cache/cover.webp')
    expect(await downloadPicture(item)).toEqual(shown('cover'))
    expect(caches.getPosterUrl).toHaveBeenCalledExactlyOnceWith({ filePath: '/cache/cover.webp' })
    expect(caches.getThumbnailUrl).not.toHaveBeenCalled()
  })

  it('makes a picture from the saved file or folder before it asks the site', async () => {
    expect(await downloadPicture(item)).toEqual(shown('file'))
    expect(caches.getPosterUrl).toHaveBeenCalledWith({ filePath: item.filePath, directory: null })
    await downloadPicture({ outputDirectory: '/media/album', fileCount: 3 })
    expect(caches.getPosterUrl).toHaveBeenLastCalledWith({
      filePath: undefined,
      directory: '/media/album'
    })
    expect(caches.getThumbnailUrl).not.toHaveBeenCalled()
  })

  it('loads the cover from its site only when nothing else is left', async () => {
    caches.getPosterUrl.mockResolvedValueOnce(null)
    caches.cachedPath.mockResolvedValueOnce(null).mockResolvedValueOnce('/cache/cover.webp')
    caches.getThumbnailUrl.mockResolvedValue(`${APP_PROTOCOL_SCHEME}cover.webp`)
    expect(await downloadPicture(item)).toEqual(shown('cover'))
    expect(caches.getThumbnailUrl).toHaveBeenCalledExactlyOnceWith(cover)
  })

  it('never reads a local path that the record names as its cover', async () => {
    caches.getPosterUrl.mockResolvedValue(null)
    expect(await downloadPicture({ thumbnail: '/home/example/private.png' })).toBeNull()
    expect(caches.cachedPath).not.toHaveBeenCalled()
    expect(caches.getThumbnailUrl).not.toHaveBeenCalled()
  })
})
