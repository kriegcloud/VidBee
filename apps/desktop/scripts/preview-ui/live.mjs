// Server only. The installed bridge owns authentication. No browser-provided tool names,
// file paths, desktop settings or write procedures cross this boundary.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, isAbsolute, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

// The preview server runs in plain Node. Resolve the shared TypeScript redactor here
// so raw history errors never cross the preview boundary.
const { redactDownloadFailure } = process.versions.bun
  ? await import('@vidbee/ui/lib/feedback-diagnostics')
  : await (await import('tsx/esm/api')).tsImport(
      '@vidbee/ui/lib/feedback-diagnostics',
      import.meta.url
    )

const libraryReads = [
  'history',
  'active',
  'subscriptions',
  'entries',
  'changes',
  'conversations',
  'transcripts'
]
const site = (url) => (/^https?:/.test(url) && URL.canParse(url) ? new URL(url).origin : '')

const reads = {
  'Parties.Status': 'get_party_status',
  'Parties.Find': 'find_parties',
  'Parties.Get': 'get_party',
  'Parties.Folders': 'get_party_folders',
  'Parties.Profiles': 'list_party_profiles',
  'Parties.Library': 'list_party_library',
  'Parties.Appearances': 'list_party_appearances',
  'Parties.OpenMedia': 'get_party_media',
  'Parties.Details': 'get_party_item_details',
  'Parties.Mapped': 'list_party_mapped_posts',
  'Parties.Websites': 'list_party_websites',
  'Parties.Connections': 'list_party_connections',
  'Parties.Exclusions': 'list_party_exclusions',
  'Parties.Unavailable': 'list_party_unavailable',
  'Parties.Collections': 'list_party_collections',
  'Parties.DiscoveryRuns': 'list_party_discovery_runs',
  'Parties.ListIgnores': 'list_party_ignores'
}

export function desktopReader() {
  let connection
  async function connect() {
    const client = new Client({ name: 'vidbeep-preview', version: '1' })
    const transport = new StdioClientTransport({
      command: join(homedir(), '.local/libexec/vidbee-mcp/setup.sh'),
      args: ['--bridge'],
      stderr: 'ignore'
    })
    client.onclose = () => {
      connection = undefined
    }
    try {
      await client.connect(transport)
      return client
    } catch (error) {
      connection = undefined
      await transport.close()
      throw error
    }
  }
  return {
    async call(name, args) {
      connection ??= connect()
      const client = await connection
      const reply = await client.callTool({ name, arguments: args })
      if (reply.isError || !reply.structuredContent) {
        throw new Error('Desktop unavailable')
      }
      return reply.structuredContent.result
    },
    async close() {
      const client = await connection
      await client?.close()
    }
  }
}

const types = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
}

