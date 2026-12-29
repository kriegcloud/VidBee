// The actual renderer speaks both the Effect document protocol and legacy preload IPC.
// Sample replies stay in this page. Live reads go through the preview server allowlist.
import { Registered } from '@renderer/transport/DocumentDelivery.model'
import { Input, Output } from '@renderer/transport/ElectronRpc.model'
import { DesktopPartiesRpcs } from '@shared/Desktop.rpc'
import { PartyFailure } from '@shared/Parties.model'
import { defaultSettings } from '@shared/types'
import * as Exit from 'effect/Exit'
import * as Rpc from 'effect/rpc/Rpc'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as S from 'effect/Schema'
import { version } from '../../package.json'
import { sampleParties } from './parties.mjs'
import { directory, makeSamples } from './samples.mjs'

const decode = S.decodeUnknownSync(S.fromJsonString(Input))
const encode = S.encodeSync(S.fromJsonString(Output))
const codec = (schema) => RpcSerialization.json.codecFor(schema)
class DesktopOnly extends Error {}

const families = {
  'Settings.WatchChanged': 'settings',
  'App.WatchYtDlpKernelStatus': 'kernel',
  'App.WatchShowHome': 'home',
  'Player.WatchIconMenu': 'player',
  'Downloads.Watch': 'downloads',
  'Downloads.WatchDeeplink': 'deeplink',
  'Subscriptions.Changes': 'subscriptions'
}

function documentBridge(read) {
  const session = 'ui-preview'
  let receive
  let serial = 0
  return {
    connect: async () => ({ session, generation: 1, version: 1, parties: true }),
    subscribe(receiver) {
      receive = receiver
      return () => {
        if (receive === receiver) {
          receive = undefined
        }
      }
    },
    disconnect() {
      receive = undefined
    },
    async send(raw) {
      const { message, client } = decode(raw)
      // The preview has no pending work or live event producers to acknowledge or cancel.
      if (message._tag !== 'Request') {
        return
      }
      const { id, tag } = message
      const reply = (data) => {
        const frame = encode({ client, session, message: { requestId: id, ...data } })
        queueMicrotask(() => receive?.(frame))
      }
      if (Object.hasOwn(families, tag)) {
        const registered = Registered.make({
          token: {
            client: String(client),
            generation: 1,
            document: session,
            family: families[tag],
            serial: ++serial
          },
          epoch: 'preview'
        })
        reply({ _tag: 'Chunk', values: [S.encodeSync(Registered)(registered)] })
        return
      }
      const rpc = DesktopPartiesRpcs.requests.get(tag)
      if (!rpc) {
        throw new Error(`Unknown preview RPC ${tag}`)
      }
      const encodeExit = S.encodeUnknownSync(codec(Rpc.exitSchema(rpc)))
      try {
        const payload = S.decodeUnknownSync(codec(rpc.payloadSchema))(message.payload)
        const pending = read(tag, payload)
        const value = pending instanceof Promise ? await pending : pending
        // Parties and the local videos return the domain value directly. The other groups wrap a completion.
        const result = /^(Parties|LocalVideos)\./.test(tag)
          ? value
          : { exit: { _tag: 'Success', value }, cuts: [] }
        reply({ _tag: 'Exit', exit: encodeExit(Exit.succeed(result)) })
      } catch (error) {
        if (!(error instanceof PartyFailure || error instanceof DesktopOnly)) {
          console.warn(`Invalid preview request or sample data for ${tag}`)
        }
        const failure =
          error instanceof PartyFailure
            ? Exit.fail(error)
            : Exit.die('Unavailable in the UI preview')
        reply({ _tag: 'Exit', exit: encodeExit(failure) })
      }
    }
  }
}

const initialSettings = () => ({
  ...structuredClone(defaultSettings),
  language: 'en',
  downloadPath: directory,
  lastSeenWhatsNew: version,
  launchAtLogin: false
})

export async function pages(read, tag) {
  const rows = new Map()
  let offset = 0
  while (true) {
    const { items, nextOffset } = await read(tag, { offset })
    for (const item of items) {
      const key = tag === 'entries' ? JSON.stringify([item.subscriptionId, item.id]) : item.id
      if (!rows.has(key)) {
        rows.set(key, item)
      }
    }
    if (nextOffset === null) {
      return [...rows.values()]
    }
    if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset) {
      throw new Error('Invalid page')
    }
    offset = nextOffset
  }
}

