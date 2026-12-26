import { copyFile, mkdir, symlink, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Reads of the videos in a folder that does not belong to the library.
export const LOCAL_VIDEO_READ_TOOLS = ['list_folder_videos', 'preview_trash_videos']

const clip = fileURLToPath(new URL('./fixtures/downloads-artifact.mp4', import.meta.url))

/** Two clips, one of them in a folder below, a broken video, a kind that is not shown and a link. */
async function buildFolder(folder) {
  const trip = path.join(folder, 'Trip')
  await mkdir(trip, { recursive: true })
  const files = {
    first: path.join(folder, 'First clip.mp4'),
    second: path.join(trip, 'Second clip.mp4'),
    broken: path.join(folder, 'Broken clip.mp4'),
    notes: path.join(folder, 'notes.txt')
  }
  await copyFile(clip, files.first)
  await copyFile(clip, files.second)
  await writeFile(files.broken, 'This is not a video.\n')
  await writeFile(files.notes, 'Not a video either.\n')
  await writeFile(path.join(folder, 'Old clip.flv'), 'This kind is only counted.\n')
  await symlink(trip, path.join(folder, 'Linked trip'))
  // The listing is sorted by time and returns it, so every run needs the same times.
  for (const [index, file] of [files.broken, files.first, files.second].entries()) {
    const seconds = 1_735_689_600 + index
    await utimes(file, seconds, seconds)
  }
  return files
}

/** Nothing goes to the trash here: the runner has no desktop that would take the file. */
export async function runLocalVideoToolCases(call, profileDir) {
  const folder = path.join(profileDir, 'golden-videos')
  const { first, second, notes } = await buildFolder(folder)
  const missing = path.join(folder, 'missing.mp4')

  await call('default', 'list_folder_videos', { path: folder })
  await call('details', 'list_folder_videos', { path: folder, details: true })
  await call('top-level', 'list_folder_videos', { path: folder, recursive: false })
  const page = await call('page-one', 'list_folder_videos', { path: folder, limit: 1 })
  if (typeof page?.nextCursor !== 'string') {
    throw new Error('list_folder_videos did not return a cursor')
  }
  const { nextCursor: cursor } = page
  await call('page-two', 'list_folder_videos', { path: folder, limit: 1, cursor })
  await call('missing-folder', 'list_folder_videos', { path: path.join(folder, 'missing') })
  await call('relative-path', 'list_folder_videos', { path: 'golden-videos' })
  await call('invalid-cursor', 'list_folder_videos', { path: folder, cursor: 'not-a-cursor' })

  const preview = await call('one-missing', 'preview_trash_videos', {
    paths: [first, second, missing]
  })
  const [video] = preview?.videos ?? []
  if (!video) {
    throw new Error('preview_trash_videos did not return a video')
  }
  await call('only-missing', 'preview_trash_videos', { paths: [missing] })
  await call('other-kind', 'preview_trash_videos', { paths: [notes] })
  const changed = [{ ...video, size: video.size + 1 }]
  await call('unconfirmed', 'trash_videos', { videos: changed })
  await call('changed', 'trash_videos', { videos: changed, confirm: true })
  await call('after-changed', 'list_folder_videos', { path: folder })
}
