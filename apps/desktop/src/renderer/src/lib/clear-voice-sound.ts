import { SPEECH_DENOISE_SAMPLE_RATE } from '@vidbee/transcription/SpeechDenoise.model'
import * as S from 'effect/Schema'
import {
  type ClearVoiceProblem,
  ClearVoiceStatus,
  clearVoiceChannel
} from '../../../shared/ClearVoice.model'
import workletUrl from './clear-voice-worklet?worker&url'

/** What the window tells its sound thread. */
export type ClearVoiceOrder =
  | { readonly _tag: 'Compare'; readonly held: boolean }
  | { readonly _tag: 'End' }
  | { readonly _tag: 'Jump' }
  | { readonly _tag: 'Sound'; readonly port: MessagePort }
  | { readonly _tag: 'Strength'; readonly decibels: number }

/** What the sound thread tells its window. `Ended` has the milliseconds for which cleaned sound came too late. */
export type ClearVoiceNews =
  | { readonly _tag: 'Ended'; readonly late: number; readonly most: number }
  | { readonly _tag: 'Lost' }

/** How far Clear voice is. The original plays until it is `On`. */
export type ClearVoiceProgress =
  | { readonly _tag: 'Fetching'; readonly received: number; readonly total: number | null }
  | { readonly _tag: 'On' }
  | { readonly _tag: 'Starting' }

export interface ClearVoiceListener {
  /** It ended on its own, and the original plays again. */
  readonly onEnd: (problem: ClearVoiceProblem) => void
  readonly onProgress: (progress: ClearVoiceProgress) => void
}

export interface ClearVoiceSession {
  /** Clean the sound of this video from now on. */
  readonly attach: (media: HTMLMediaElement | null) => void
  readonly compare: (held: boolean) => void
  readonly end: () => void
  readonly strengthen: (decibels: number) => void
}

/** The sound thread needs 95 ms before anything comes out. */
const FILLING = 0.12
/** Seconds for the change between the video itself and the sound thread. */
const FADE = 0.02
/** Milliseconds after which such a change is over. */
const FADED_MS = 60
/** After a pause the last part of the sound still has to come out. */
const REST_MS = 500

const decodeStatus = S.decodeUnknownSync(ClearVoiceStatus)

/** Made at the first use, one for the whole window, because a video stays with the first one that took it. */
let context: AudioContext | undefined
let isReady: Promise<void> | undefined
/** A video can be taken only once. After that its sound comes from here, also when Clear voice is off. */
const sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>()
/** The way that the sound of a video goes now. */
const ways = new WeakMap<HTMLMediaElement, AudioWorkletNode>()
/** The video that needs the sound to run. The one before may stop after this one has started. */
let playing: HTMLMediaElement | null = null
let resting = 0

const sourceOf = (audio: AudioContext, media: HTMLMediaElement): MediaElementAudioSourceNode => {
  const known = sources.get(media)
  if (known) {
    return known
  }
  const source = audio.createMediaElementSource(media)
  sources.set(media, source)
  const wake = (): void => {
    playing = media
    window.clearTimeout(resting)
    void audio.resume()
  }
  const rest = (): void => {
    if (playing === media) {
      window.clearTimeout(resting)
      resting = window.setTimeout(() => void audio.suspend(), REST_MS)
    }
  }
  media.addEventListener('play', wake)
  media.addEventListener('pause', rest)
  // A video that goes away is emptied, and then it no longer says that it was paused.
  media.addEventListener('emptied', rest)
  wake()
  if (media.paused) {
    rest()
  }
  return source
}

