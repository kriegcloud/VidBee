import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, open, readdir, unlink } from 'node:fs/promises'
import { isAbsolute, join, parse } from 'node:path'
import type { LocalVideoRevision } from '../../../shared/LocalVideos.model'
import {
  type BuildTranscriptExportInput,
  buildTranscriptExportText
} from '../../../shared/transcript-export'

export const transcriptText = (segments: BuildTranscriptExportInput['segments']): string => {
  if (!segments.some((segment) => segment.text.trim())) {
    throw new Error('Empty transcript')
  }
  return buildTranscriptExportText({
    segments,
    style: 'transcript',
    format: 'txt',
    grouping: 'none',
    showTimestamp: true,
    resolveSpeaker: () => ''
  })
}

const unchanged = async (video: LocalVideoRevision) => {
  const info = await lstat(video.path)
  if (!info.isFile() || info.size !== video.size || info.mtimeMs !== video.mtimeMs) {
    throw new Error('Video changed')
  }
}

const identical = async (path: string, bytes: Buffer): Promise<boolean> => {
  const info = await lstat(path)
  if (!info.isFile() || info.size !== bytes.length) {
    return false
  }
  const file = await open(
    path,
    constants.O_RDONLY + (constants.O_NOFOLLOW ?? 0) + (constants.O_NONBLOCK ?? 0)
  )
  try {
    const current = await file.stat()
    return (
      current.isFile() && current.size === bytes.length && (await file.readFile()).equals(bytes)
    )
  } finally {
    await file.close()
  }
}

// Publish a complete file with an exclusive hard link. Two simultaneous saves
// race for the same name. The loser compares the winner before numbering.
export const saveCopy = async (video: LocalVideoRevision, text: string): Promise<string> => {
  if (!(isAbsolute(video.path) && text.trim())) {
    throw new Error('Missing video or transcript')
  }
  await unchanged(video)
  const { dir, name } = parse(video.path)
  const destination = (n: number) => join(dir, n === 1 ? `${name}.txt` : `${name} (${n}).txt`)
  const bytes = Buffer.from(text)
  const matches: number[] = []
  for (const entry of await readdir(dir)) {
    if (!entry.startsWith(name)) {
      continue
    }
    const suffix = entry.slice(name.length)
    const numbered = /^ \(([1-9]\d*)\)\.txt$/.exec(suffix)
    if (suffix === '.txt') {
      matches.push(1)
    } else if (numbered && Number.isSafeInteger(Number(numbered[1])) && Number(numbered[1]) >= 2) {
      matches.push(Number(numbered[1]))
    }
  }
  let next = 1
  for (const n of matches.sort((a, b) => a - b)) {
    if (await identical(destination(n), bytes)) {
      return destination(n)
    }
    if (n === next) {
      next++
    }
  }
  const staging = join(dir, `.${randomUUID()}.tmp`)
  const file = await open(staging, 'wx', 0o600)
  try {
    try {
      await file.writeFile(bytes)
    } finally {
      await file.close()
    }
    for (;;) {
      await unchanged(video)
      const path = destination(next++)
      try {
        await link(staging, path)
        return path
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
          throw error
        }
        if (await identical(path, bytes)) {
          return path
        }
      }
    }
  } finally {
    await unlink(staging)
  }
}
