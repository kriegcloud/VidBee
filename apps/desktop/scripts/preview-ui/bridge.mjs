// The actual renderer speaks both the Effect document protocol and legacy preload IPC.
// All replies originate in this page. No transport is connected to the desktop process.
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
    send(raw) {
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
        const value = read(tag, payload)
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

export function createHost(scenario, notify, origin) {
  const { history, active, downloads, subscriptions, transcripts } = makeSamples(scenario, origin)
  const videos = downloads.filter((file) => file.type === 'video')
  const parties = sampleParties(downloads)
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
      case 'Thumbnail.GetThumbnailPath':
        return null
      case 'Thumbnail.GetLocalPoster':
        return (
          downloads.find((file) => file.filePath === payload.request?.filePath)?.thumbnail ?? null
        )
      case 'BrowserCookies.GetExtensionConnection':
        return { connected: false, sites: [], sources: [] }
      case 'Player.Attach':
        return downloads.some((file) => file.filePath === payload.input.filePath)
          ? { playablePath: payload.input.filePath }
          : { playablePath: '', reason: 'Only sample clips are available in this preview.' }
      case 'LocalVideos.List':
        return {
          name: 'Downloads',
          videos: videos.map((file) => ({
            path: file.filePath,
            name: file.savedFileName,
            folder: directory,
            size: file.fileSize,
            mtimeMs: file.completedAt,
            library: { downloadId: file.id, transcript: true }
          })),
          folders: 0,
          linkedFolders: 0,
          otherVideos: 0,
          unreadable: 0,
          truncated: false
        }
      case 'LocalVideos.Probe':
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
        return history
      case 'History.GetHistoryById':
        return history.find((item) => item.id === payload.id)
      case 'History.GetHistoryCount':
        return history.length
      case 'Files.GetDefaultDownloadPath':
        return directory
      case 'Files.FileExists':
        return downloads.some((file) => file.filePath === payload.filePath)
      case 'BrowserCookies.ListInstalledBrowsers':
      case 'Downloads.ListSocialProfiles':
      case 'Downloads.ListOnlyFansProfiles':
      case 'Downloads.ListMappingJobs':
        return []
      case 'Downloads.GetActiveDownloads':
        return active
      case 'Subscriptions.List':
        return subscriptions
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
          return history
        case 'history.getHistoryById':
          return history.find((item) => item.id === arg)
        case 'download.getActiveDownloads':
          return active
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
    vidbeeRpc,
    electron: { process: { platform: 'linux', versions: {}, env: {} }, ipcRenderer },
    api: { ...ipcRenderer, getPathForFile: () => null }
  }
}