/** Ask the application for a process that cleans, and send the sound of the videos through it. */
export const startClearVoice = (
  strength: number,
  { onEnd, onProgress }: ClearVoiceListener
): ClearVoiceSession => {
  const { port1: application, port2 } = new MessageChannel()
  let media: HTMLMediaElement | null = null
  let decibels = strength
  let over = false
  let sound:
    | {
        readonly audio: AudioContext
        readonly direct: GainNode
        readonly node: AudioWorkletNode
        readonly wet: GainNode
      }
    | undefined

  const order = (message: ClearVoiceOrder, transfer: Transferable[] = []): void =>
    sound?.node.port.postMessage(message, transfer)
  const jump = (): void => order({ _tag: 'Jump' })

  /** The video plays on by itself, without anything of Clear voice in between. */
  const release = (): void => {
    if (!(sound && media)) {
      return
    }
    media.removeEventListener('seeking', jump)
    // Somebody may have switched it on again in the meantime.
    if (ways.get(media) === sound.node) {
      const source = sourceOf(sound.audio, media)
      source.disconnect()
      source.connect(sound.audio.destination)
      ways.delete(media)
    }
  }

  const take = (): void => {
    if (!(sound && media)) {
      return
    }
    const source = sourceOf(sound.audio, media)
    source.disconnect()
    source.connect(sound.direct)
    source.connect(sound.node)
    ways.set(media, sound.node)
    media.addEventListener('seeking', jump)
    // The safeguard has to forget the voice of the video before.
    jump()
  }

  /** Change to the sound thread, or back to the video itself. */
  const fade = (from: number, to: 0 | 1): void => {
    for (const [gain, goal] of [
      [sound?.wet.gain, to],
      [sound?.direct.gain, 1 - to]
    ] as const) {
      gain?.cancelScheduledValues(0)
      // It begins where it is now, because somebody may switch it off before the first change is over.
      gain?.setValueAtTime(gain.value, from)
      gain?.linearRampToValueAtTime(goal, from + FADE)
    }
  }

  const connect = async (port: MessagePort): Promise<void> => {
    context ??= new AudioContext({ sampleRate: SPEECH_DENOISE_SAMPLE_RATE })
    const audio = context
    isReady ??= audio.audioWorklet.addModule(workletUrl)
    await isReady
    if (over) {
      port.close()
      return
    }
    const node = new AudioWorkletNode(audio, 'clear-voice', {
      channelCount: 2,
      channelCountMode: 'explicit',
      outputChannelCount: [2],
      processorOptions: { strength: decibels }
    })
    const direct = audio.createGain()
    const wet = audio.createGain()
    direct.connect(audio.destination)
    node.connect(wet).connect(audio.destination)
    sound = { audio, direct, node, wet }
    wet.gain.value = 0
    fade(audio.currentTime + FILLING, 1)
    node.port.onmessage = ({ data: news }: MessageEvent<ClearVoiceNews>) => {
      if (news._tag === 'Lost') {
        fail('stopped')
      } else {
        console.info(`Clear voice was late for ${news.late} ms, at most ${news.most} ms at once.`)
      }
    }
    order({ _tag: 'Sound', port }, [port])
    take()
    onProgress({ _tag: 'On' })
  }

  const end = (): void => {
    if (over) {
      return
    }
    over = true
    application.close()
    if (sound) {
      fade(sound.audio.currentTime, 0)
      window.setTimeout(() => {
        release()
        order({ _tag: 'End' })
        sound?.node.disconnect()
      }, FADED_MS)
    }
  }
  const fail = (problem: ClearVoiceProblem): void => {
    if (!over) {
      end()
      onEnd(problem)
    }
  }

  application.onmessage = ({ data, ports: [port] }: MessageEvent) => {
    const status = decodeStatus(data)
    if (over) {
      return
    }
    switch (status._tag) {
      case 'Connected':
        if (port) {
          connect(port).catch((error: unknown) => {
            isReady = undefined
            console.error('Clear voice cannot play:', error)
            fail('start')
          })
        }
        break
      case 'Failed':
        fail(status.problem)
        break
      default:
        onProgress(status)
        break
    }
  }
  onProgress({ _tag: 'Starting' })
  window.postMessage(clearVoiceChannel, '/', [port2])

  return {
    attach: (next) => {
      if (next !== media) {
        release()
        media = next
        take()
      }
    },
    compare: (held) => order({ _tag: 'Compare', held }),
    end,
    strengthen: (next) => {
      decibels = next
      order({ _tag: 'Strength', decibels })
    }
  }
}