const prefix = '/__vidbeep_live/'
export function liveLibrary(origin, call) {
  const paths = new Map()
  const urls = new Map()
  function media(path) {
    if (typeof path !== 'string' || !isAbsolute(path)) {
      return null
    }
    const extension = extname(path).toLowerCase()
    if (!Object.hasOwn(types, extension)) {
      return null
    }
    if (!urls.has(path)) {
      const key = prefix + randomUUID() + extension
      paths.set(key, path)
      urls.set(path, origin + key)
    }
    return urls.get(path)
  }

  async function read(tag, args) {
    if (tag === 'changes') {
      const { after } = args
      if (after !== undefined && typeof after !== 'string') {
        throw new Error('Invalid cursor')
      }
      const { events, next, more, gap } = await call('get_desktop_events', {
        ...(after === undefined ? {} : { after }),
        kinds: [
          'taskChanged',
          'taskRemoved',
          'subscriptionsChanged',
          'agentChanged',
          'transcriptChanged'
        ],
        limit: 200
      })
      return {
        next,
        more,
        gap: Boolean(gap),
        kinds: [...new Set(events.map(({ change }) => change.kind))]
      }
    }
    if (libraryReads.includes(tag)) {
      const offset = args.offset
      if (!Number.isSafeInteger(offset) || offset < 0) {
        throw new Error('Invalid offset')
      }
      const page = { offset, limit: 100 }
      if (tag === 'active') {
        const { items, nextOffset } = await call('list_active_downloads', page)
        return {
          nextOffset,
          items: items.map(({ id, title, type, status, origin, createdAt, progress }) => ({
            id,
            title: title ?? '',
            type,
            status,
            origin,
            createdAt,
            url: '',
            ...(progress && {
              progress: { percent: progress.percent, indeterminate: progress.indeterminate }
            })
          }))
        }
      }
      if (tag === 'subscriptions') {
        const { subscriptions, nextOffset } = await call('list_subscriptions', { offset })
        return {
          nextOffset,
          items: subscriptions.map(
            ({
              id,
              title,
              sourceUrl,
              feedUrl,
              platform,
              keywords,
              tags,
              onlyDownloadLatest,
              autoDownload,
              enabled,
              status,
              createdAt,
              updatedAt,
              sourceKind,
              categories,
              lastCheckedAt,
              lastSuccessAt,
              latestVideoTitle,
              latestVideoPublishedAt
            }) => ({
              id,
              title,
              sourceUrl: site(sourceUrl),
              feedUrl: site(feedUrl),
              platform,
              keywords,
              tags,
              onlyDownloadLatest,
              autoDownload,
              enabled,
              status,
              createdAt,
              updatedAt,
              sourceKind,
              categories,
              lastCheckedAt,
              lastSuccessAt,
              latestVideoTitle,
              latestVideoPublishedAt,
              items: []
            })
          )
        }
      }
      if (tag === 'entries') {
        const { items, nextOffset } = await call('list_subscription_items', page)
        return {
          nextOffset,
          items: items.map(
            ({ subscriptionId, id, title, url, publishedAt, addedToQueue, taskId }) => ({
              subscriptionId,
              id,
              title,
              url: site(url),
              publishedAt,
              addedToQueue,
              taskId
            })
          )
        }
      }
      if (tag === 'conversations' || tag === 'transcripts') {
        const name = tag === 'conversations' ? 'list_agent_threads' : 'list_transcripts'
        const { items, nextOffset } = await call(name, page)
        return { nextOffset, items: items.map(({ title, status }) => ({ title, status })) }
      }
      const { items, nextOffset } = await call('list_download_history', { offset, limit: 100 })
      return {
        nextOffset,
        items: items.map(
          ({
            id,
            title,
            type,
            status,
            url,
            error,
            taskKind,
            attempt,
            maxAttempts,
            errorCategory,
            startedAt,
            savedFileName,
            filePath,
            fileSize,
            duration,
            createdAt,
            completedAt,
            downloadedAt,
            channel,
            uploader,
            playlistId,
            playlistTitle,
            batchId,
            batchTitle,
            origin,
            sourceMediaKind
          }) => {
            const path = status === 'completed' ? media(filePath) : null
            let site = ''
            if (URL.canParse(url) && /^https?:/.test(url)) {
              site = new URL(url).origin
            }
            return {
              id,
              title,
              type,
              status,
              url: site,
              ...(status === 'error' && {
                taskKind,
                ...(Number.isSafeInteger(attempt) && { attempt }),
                ...(Number.isSafeInteger(maxAttempts) && { maxAttempts }),
                ...(typeof errorCategory === 'string' &&
                  /^[a-z0-9-]{1,64}$/.test(errorCategory) && { errorCategory }),
                startedAt,
                error:
                  typeof error === 'string'
                    ? redactDownloadFailure(error).slice(0, 2000)
                    : undefined
              }),
              savedFileName,
              fileSize,
              duration,
              createdAt,
              completedAt,
              downloadedAt,
              channel,
              uploader,
              playlistId,
              playlistTitle,
              batchId,
              batchTitle,
              origin,
              sourceMediaKind,
              ...(path && { filePath: path, thumbnail: `${path}?poster` })
            }
          }
        )
      }
    }
    if (!Object.hasOwn(reads, tag)) {
      throw new Error('Read only')
    }
    const data = await call(reads[tag], args)
    return JSON.parse(
      JSON.stringify(data, (key, value) => {
        if (typeof value === 'string' && (key === 'path' || key === 'cover')) {
          return media(value) ?? (key === 'cover' ? null : '')
        }
        return value
      })
    )
  }
  return { paths, read }
}