export function createHost(scenario, notify, origin, live) {
  const { history, active, downloads, subscriptions, transcripts } = makeSamples(
    live ? 'empty' : scenario,
    origin
  )
  const videos = downloads.filter((file) => file.type === 'video')
  const parties = sampleParties(downloads)
  const cache = new Map()
  const load = (tag) => {
    if (!cache.has(tag)) {
      const pending = pages(live, tag).catch((error) => {
        if (cache.get(tag) === pending) {
          cache.delete(tag)
        }
        throw error
      })
      cache.set(tag, pending)
    }
    return cache.get(tag)
  }
  const getHistory = () => (live ? load('history') : history)
  const getActive = () => (live ? load('active') : active)
  async function getSubscriptions() {
    if (!live) {
      return subscriptions
    }
    const [feeds, entries] = await Promise.all([load('subscriptions'), load('entries')])
    const rows = new Map(feeds.map((feed) => [feed.id, { ...feed, items: [] }]))
    for (const { subscriptionId, ...item } of entries) {
      rows.get(subscriptionId)?.items.push(item)
    }
    return [...rows.values()]
  }
  async function refresh(tags, initial) {
    const updated = await Promise.all(tags.map((tag) => (initial ? load(tag) : pages(live, tag))))
    for (const [i, tag] of tags.entries()) {
      cache.set(tag, Promise.resolve(updated[i]))
    }
    return updated[0]
  }
  const previewMedia = (path) =>
    typeof path === 'string' && path.startsWith(`${origin}/__vidbeep_live/`)
  const byId = (id) =>
    live
      ? getHistory().then((rows) => rows.find((item) => item.id === id))
      : history.find((item) => item.id === id)
  let settings = initialSettings()
  const unsupported = (channel) => {
    notify(channel)
    if (channel.startsWith('Parties.')) {
      throw PartyFailure.make({ code: 'unavailable' })
    }
    throw new DesktopOnly('This action needs the desktop app.')
  }
  const vidbeeRpc = documentBridge((tag, payload) => {
    if (tag.startsWith('Parties.')) {
      if (live) {
        if (tag === 'Parties.TilePicture') {
          const path = previewMedia(payload.path) ? payload.path : null
          return { url: path ? `${path}?poster` : null, missing: !path }
        }
        if (!['Parties.Faces', 'Parties.MapQueue', 'Parties.DownloadBatches'].includes(tag)) {
          return live(tag, payload).catch(() => unsupported(tag))
        }
      }
      return parties(tag, payload, unsupported)
    }
    switch (tag) {
      case 'App.GetVersion':
        return version
      case 'App.GetPlatform':
        return 'linux'
      case 'App.GetOsVersion':
        return 'Linux (preview)'
      case 'App.GetDownloaderStatus':
        return { ffmpegReady: true, ytdlpReady: true }
      case 'App.GetYtDlpKernelStatus':
        return {
          ready: true,
          state: 'up-to-date',
          source: 'bundled',
          ytDlpVersion: null,
          nodeVersion: null,
          progress: 100,
          preparationStep: null,
          error: null
        }
      case 'App.GetSiteIcon':
        return null
      case 'Thumbnail.GetThumbnailPath':
        return live && previewMedia(payload.url) ? payload.url : null
      case 'Thumbnail.GetLocalPoster':
        if (live && previewMedia(payload.request?.filePath)) {
          return `${payload.request.filePath}?poster`
        }
        return (
          downloads.find((file) => file.filePath === payload.request?.filePath)?.thumbnail ?? null
        )
      case 'BrowserCookies.GetExtensionConnection':
        return { connected: false, sites: [], sources: [] }
      case 'Player.Attach':
        return (live && previewMedia(payload.input.filePath)) ||
          downloads.some((file) => file.filePath === payload.input.filePath)
          ? { playablePath: payload.input.filePath }
          : { playablePath: '', reason: 'Only sample clips are available in this preview.' }
      case 'LocalVideos.List': {
        const list = (rows) => ({
          name: 'Downloads',
          videos: rows.map((file) => ({
            path: file.filePath,
            name: file.savedFileName,
            folder: directory,
            size: file.fileSize ?? 0,
            mtimeMs: file.completedAt ?? file.downloadedAt,
            library: { downloadId: file.id, transcript: !live }
          })),
          folders: 0,
          linkedFolders: 0,
          otherVideos: 0,
          unreadable: 0,
          truncated: false
        })
        return live
          ? getHistory().then((rows) =>
              list(rows.filter((row) => /\.(mp4|webm|mov|m4v|mkv)$/i.test(row.filePath)))
            )
          : list(videos)
      }
      case 'LocalVideos.Probe':
        if (live) {
          return payload.videos.map(({ path }) => ({ _tag: 'Denied', path }))
        }
        // The player matches the answers with its videos by their order.
        return payload.videos
          .flatMap(({ path }) => videos.filter((file) => file.filePath === path))
          .map((file) => ({
            _tag: 'Known',
            path: file.filePath,
            durationMs: file.duration * 1000,
            width: 256,
            height: 144,
            videoCodec: 'vp9',
            audioCodec: 'opus'
          }))
      case 'LocalVideos.Poster':
        if (live && previewMedia(payload.path)) {
          return `${payload.path}?poster`
        }
        return videos.find((file) => file.filePath === payload.path)?.thumbnail ?? null
      case 'Player.SyncIconMenu':
      case 'Player.Detach':
      case 'Settings.MarkWhatsNewSeen':
        return
      case 'Settings.GetAll':
        return settings
      case 'Settings.Get':
        return settings[payload.key]
      case 'Settings.Set':
        settings[payload.key] = payload.value
        return
      case 'Settings.SetAll':
        for (const entry of payload.settings) {
          settings[entry.key] = entry.value
        }
        return
      case 'Settings.Reset':
        settings = initialSettings()
        return
      case 'Settings.ShouldPromptWhatsNew':
      case 'Window.IsMaximized':
        return false
      case 'Window.Minimize':
      case 'Window.Maximize':
      case 'Window.Close':
        notify(tag)
        return
      case 'History.GetHistory':
        return getHistory()
      case 'History.GetHistoryById':
        return byId(payload.id)
      case 'History.GetHistoryCount':
        return live ? getHistory().then((rows) => rows.length) : history.length
      case 'Files.GetDefaultDownloadPath':
        return directory
      case 'Files.FileExists':
        return (
          (live && previewMedia(payload.filePath)) ||
          downloads.some((file) => file.filePath === payload.filePath)
        )
      case 'BrowserCookies.ListInstalledBrowsers':
      case 'Downloads.ListSocialProfiles':
      case 'Downloads.ListOnlyFansProfiles':
      case 'Downloads.ListMappingJobs':
        return []
      case 'Downloads.GetActiveDownloads':
        return getActive()
      case 'Subscriptions.List':
        return getSubscriptions()
      default:
        return unsupported(tag)
    }
  })

  const thinking = { levels: ['off'], defaultLevel: 'off', vision: false }
  const chat = {
    id: 'ff900d86-104e-44f8-b850-000000000001',
    downloadId: 'agent-workspace',
    promptId: 'chat',
    leafId: null,
    seq: 0,
    messages: [],
    runs: [],
    artifacts: [],
    images: []
  }
  const ipcRenderer = {
    on: (_channel, callback) => callback,
    once: (_channel, callback) => callback,
    removeListener() {},
    removeAllListeners() {},
    send() {},
    async invoke(channel, arg) {
      switch (channel) {
        case 'history.getHistory':
          return getHistory()
        case 'history.getHistoryById':
          return byId(arg)
        case 'download.getActiveDownloads':
          return getActive()
        case 'browserCookies.inspectCookieHealth':
          return { status: 'unconfigured', source: 'none', sites: [] }
        case 'fs.openExternal':
          notify(channel)
          return false
        case 'ai.getSnapshot':
          return { cloudModelId: null, activeProviderId: null, providers: [], prompts: [] }
        case 'ai.getAgentThinkingOptions':
          return thinking
        case 'ai.getAgentComposerOptions':
          return {
            models: [{ value: 'cloud', label: 'VidBee Cloud' }],
            selected: 'cloud',
            thinking
          }
        case 'ai.createAgentThread':
        case 'ai.getAgentThread':
          return {
            ...chat,
            downloadId: arg?.downloadId ?? chat.downloadId,
            promptId: arg?.promptId ?? chat.promptId
          }
        case 'ai.getAgentEvents':
          return { events: [], snapshot: chat }
        case 'transcript.getPlaybackCues':
        case 'ai.takeAgentNotificationTarget':
          return null
        case 'ai.listAgentThreads':
        case 'ai.listAgentHistory':
        case 'ai.listPresets':
        case 'transcript.getPartials':
          return []
        case 'transcript.getAll':
        case 'transcript.list':
          return Object.values(transcripts)
        case 'transcript.getModelPrepStatus':
          return { downloading: false, ready: true, percent: 100 }
        case 'transcript.getStatusMap':
          return transcripts
        case 'transcript.getForDownload':
        case 'transcript.getDetail':
          return transcripts[arg] ?? null
        default:
          return unsupported(channel)
      }
    }
  }
  return {
    ...(live && { refresh }),
    vidbeeRpc,
    electron: { process: { platform: 'linux', versions: {}, env: {} }, ipcRenderer },
    api: { ...ipcRenderer, getPathForFile: () => null }
  }
}
