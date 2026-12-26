import { createHash } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import { link, lstat, mkdtemp, realpath, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { sanitizeOutput } from '@vidbee/task-queue-legacy'
import { isBrowserOpenableUrl } from '@vidbee/ui/lib/url-kind'
import * as Arr from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as HashSet from 'effect/HashSet'
import * as MutableHashSet from 'effect/MutableHashSet'
import * as S from 'effect/Schema'
import { nativeImage } from 'electron'
import { planDownloadHistoryFileDeletion } from '../../shared/DownloadFileDeletion.model'
import type { DownloadHistoryItem } from '../../shared/types'
import { aiStore } from '../lib/ai-store'
import { downloadEngine } from '../lib/download-facade'
import { downloadPicture } from '../lib/download-picture'
import { sanitizePath } from '../lib/FilesPolicy.model'
import { historyManager } from '../lib/history-manager'
import { localMediaKind } from '../lib/LocalMediaDialog.model'
import { mcpFiles } from '../lib/legacy/McpFiles.entry'
import { libraryExportPath } from '../lib/library-export'
import { getDesktopTaskQueue } from '../lib/task-queue-host'
import { defineMcpSchemaTool, McpImageResult } from './tool'

const id = S.String.check(S.isBetweenLength(1, 200), S.isTrimmed())
const absolute = S.String.check(
  S.isBetweenLength(1, 4096),
  S.makeFilter(
    (value) => path.isAbsolute(value) && !value.includes('\0') && sanitizePath(value) === value
  )
)
const ids = S.Array(id).check(S.isMinLength(1), S.isMaxLength(100))
const oneOrMany = {
  downloadId: S.optionalKey(
    id.annotate({ description: 'One download, from list_download_history. Not with downloadIds.' })
  ),
  downloadIds: S.optionalKey(
    ids.annotate({ description: 'Up to 100 downloads at once, instead of downloadId.' })
  )
}
const read = { readOnlyHint: true, idempotentHint: true }
const isImage = (file: string) => /\.(?:png|jpe?g|webp|avif|gif|bmp)$/i.test(file)

async function regularFile(file: string) {
  const stats = await lstat(file, { bigint: true })
  if (!stats.isFile()) {
    throw new Error(`Expected a regular file, not a link or directory: ${file}`)
  }
  return stats
}

// A rename updates ctime. Compare the other revision fields after claiming the directory entry.
function identity(stats: BigIntStats) {
  return [stats.dev, stats.ino, stats.birthtimeNs, stats.size, stats.mtimeNs].join('-')
}

async function removePreviewed(file: string, revision: string) {
  const folder = await mkdtemp(path.join(path.dirname(file), '.vidbee-delete-'))
  const claimed = path.join(folder, 'media')
  try {
    await rename(file, claimed)
    try {
      const stats = await regularFile(claimed)
      if (!revision.startsWith(`${identity(stats)}-`)) {
        throw new Error('File changed. Preview deletion again.')
      }
      if (!(await mcpFiles.remove(claimed))) {
        throw new Error('Could not delete the file. History retained.')
      }
    } catch (error) {
      // Restore without overwriting a new arrival. Keep the claimed file if restoration fails.
      try {
        await link(claimed, file)
        await unlink(claimed)
      } catch {
        throw new Error(
          `History retained. Could not restore the file automatically. Inspect ${claimed}`
        )
      }
      throw error
    }
  } finally {
    // Never recursively remove a directory that may hold a recovery file.
    await rmdir(folder).catch(() => undefined)
  }
}

const isMissing = (error: unknown) =>
  error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
const isOwnPath = (file: string) => S.is(absolute)(file) && path.normalize(file) === file

// Only a completed library record can select a target. Never take a deletion path from the caller.
async function completedItem(downloadId: string) {
  const item = await historyManager.getHistoryById(downloadId)
  if (item?.id !== downloadId || item.status !== 'completed') {
    throw new Error('Choose a completed library item with a media file')
  }
  return item
}

function mediaPath({ filePath: file }: DownloadHistoryItem) {
  if (
    !(
      file &&
      isOwnPath(file) &&
      (localMediaKind(file) || isImage(file) || /\.(?:srt|vtt|ass|m4v|mka|ts|flv)$/i.test(file))
    )
  ) {
    throw new Error('Choose a completed library item with a media file')
  }
  return file
}

async function inspectFile(file: string) {
  const stats = await regularFile(file)
  return {
    filePath: file,
    bytes: Number(stats.size),
    revision: `${identity(stats)}-${stats.ctimeNs}`
  }
}

const mediaFile = async (downloadId: string) =>
  inspectFile(mediaPath(await completedItem(downloadId)))

const reasonOf = (error: unknown) =>
  error instanceof Error ? sanitizeOutput(error.message) : 'Unknown error.'

function selectedIds(input: { downloadId?: string; downloadIds?: readonly string[] }) {
  if ((input.downloadId === undefined) === (input.downloadIds === undefined)) {
    throw new Error('Supply either downloadId or downloadIds.')
  }
  return Arr.dedupe(input.downloadIds ?? Arr.fromNullishOr(input.downloadId))
}

/** Run one step for each item. A selection names every item that is in the way at once. */
async function forEachItem<A, B>(
  items: readonly A[],
  idOf: (item: A) => string,
  step: (item: A) => Promise<B>
): Promise<B[]> {
  const results: B[] = []
  const problems: string[] = []
  for (const item of items) {
    try {
      results.push(await step(item))
    } catch (error) {
      if (items.length === 1) {
        throw error
      }
      problems.push(`${idOf(item)}: ${reasonOf(error)}`)
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `Nothing was changed. Leave these downloads out and preview the others again. ${problems.join(' ')}`
    )
  }
  return results
}

/**
 * Read what deletion would do now, with the rules of the Desktop window for files that items share.
 * A file that only selected items use goes with them.
 */
async function deletionPlan(downloadIds: readonly string[]) {
  const queue = getDesktopTaskQueue()
  const listOf = (other: string) => queue.get(other)?.output?.memberPaths
  // Single posts with several files have a list without a count.
  const counted = <T extends { id: string; fileCount?: number }>(
    record: T,
    list = listOf(record.id)
  ) => ({
    ...record,
    fileCount: Math.max(record.fileCount ?? 0, list?.length ?? 0)
  })
  const chosen = await forEachItem(
    downloadIds,
    (downloadId) => downloadId,
    async (downloadId) => {
      const item = await completedItem(downloadId)
      const members = item.memberPaths ?? []
      const selected = counted(item, members)
      // The path of an item with several files names only one of them.
      const listed = selected.fileCount > 1 ? Arr.dedupe(members) : [mediaPath(item)]
      if (listed.length === 0) {
        throw new Error(
          `This item saved ${selected.fileCount} files, but no list of them was recorded, so this tool cannot delete them. ${item.outputDirectory ? `They are in ${item.outputDirectory}. ` : ''}To remove only the record, call remove_download_history_item.`
        )
      }
      const invalid = listed.find((file) => !isOwnPath(file))
      if (invalid !== undefined) {
        throw new Error(`Cannot delete a file without a plain absolute path: ${invalid}`)
      }
      return { item, listed, members, selected }
    }
  )
  const selection = HashSet.fromIterable(downloadIds)
  const plan = await Effect.runPromise(
    planDownloadHistoryFileDeletion({
      selected: chosen.map(({ selected }) => selected),
      remaining: [
        ...historyManager
          .getHistory()
          .filter((other) => !HashSet.has(selection, other.id))
          .map((other) => ({ ...counted(other), entryType: 'history' })),
        ...downloadEngine.getActiveDownloads().map((other) => counted(other))
      ],
      read: (other) =>
        Effect.sync(() => chosen.find(({ item }) => item.id === other)?.members ?? listOf(other))
    })
  )
  // What one selected item has to keep, for example for a running download, the others keep too.
  const kept = HashSet.fromIterable(
    chosen.flatMap(({ listed, selected }) => listed.filter((file) => plan.keeps(selected, file)))
  )
  const taken = MutableHashSet.empty<string>()
  const downloads = await forEachItem(
    chosen,
    ({ item }) => item.id,
    async ({ item, listed, members, selected }) => {
      const files: Awaited<ReturnType<typeof inspectFile>>[] = []
      const keptFiles: string[] = []
      const missingFiles: string[] = []
      // Two selected items can name the same file. The first one deletes it for both.
      const shared: string[] = []
      for (const file of listed) {
        if (HashSet.has(kept, file)) {
          keptFiles.push(file)
          continue
        }
        if (MutableHashSet.has(taken, file)) {
          shared.push(file)
          continue
        }
        try {
          files.push(await inspectFile(file))
          MutableHashSet.add(taken, file)
        } catch (error) {
          if (!isMissing(error)) {
            throw error
          }
          missingFiles.push(file)
        }
      }
      if (files.length + shared.length === 0) {
        throw new Error(
          `${keptFiles.length > 0 ? 'Another library item or a running download uses these files, or may use them because its list of files is incomplete' : 'The files are no longer on disk'}, so there is nothing to delete. To remove only the record, call remove_download_history_item.`
        )
      }
      const unlistedCount =
        selected.fileCount > 1 ? Math.max(selected.fileCount - members.length, 0) : 0
      return {
        item,
        files,
        shared,
        summary: {
          files: files.map(({ filePath, bytes }) => ({ filePath, bytes })),
          totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
          keptFiles,
          missingFiles,
          unlistedCount,
          ...(unlistedCount > 0 ? { outputDirectory: item.outputDirectory } : {})
        }
      }
    }
  )
  const state = downloads.map(({ item, files, summary }) => [item.id, files, summary])
  return {
    downloads,
    revision: createHash('sha256').update(JSON.stringify(state)).digest('hex')
  }
}

type PlannedDeletion = Awaited<ReturnType<typeof deletionPlan>>['downloads'][number]

/** The main file of a single deletion. The caller names it again as expectedPath. */
const mainFile = ({ item, files }: PlannedDeletion) =>
  files.find((file) => file.filePath === item.filePath) ?? files[0]

/**
 * Delete the previewed files. One that is left keeps the record, so that a second call can finish.
 * `left` collects these files for the other selected downloads that share them.
 */
async function removeAll(
  { files, shared }: PlannedDeletion,
  left: MutableHashSet.MutableHashSet<string>
) {
  const missing: string[] = []
  const failed: string[] = []
  for (const { filePath, revision } of files) {
    try {
      await removePreviewed(filePath, revision)
    } catch (error) {
      if (isMissing(error)) {
        missing.push(filePath)
        continue
      }
      MutableHashSet.add(left, filePath)
      if (files.length + shared.length === 1) {
        throw error
      }
      failed.push(`${filePath}: ${error instanceof Error ? error.message : 'Unknown error.'}`)
    }
  }
  const deletedCount = files.length - missing.length - failed.length
  const sharedLeft = shared.filter((file) => MutableHashSet.has(left, file))
  failed.push(...sharedLeft.map((file) => `${file}: Could not be deleted with another download.`))
  if (failed.length > 0) {
    throw new Error(
      `Deleted ${deletedCount} of ${files.length + sharedLeft.length} files. History retained. Preview deletion again to delete the rest. Not deleted: ${failed.slice(0, 10).join('; ')}${failed.length > 10 ? `; and ${failed.length - 10} more` : ''}`
    )
  }
  return { deletedCount, missing }
}

/** Delete the files of one item, then its record. A failure keeps the record. */
async function deleteDownload(planned: PlannedDeletion, left = MutableHashSet.empty<string>()) {
  const { item, summary } = planned
  const { deletedCount, missing } = await removeAll(planned, left)
  const historyRemoved = await historyManager.removeHistoryItem(item.id).catch(() => false)
  return {
    deletedCount,
    keptFiles: summary.keptFiles,
    missingFiles: [...summary.missingFiles, ...missing],
    unlistedCount: summary.unlistedCount,
    historyRemoved
  }
}

/** Show the saved file in the file manager. A collection without one file of its own opens its folder. */
async function openFolder(downloadId: string, signal: AbortSignal) {
  const { collectionSummary, filePath, outputDirectory } = await completedItem(downloadId)
  if (filePath) {
    return isOwnPath(filePath) && (await mcpFiles.showInFolder(filePath, signal))
  }
  if (!(collectionSummary && outputDirectory && isOwnPath(outputDirectory))) {
    throw new Error('This download has no saved file or folder on record.')
  }
  // Opening anything else than a folder would start a program or a file.
  return (
    (await lstat(await realpath(outputDirectory))).isDirectory() &&
    (await mcpFiles.open(outputDirectory, signal))
  )
}

async function openSource(downloadId: string, signal: AbortSignal) {
  const item =
    (await historyManager.getHistoryById(downloadId)) ??
    downloadEngine.getActiveDownloads().find((active) => active.id === downloadId)
  if (!item) {
    throw new Error('Unknown download. Take the id from list_download_history or list_tasks.')
  }
  if (!(item.url && isBrowserOpenableUrl(item.url))) {
    throw new Error('This download has no web page. Only http and https addresses can be opened.')
  }
  return mcpFiles.openExternal(item.url, signal)
}

export function createMcpFileTools() {
  return [
    defineMcpSchemaTool(
      'get_default_download_path',
      'Resolve the Desktop default download folder, including portable mode and platform fallbacks. Read get_settings for the configured folder.',
      S.Record(S.String, S.Never),
      (_, signal) => mcpFiles.defaultPath(signal),
      read
    ),
    defineMcpSchemaTool(
      'file_exists',
      'Check an absolute local path using the Desktop file service. Returns a boolean without reading file contents.',
      S.Struct({ filePath: absolute }),
      ({ filePath }, signal) => mcpFiles.exists(filePath, signal),
      read
    ),
    defineMcpSchemaTool(
      'validate_cookies_file',
      'Check a local Netscape cookie file by absolute path. Returns only valid and an optional reason. Never send cookie contents.',
      S.Struct({ filePath: absolute }),
      async ({ filePath }, signal) => {
        try {
          await regularFile(filePath)
        } catch {
          return { valid: false, reason: 'not-found' }
        }
        return mcpFiles.validate(filePath, signal)
      },
      read
    ),
    defineMcpSchemaTool(
      'open_download_file',
      "Open something of a stored download on the user's computer, as the Desktop window does. target 'file' (the default) opens a completed media file in its default application, 'folder' shows the saved file in the system file manager, or opens the folder of a collection, and 'source' opens the page it came from in the default browser (http and https only). Paths and addresses come from the library record; none can be supplied. Only use when the user asks to see it on their computer. To look at the picture yourself, call get_download_picture.",
      S.Struct({
        downloadId: id,
        target: S.optionalKey(S.Literals(['file', 'folder', 'source']))
      }),
      async ({ downloadId, target = 'file' }, signal) => {
        if (target === 'file') {
          return mcpFiles.open((await mediaFile(downloadId)).filePath, signal)
        }
        const opened = await (target === 'folder' ? openFolder : openSource)(downloadId, signal)
        if (!opened) {
          throw new Error(
            target === 'folder'
              ? 'The folder could not be opened. It may have been moved, or its drive is not connected.'
              : 'The browser could not be opened.'
          )
        }
        return true
      },
      { openWorldHint: true }
    ),
    defineMcpSchemaTool(
      'get_download_picture',
      'Look at the cover or poster of a stored download, a JPEG of at most 320 pixels in width that comes back as image content. downloadId comes from list_download_history. source says what it shows: cover is the picture from the site, file is made from the saved image or video. source is null, without a picture, when neither exists, for example for a sound file. The cover comes from the cache of the app; only if there is none, and no saved file to use either, is it loaded once from its site.',
      S.Struct({ downloadId: id }),
      async ({ downloadId }) => {
        const item = await historyManager.getHistoryById(downloadId)
        if (!item) {
          throw new Error('Unknown download. Take the id from list_download_history.')
        }
        const picture = await downloadPicture(item)
        return new McpImageResult(
          { downloadId, title: item.title, source: picture?.source ?? null },
          picture ? [picture.dataUrl] : []
        )
      },
      { ...read, openWorldHint: true }
    ),
    defineMcpSchemaTool(
      'preview_delete_download_file',
      'List exactly what delete_download_file would delete, without changing anything. Supply downloadId for one download, or downloadIds for several at once. A download can hold several files, for example an album, a post with several pictures or a collection: files names each one with its size, and totalBytes is their sum. keptFiles stay because another library item or a running download uses them, or may use them because its list of files is incomplete. missingFiles are already gone, or on a drive that is not connected. unlistedCount files were saved but not recorded; they stay in outputDirectory. An imported item names the original file of the user, not a copy. Show the user what will be deleted. Deletion also removes history, transcripts and prompt runs. In Parties the linked accounts, file links and appearance answers stay, but the files become unavailable there unless another copy exists. For one download, next pass filePath as expectedPath, and revision, to delete_download_file. For several, downloads holds this list for each one, a file that only they share is named once, and one revision covers them all: next pass the same downloadIds and that revision. If some of them cannot be deleted, the error names each one.',
      S.Struct(oneOrMany),
      async (input) => {
        const { downloads, revision } = await deletionPlan(selectedIds(input))
        const [first] = downloads
        const main = first && mainFile(first)
        if (input.downloadId !== undefined && first && main) {
          const { filePath, bytes } = main
          return { downloadId: input.downloadId, filePath, bytes, revision, ...first.summary }
        }
        return {
          downloads: downloads.map(({ item, summary }) => ({
            downloadId: item.id,
            title: item.title,
            ...summary
          })),
          fileCount: downloads.reduce((sum, { files }) => sum + files.length, 0),
          totalBytes: downloads.reduce((sum, { summary }) => sum + summary.totalBytes, 0),
          revision
        }
      },
      read
    ),
    defineMcpSchemaTool(
      'delete_download_file',
      'Permanently delete every file that preview_delete_download_file listed in files, then the history, transcripts and prompt runs of the download. For one download supply downloadId, filePath from the preview as expectedPath, its revision and confirm=true. For several supply the same downloadIds as in the preview, its revision and confirm=true. Nothing is deleted if a file changed, or if another item started to use one, since the preview. Files in keptFiles, and files that were never recorded (unlistedCount), stay on disk. If a file cannot be deleted, the history of that download stays, and a new preview lists what is left; with downloadIds the others are still deleted, and error says what went wrong. If historyRemoved is false without an error, call remove_download_history_item to remove the record. Links and appearance answers in Parties stay, but the files become unavailable there unless another copy exists; list_party_unavailable shows them. To keep the files use remove_download_history_item instead.',
      S.Struct({
        ...oneOrMany,
        expectedPath: S.optionalKey(
          absolute.annotate({ description: 'filePath from the preview. Only with downloadId.' })
        ),
        revision: id,
        confirm: S.Literal(true)
      }),
      async ({ expectedPath, revision, ...input }, signal) => {
        const downloadIds = selectedIds(input)
        const isSingle = input.downloadId !== undefined
        if (isSingle !== (expectedPath !== undefined)) {
          throw new Error(
            isSingle
              ? 'Supply filePath from the preview as expectedPath.'
              : 'expectedPath belongs to a single downloadId. Leave it out with downloadIds.'
          )
        }
        const plan = await deletionPlan(downloadIds)
        const [first] = plan.downloads
        if (
          !first ||
          plan.revision !== revision ||
          (isSingle && mainFile(first)?.filePath !== expectedPath)
        ) {
          throw new Error(
            'File changed, or another item uses it now. Nothing was deleted. Preview deletion again.'
          )
        }
        signal.throwIfAborted()
        if (isSingle) {
          const result = await deleteDownload(first)
          return { fileDeleted: result.deletedCount > 0, ...result }
        }
        const downloads: object[] = []
        const left = MutableHashSet.empty<string>()
        let deletedCount = 0
        for (const planned of plan.downloads) {
          const downloadId = planned.item.id
          try {
            // A cancelled call leaves the rest alone and still reports what is gone.
            signal.throwIfAborted()
            const result = await deleteDownload(planned, left)
            deletedCount += result.deletedCount
            downloads.push({ downloadId, ...result })
          } catch (error) {
            downloads.push({ downloadId, historyRemoved: false, error: reasonOf(error) })
          }
        }
        return { deletedCount, downloads }
      },
      { destructiveHint: true }
    ),
    defineMcpSchemaTool(
      'save_edited_image_copy',
      'Store an image that you have already edited as a copy beside a completed library image. This tool does no editing: read the original at the filePath of the download, crop, rotate, resize or adjust it with your own program, save the result as a PNG or JPEG file, and hand in its absolute path as editedPath. The copy gets the numbered name of the Desktop editor and never overwrites a file; the original stays as it is. format is the format of the copy.',
      S.Struct({ downloadId: id, editedPath: absolute, format: S.Literals(['png', 'jpg']) }),
      async ({ downloadId, editedPath, format }, signal) => {
        const source = await mediaFile(downloadId)
        if (!(isImage(source.filePath) && /\.(?:png|jpe?g)$/i.test(editedPath))) {
          throw new Error('Choose a library image and an edited PNG or JPEG')
        }
        await regularFile(editedPath)
        signal.throwIfAborted()
        const image = nativeImage.createFromPath(editedPath)
        if (image.isEmpty()) {
          throw new Error('Cannot decode edited image')
        }
        const data = format === 'png' ? image.toPNG() : image.toJPEG(95)
        return mcpFiles.saveCopy(source.filePath, format, data, signal)
      }
    ),
    defineMcpSchemaTool(
      'export_skill_document',
      'Save a configured skill by name as a new Markdown file. Supply an optional absolute directory or use the library Exports folder.',
      S.Struct({ name: id, directory: S.optionalKey(absolute) }),
      async ({ name, directory }, signal) => {
        signal.throwIfAborted()
        const content = aiStore.exportSkillDocument(name)
        const output = await libraryExportPath(name, 'SKILL.md', directory)
        signal.throwIfAborted()
        await writeFile(output, content, { flag: 'wx' })
        return { path: output }
      }
    )
  ]
}