// Use an inherited descriptor so FFmpeg can only read the selected file. No remote
// protocols, playlists or output files. Bound concurrent decodes while scrolling.
let decoding = 0
const waiting = []
async function poster(file) {
  if (waiting.length >= 128) {
    throw new Error('Busy')
  }
  if (decoding >= 2) {
    await new Promise((resolve) => waiting.push(resolve))
  }
  decoding++
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-threads',
          '1',
          '-protocol_whitelist',
          'fd',
          '-fd',
          '3',
          '-i',
          'fd:',
          '-frames:v',
          '1',
          '-vf',
          'scale=480:480:force_original_aspect_ratio=decrease',
          '-threads',
          '1',
          '-f',
          'image2pipe',
          '-vcodec',
          'mjpeg',
          'pipe:1'
        ],
        { stdio: ['ignore', 'pipe', 'ignore', file.fd], timeout: 10_000 }
      )
      const chunks = []
      child.stdout.on('data', (chunk) => chunks.push(chunk))
      child.once('error', reject)
      child.once('close', (code) => {
        if (code !== 0 || !chunks.length) {
          reject(new Error('No poster'))
        } else {
          resolve(Buffer.concat(chunks))
        }
      })
    })
  } finally {
    decoding--
    waiting.shift()?.()
  }
}

async function serveMedia(request, response, path, thumbnail) {
  const file = await open(path, constants.O_RDONLY + constants.O_NOFOLLOW + constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!(stat.isFile() && stat.size)) {
      throw new Error('Missing')
    }
    if (thumbnail) {
      const bytes = await poster(file)
      response.setHeader('Content-Type', 'image/jpeg')
      response.end(bytes)
      return
    }
    const range = request.headers.range
    const match = /^bytes=(\d+)-(\d*)$/.exec(range)
    const start = match ? Number(match[1]) : 0
    const end = match?.[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1
    if (range && (!match || start > end)) {
      response.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end()
      return
    }
    response.setHeader('Content-Type', types[extname(path).toLowerCase()])
    response.setHeader('Accept-Ranges', 'bytes')
    response.setHeader('Content-Length', end - start + 1)
    if (range) {
      response.statusCode = 206
      response.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`)
    }
    await pipeline(file.createReadStream({ start, end }), response)
  } finally {
    await file.close()
  }
}

export function liveMiddleware(origin, call) {
  const { read, paths } = liveLibrary(origin, call)
  return async (request, response, next) => {
    if (!request.url.startsWith(prefix)) {
      return next()
    }
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    const headers = request.headers
    if (
      (request.method === 'POST' && headers.origin !== origin) ||
      headers.host !== new URL(origin).host ||
      headers['sec-fetch-site'] !== 'same-origin'
    ) {
      return response.writeHead(403).end()
    }
    try {
      if (
        request.url === `${prefix}read` &&
        request.method === 'POST' &&
        headers['content-type'] === 'application/json'
      ) {
        let body = ''
        request.setEncoding('utf8')
        for await (const chunk of request) {
          body += chunk
          if (body.length > 16_384) {
            return response.writeHead(413).end()
          }
        }
        const { tag, args } = JSON.parse(body)
        if (!(libraryReads.includes(tag) || Object.hasOwn(reads, tag))) {
          return response.writeHead(403).end()
        }
        const result = await read(tag, args)
        response.setHeader('Content-Type', 'application/json')
        response.end(JSON.stringify(result))
        return
      }
      const [key, query] = request.url.split('?')
      if (request.method !== 'GET' || !paths.has(key)) {
        return response.writeHead(404).end()
      }
      await serveMedia(request, response, paths.get(key), query === 'poster')
    } catch {
      if (response.headersSent) {
        response.destroy()
      } else {
        response.writeHead(503).end()
      }
    }
  }
}
